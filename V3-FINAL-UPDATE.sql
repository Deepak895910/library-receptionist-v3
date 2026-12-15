-- Run ONLY on the new V3 Supabase project after backup. Existing rows preserved.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.staff_admission_requests_v3') IS NULL OR to_regclass('public.app_sessions_v3') IS NULL OR to_regclass('public.staff_payment_requests_v3') IS NULL OR NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='app_sessions_v3' AND column_name='credential_fingerprint') THEN RAISE EXCEPTION 'Existing V3 security and admission migrations required; stop'; END IF;
END; $$;
ALTER TABLE public.libraries ADD COLUMN IF NOT EXISTS whatsapp_crm_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.fee_payments ADD COLUMN IF NOT EXISTS collector_kind text;
CREATE TABLE IF NOT EXISTS public.student_holds_v3 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), library_id uuid NOT NULL REFERENCES public.libraries(id), student_id uuid NOT NULL,
 original_seat text NOT NULL, original_status text, held_on date NOT NULL, expected_return date, pause_validity boolean NOT NULL,
 reason text NOT NULL, resumed_on date, resumed_seat text, held_by text NOT NULL, resumed_by text
);
CREATE UNIQUE INDEX IF NOT EXISTS v3_one_open_hold ON public.student_holds_v3(library_id,student_id) WHERE resumed_on IS NULL;
CREATE TABLE IF NOT EXISTS public.hold_requests_v3 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),library_id uuid NOT NULL REFERENCES public.libraries(id),student_id uuid NOT NULL,
 staff_id uuid REFERENCES public.library_staff_v3(id), kind text NOT NULL CHECK(kind IN ('hold','resume')),reason text NOT NULL,
 expected_return date,pause_validity boolean NOT NULL DEFAULT false,seat text,status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 created_at timestamptz NOT NULL DEFAULT now(),decided_at timestamptz,owner_note text
);
CREATE UNIQUE INDEX IF NOT EXISTS v3_one_pending_hold_request ON public.hold_requests_v3(library_id,student_id) WHERE status='pending';
CREATE TABLE IF NOT EXISTS public.app_notifications_v3 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),library_id uuid NOT NULL REFERENCES public.libraries(id),staff_id uuid REFERENCES public.library_staff_v3(id),
 source text NOT NULL,request_id uuid NOT NULL,event text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),read_at timestamptz,
 UNIQUE(source,request_id,event)
);
ALTER TABLE public.app_notifications_v3 ADD COLUMN IF NOT EXISTS push_attempted_at timestamptz;
CREATE TABLE IF NOT EXISTS public.v3_push_subscriptions (
 endpoint text PRIMARY KEY, session_hash text NOT NULL REFERENCES public.app_sessions_v3(token_hash) ON DELETE CASCADE,
 library_id uuid NOT NULL REFERENCES public.libraries(id), staff_id uuid REFERENCES public.library_staff_v3(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v3_push_recipient ON public.v3_push_subscriptions(library_id,staff_id);
CREATE INDEX IF NOT EXISTS v3_notifications_inbox ON public.app_notifications_v3(library_id,staff_id,created_at DESC);
CREATE INDEX IF NOT EXISTS v3_students_lib_status ON public.students(library_id,status);
CREATE INDEX IF NOT EXISTS v3_fee_lib_date_collector ON public.fee_payments(library_id,payment_date,collected_by);
CREATE INDEX IF NOT EXISTS v3_hold_lib_created ON public.hold_requests_v3(library_id,created_at DESC);
CREATE INDEX IF NOT EXISTS v3_payment_lib_staff_created ON public.staff_payment_requests_v3(library_id,staff_id,created_at DESC);
CREATE INDEX IF NOT EXISTS v3_admission_lib_staff_created ON public.staff_admission_requests_v3(library_id,staff_id,created_at DESC);
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['student_holds_v3','hold_requests_v3','app_notifications_v3','v3_push_subscriptions'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM public,anon,authenticated',t);
 EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO service_role',t);
END LOOP; END; $$;
-- Only the dedicated hold workflow may modify a held student's membership. Existing payment RPCs fail closed.
CREATE OR REPLACE FUNCTION public.v3_guard_hold() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF TG_OP='DELETE' THEN IF lower(coalesce(OLD.status,''))='hold' THEN RAISE EXCEPTION 'Resume student before deleting'; END IF; RETURN OLD; END IF;
 IF TG_OP='INSERT' THEN IF lower(coalesce(NEW.status,''))='hold' THEN RAISE EXCEPTION 'Use hold workflow'; END IF; RETURN NEW; END IF;
 IF (lower(coalesce(OLD.status,''))='hold' OR lower(coalesce(NEW.status,''))='hold') AND coalesce(current_setting('library.v3_hold_write',true),'')<>'yes' THEN RAISE EXCEPTION 'Use Hold/Resume workflow'; END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS v3_guard_hold ON public.students;
CREATE TRIGGER v3_guard_hold BEFORE INSERT OR UPDATE OR DELETE ON public.students FOR EACH ROW EXECUTE FUNCTION public.v3_guard_hold();
CREATE OR REPLACE FUNCTION public.v3_guard_held_payment() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.students WHERE id=NEW.student_id AND library_id=NEW.library_id AND status='hold') THEN RAISE EXCEPTION 'Resume student before collecting payment'; END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS v3_guard_held_payment ON public.staff_payment_requests_v3;
CREATE TRIGGER v3_guard_held_payment BEFORE INSERT ON public.staff_payment_requests_v3 FOR EACH ROW EXECUTE FUNCTION public.v3_guard_held_payment();
CREATE OR REPLACE FUNCTION public.v3_apply_hold(p_lib uuid,p_student uuid,p_kind text,p_reason text,p_return date,p_pause boolean,p_seat text,p_actor text) RETURNS void LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE s public.students%rowtype; h public.student_holds_v3%rowtype; cfg text; part text; m text[]; valid_seat boolean:=false; d date:=(now() AT TIME ZONE 'Asia/Kolkata')::date; new_seat text; elapsed integer; new_paid date;
BEGIN
 -- Same lock order as admission approval; serialize all seat writes during resume.
 LOCK TABLE public.students IN SHARE ROW EXCLUSIVE MODE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_lib::text,331));
 SELECT * INTO s FROM public.students WHERE library_id=p_lib AND id=p_student FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Student not found'; END IF;
 IF EXISTS(SELECT 1 FROM public.staff_payment_requests_v3 WHERE library_id=p_lib AND student_id=p_student AND status='pending') THEN RAISE EXCEPTION 'Decide pending payment first'; END IF;
 PERFORM set_config('library.v3_hold_write','yes',true);
 IF p_kind='hold' THEN
  IF lower(coalesce(s.status,'')) IN ('left','hold') THEN RAISE EXCEPTION 'Only active students can be held'; END IF;
  IF p_return IS NOT NULL AND p_return<d THEN RAISE EXCEPTION 'Return date cannot be past'; END IF;
  INSERT INTO public.student_holds_v3(library_id,student_id,original_seat,original_status,held_on,expected_return,pause_validity,reason,held_by)
  VALUES(p_lib,p_student,coalesce(s.seat_no,'FLOATING'),s.status,d,p_return,coalesce(p_pause,false),p_reason,p_actor);
  UPDATE public.students SET status='hold',seat_no='HOLD' WHERE id=s.id AND library_id=p_lib;
 ELSIF p_kind='resume' THEN
  SELECT * INTO h FROM public.student_holds_v3 WHERE library_id=p_lib AND student_id=p_student AND resumed_on IS NULL FOR UPDATE;
  IF NOT FOUND OR s.status<>'hold' THEN RAISE EXCEPTION 'Student is not on hold'; END IF;
  new_seat:=upper(trim(coalesce(nullif(p_seat,''),h.original_seat)));
  IF s.shift='Random' THEN new_seat:='FLOATING'; END IF;
  IF new_seat IN ('','HOLD','VACATED','WAITING') OR length(new_seat)>50 THEN RAISE EXCEPTION 'Choose an available seat or FLOATING'; END IF;
  IF new_seat<>'FLOATING' THEN
   SELECT coalesce(nullif(seats_config,''),'A1-A25, B1-B25') INTO cfg FROM public.libraries WHERE id=p_lib;
   FOREACH part IN ARRAY string_to_array(cfg,',') LOOP
    part:=upper(trim(part));
    IF part=new_seat THEN valid_seat:=true; EXIT; END IF;
    m:=regexp_match(part,'^([A-Z_-]*)([0-9]{1,8})[[:space:]]*-[[:space:]]*([A-Z_-]*)([0-9]{1,8})$');
    IF m IS NOT NULL AND left(new_seat,length(coalesce(nullif(m[1],''),m[3])))=coalesce(nullif(m[1],''),m[3]) THEN
     IF substring(new_seat from length(coalesce(nullif(m[1],''),m[3]))+1) ~ '^[0-9]{1,8}$' THEN
      IF substring(new_seat from length(coalesce(nullif(m[1],''),m[3]))+1)::int BETWEEN least(m[2]::int,m[4]::int) AND greatest(m[2]::int,m[4]::int) THEN valid_seat:=true; EXIT; END IF;
     END IF;
    END IF;
   END LOOP;
   IF NOT valid_seat THEN RAISE EXCEPTION 'Seat not present in configured layout'; END IF;
  END IF;
  IF new_seat<>'FLOATING' AND EXISTS(SELECT 1 FROM public.students x WHERE x.library_id=p_lib AND x.id<>s.id AND lower(coalesce(x.status,'')) NOT IN ('left','hold') AND upper(trim(x.seat_no))=new_seat AND coalesce(x.shift,'Morning')<>'Random' AND (coalesce(x.shift,'Morning')=coalesce(s.shift,'Morning') OR x.shift='Full Day' OR s.shift='Full Day')) THEN RAISE EXCEPTION 'Seat occupied; choose another'; END IF;
  -- Existing admission-reservation trigger also checks pending admissions.
  elapsed:=greatest(0,d-h.held_on);new_paid:=s.last_paid_date::date;
  IF h.pause_validity AND new_paid>h.held_on THEN new_paid:=new_paid+elapsed; END IF;
  UPDATE public.students SET seat_no=new_seat,status=CASE WHEN coalesce(balance_due,0)>0 OR new_paid IS NULL OR new_paid<=d THEN 'due' ELSE 'paid' END,
    last_paid_date=new_paid::text,due_date=CASE WHEN new_paid IS DISTINCT FROM s.last_paid_date::date THEN new_paid::text ELSE s.due_date END,
    billing_cycle_day=CASE WHEN new_paid IS DISTINCT FROM s.last_paid_date::date THEN extract(day FROM new_paid)::int ELSE s.billing_cycle_day END
   WHERE id=s.id AND library_id=p_lib;
  UPDATE public.student_holds_v3 SET resumed_on=d,resumed_seat=new_seat,resumed_by=p_actor WHERE id=h.id;
 ELSE RAISE EXCEPTION 'Invalid hold action'; END IF;
 PERFORM set_config('library.v3_hold_write','no',true);
END; $$;
CREATE OR REPLACE FUNCTION public.v3_request_hold(p_lib uuid,p_student uuid,p_staff uuid,p_kind text,p_reason text,p_return date,p_pause boolean,p_seat text,p_actor text) RETURNS uuid LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE result uuid; st public.library_staff_v3%rowtype; s public.students%rowtype;
BEGIN
 IF p_kind NOT IN ('hold','resume') OR length(trim(coalesce(p_reason,''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Reason required'; END IF;
 IF p_staff IS NOT NULL THEN SELECT * INTO st FROM public.library_staff_v3 WHERE id=p_staff AND library_id=p_lib AND active FOR KEY SHARE; IF NOT FOUND OR NOT coalesce((st.permissions->>'students')::boolean,false) THEN RAISE EXCEPTION 'Student permission required'; END IF; END IF;
 IF p_staff IS NULL THEN
  IF EXISTS(SELECT 1 FROM public.hold_requests_v3 WHERE library_id=p_lib AND student_id=p_student AND status='pending') THEN RAISE EXCEPTION 'Decide pending hold request first'; END IF;
  PERFORM public.v3_apply_hold(p_lib,p_student,p_kind,p_reason,p_return,p_pause,p_seat,p_actor);
  INSERT INTO public.hold_requests_v3(library_id,student_id,kind,reason,expected_return,pause_validity,seat,status,decided_at) VALUES(p_lib,p_student,p_kind,p_reason,p_return,p_pause,p_seat,'approved',now()) RETURNING id INTO result;
 ELSE
  SELECT * INTO s FROM public.students WHERE library_id=p_lib AND id=p_student FOR UPDATE;
  IF NOT FOUND OR (p_kind='hold' AND lower(coalesce(s.status,'')) IN ('left','hold')) OR (p_kind='resume' AND s.status<>'hold') THEN RAISE EXCEPTION 'Student unavailable'; END IF;
  INSERT INTO public.hold_requests_v3(library_id,student_id,staff_id,kind,reason,expected_return,pause_validity,seat) VALUES(p_lib,p_student,p_staff,p_kind,p_reason,p_return,p_pause,p_seat) RETURNING id INTO result;
 END IF;
 RETURN result;
END; $$;
CREATE OR REPLACE FUNCTION public.v3_decide_hold(p_lib uuid,p_id uuid,p_approve boolean,p_note text,p_actor text) RETURNS void LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE r public.hold_requests_v3%rowtype;
BEGIN
 SELECT * INTO r FROM public.hold_requests_v3 WHERE library_id=p_lib AND id=p_id FOR UPDATE;
 IF NOT FOUND OR r.status<>'pending' THEN RAISE EXCEPTION 'Request already decided or missing'; END IF;
 IF p_approve THEN PERFORM public.v3_apply_hold(p_lib,r.student_id,r.kind,r.reason,r.expected_return,r.pause_validity,r.seat,p_actor);
 ELSIF length(trim(coalesce(p_note,'')))=0 THEN RAISE EXCEPTION 'Rejection reason required'; END IF;
 UPDATE public.hold_requests_v3 SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,decided_at=now(),owner_note=left(p_note,500) WHERE id=r.id;
END; $$;
-- Guard new seat assignments, not historical rows with duplicate seats.
CREATE OR REPLACE FUNCTION public.v3_guard_active_seat() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' THEN IF NEW.library_id IS NOT DISTINCT FROM OLD.library_id AND NEW.seat_no IS NOT DISTINCT FROM OLD.seat_no AND NEW.shift IS NOT DISTINCT FROM OLD.shift AND (lower(coalesce(NEW.status,'')) IN ('left','hold'))=(lower(coalesce(OLD.status,'')) IN ('left','hold')) THEN RETURN NEW; END IF; END IF;
 IF NEW.library_id IS NULL OR lower(coalesce(NEW.status,'')) IN ('left','hold') OR coalesce(NEW.shift,'Morning')='Random' OR upper(trim(coalesce(NEW.seat_no,''))) IN ('','FLOATING','WAITING','HOLD','VACATED') THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.library_id::text,331));
 IF EXISTS(SELECT 1 FROM public.students x WHERE x.library_id=NEW.library_id AND x.id IS DISTINCT FROM NEW.id AND lower(coalesce(x.status,'')) NOT IN ('left','hold') AND upper(trim(x.seat_no))=upper(trim(NEW.seat_no)) AND coalesce(x.shift,'Morning')<>'Random' AND (coalesce(x.shift,'Morning')=coalesce(NEW.shift,'Morning') OR x.shift='Full Day' OR NEW.shift='Full Day')) THEN RAISE EXCEPTION 'Seat already occupied'; END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS v3_guard_active_seat ON public.students;
CREATE TRIGGER v3_guard_active_seat BEFORE INSERT OR UPDATE OF library_id,seat_no,shift,status ON public.students FOR EACH ROW EXECUTE FUNCTION public.v3_guard_active_seat();
REVOKE ALL ON FUNCTION public.v3_guard_active_seat() FROM public,anon,authenticated;
-- Notifications are atomic with requests and decisions, even if the client disconnects.
CREATE OR REPLACE FUNCTION public.v3_notify_request() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE current_status text;
BEGIN
 IF NEW.staff_id IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN IF OLD.status=NEW.status THEN RETURN NEW; END IF; END IF;
 IF NEW.status='pending' THEN EXECUTE format('SELECT status FROM public.%I WHERE id=$1',TG_TABLE_NAME) INTO current_status USING NEW.id; IF current_status IS DISTINCT FROM 'pending' THEN RETURN NEW; END IF; END IF;
 IF NEW.status IN ('pending','approved','rejected') THEN
 INSERT INTO public.app_notifications_v3(library_id,staff_id,source,request_id,event) VALUES(NEW.library_id,CASE WHEN NEW.status='pending' THEN NULL ELSE NEW.staff_id END,TG_TABLE_NAME,NEW.id,NEW.status) ON CONFLICT DO NOTHING;
 END IF; RETURN NEW;
END; $$;
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['staff_payment_requests_v3','staff_admission_requests_v3','staff_change_requests_v3','cash_handovers_v3','hold_requests_v3'] LOOP
 EXECUTE format('DROP TRIGGER IF EXISTS v3_notify_request ON public.%I',t);
 EXECUTE format('CREATE CONSTRAINT TRIGGER v3_notify_request AFTER INSERT OR UPDATE ON public.%I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.v3_notify_request()',t);
END LOOP; END; $$;
REVOKE ALL ON FUNCTION public.v3_apply_hold(uuid,uuid,text,text,date,boolean,text,text),public.v3_request_hold(uuid,uuid,uuid,text,text,date,boolean,text,text),public.v3_decide_hold(uuid,uuid,boolean,text,text),public.v3_guard_hold(),public.v3_guard_held_payment(),public.v3_notify_request() FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.v3_apply_hold(uuid,uuid,text,text,date,boolean,text,text),public.v3_request_hold(uuid,uuid,uuid,text,text,date,boolean,text,text),public.v3_decide_hold(uuid,uuid,boolean,text,text) TO service_role;
COMMIT;

-- New Receptionist V3 database ONLY. Run after V3-FINAL-UPDATE.sql.
-- No existing admissions are sent or changed; the feature starts OFF.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.staff_admission_requests_v3') IS NULL
 OR to_regprocedure('public.v5_submit_admission(uuid,uuid,text,text,text,text,text,numeric,date,text,numeric,numeric,numeric,text)') IS NULL
 OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='libraries' AND column_name='whatsapp_crm_enabled')
 THEN RAISE EXCEPTION 'Install the existing V3 final migration first'; END IF;
END $$;
ALTER TABLE public.students ADD COLUMN IF NOT EXISTS welcome_opt_in boolean NOT NULL DEFAULT false;
ALTER TABLE public.staff_admission_requests_v3 ADD COLUMN IF NOT EXISTS welcome_opt_in boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS public.admission_welcome_settings_v3 (
 library_id uuid PRIMARY KEY REFERENCES public.libraries(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false,
 girls_link text NOT NULL DEFAULT '' CHECK(girls_link='' OR girls_link ~ '^https://chat[.]whatsapp[.]com/[A-Za-z0-9_-]{16,64}$'),
 boys_link text NOT NULL DEFAULT '' CHECK(boys_link='' OR boys_link ~ '^https://chat[.]whatsapp[.]com/[A-Za-z0-9_-]{16,64}$'),
 CHECK(NOT enabled OR (girls_link<>'' AND boys_link<>'' AND girls_link<>boys_link))
);
CREATE TABLE IF NOT EXISTS public.admission_welcome_jobs_v3 (
 student_id uuid PRIMARY KEY REFERENCES public.students(id) ON DELETE CASCADE,
 library_id uuid NOT NULL REFERENCES public.libraries(id) ON DELETE CASCADE,
 phone text NOT NULL,
 gender text NOT NULL CHECK(gender IN ('male','female')),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sending','submitted','failed','check_delivery','skipped')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v3_welcome_jobs_library ON public.admission_welcome_jobs_v3(library_id,created_at DESC);
ALTER TABLE public.admission_welcome_settings_v3 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admission_welcome_jobs_v3 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admission_welcome_settings_v3,public.admission_welcome_jobs_v3 FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.admission_welcome_settings_v3,public.admission_welcome_jobs_v3 TO service_role;

-- Record one eligible invitation at the moment the new admission commits.
CREATE OR REPLACE FUNCTION public.v3_queue_admission_welcome(p_library uuid,p_student uuid)
RETURNS void LANGUAGE sql SET search_path=public,pg_temp AS $$
 INSERT INTO public.admission_welcome_jobs_v3(student_id,library_id,phone,gender)
 SELECT s.id,s.library_id,s.phone,s.gender
 FROM public.students s
 JOIN public.libraries l ON l.id=s.library_id
 JOIN public.admission_welcome_settings_v3 w ON w.library_id=s.library_id
 WHERE s.id=p_student AND s.library_id=p_library AND s.gender IN ('male','female')
 AND s.phone IS NOT NULL AND s.status NOT IN ('left','hold')
 AND l.whatsapp_crm_enabled AND l.plan_status='active'
 AND (l.expiry_date IS NULL OR l.expiry_date>=(now() AT TIME ZONE 'Asia/Kolkata')::date)
 AND w.enabled AND w.girls_link<>'' AND w.boys_link<>''
 ON CONFLICT(student_id) DO NOTHING;
$$;

-- Direct owner admission: never enqueue on edit, hold/resume, or CSV import without consent.
CREATE OR REPLACE FUNCTION public.v3_owner_admission_welcome()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.welcome_opt_in THEN PERFORM public.v3_queue_admission_welcome(NEW.library_id,NEW.id); END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS v3_owner_admission_welcome ON public.students;
CREATE TRIGGER v3_owner_admission_welcome AFTER INSERT ON public.students
FOR EACH ROW EXECUTE FUNCTION public.v3_owner_admission_welcome();

-- Approval updates status first, then student_id only after the student/payment writes succeed.
CREATE OR REPLACE FUNCTION public.v3_staff_admission_welcome()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.welcome_opt_in AND NEW.status='approved' AND NEW.student_id IS NOT NULL
 AND OLD.student_id IS NULL THEN
  PERFORM public.v3_queue_admission_welcome(NEW.library_id,NEW.student_id);
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS v3_staff_admission_welcome ON public.staff_admission_requests_v3;
CREATE TRIGGER v3_staff_admission_welcome AFTER UPDATE OF student_id ON public.staff_admission_requests_v3
FOR EACH ROW EXECUTE FUNCTION public.v3_staff_admission_welcome();

-- Preserve all original admission and financial validation; opt-in is saved in the same transaction.
CREATE OR REPLACE FUNCTION public.v6_submit_admission_welcome(
 p_library uuid,p_staff uuid,p_name text,p_phone text,p_gender text,p_seat text,p_shift text,p_fee numeric,
 p_joining date,p_photo text,p_cash numeric,p_online numeric,p_discount numeric,p_discount_reason text,p_welcome_opt_in boolean)
RETURNS public.staff_admission_requests_v3 LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE r public.staff_admission_requests_v3%rowtype;
BEGIN
 r:=public.v5_submit_admission(p_library,p_staff,p_name,p_phone,p_gender,p_seat,p_shift,p_fee,p_joining,p_photo,p_cash,p_online,p_discount,p_discount_reason);
 UPDATE public.staff_admission_requests_v3 SET welcome_opt_in=coalesce(p_welcome_opt_in,false) AND coalesce(r.gender IN ('male','female'),false)
 WHERE id=r.id AND library_id=p_library RETURNING * INTO r;
 RETURN r;
END $$;
REVOKE EXECUTE ON FUNCTION public.v3_queue_admission_welcome(uuid,uuid),public.v3_owner_admission_welcome(),public.v3_staff_admission_welcome(),public.v6_submit_admission_welcome(uuid,uuid,text,text,text,text,text,numeric,date,text,numeric,numeric,numeric,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.v3_queue_admission_welcome(uuid,uuid),public.v3_owner_admission_welcome(),public.v3_staff_admission_welcome(),public.v6_submit_admission_welcome(uuid,uuid,text,text,text,text,text,numeric,date,text,numeric,numeric,numeric,text,boolean) TO service_role;


-- V3 speed, direct inquiries, and per-message WhatsApp controls.
-- Apply in the NEW V3 project only. Existing records preserved.
ALTER TABLE public.libraries
 ADD COLUMN IF NOT EXISTS wa_fee_receipt_enabled boolean NOT NULL DEFAULT true,
 ADD COLUMN IF NOT EXISTS wa_admission_receipt_enabled boolean NOT NULL DEFAULT true,
 ADD COLUMN IF NOT EXISTS wa_manual_reminder_enabled boolean NOT NULL DEFAULT true,
 ADD COLUMN IF NOT EXISTS wa_custom_message_enabled boolean NOT NULL DEFAULT true,
 ADD COLUMN IF NOT EXISTS wa_inquiry_message_enabled boolean NOT NULL DEFAULT true,
 ADD COLUMN IF NOT EXISTS wa_hold_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS wa_resume_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.inquiries
 ADD COLUMN IF NOT EXISTS gender text,
 ADD COLUMN IF NOT EXISTS expected_joining_date date,
 ADD COLUMN IF NOT EXISTS follow_up_date date,
 ADD COLUMN IF NOT EXISTS whatsapp_opt_in boolean NOT NULL DEFAULT false;
-- This requested new permission is ON for existing receptionists unless explicitly disabled.
UPDATE public.library_staff_v3 SET permissions=coalesce(permissions,'{}'::jsonb)||'{"inquiries":true}'::jsonb
 WHERE NOT coalesce(permissions,'{}'::jsonb) ? 'inquiries';
ALTER TABLE public.library_staff_v3 ALTER COLUMN permissions SET DEFAULT '{"collect":true,"students":true,"edit_profile":true,"inquiries":true}'::jsonb;
CREATE INDEX IF NOT EXISTS v3_inquiry_library_time ON public.inquiries(library_id,created_at DESC,id);
CREATE INDEX IF NOT EXISTS v3_inquiry_library_phone ON public.inquiries(library_id,phone);
CREATE INDEX IF NOT EXISTS v3_students_library_created ON public.students(library_id,created_at DESC,id);
CREATE INDEX IF NOT EXISTS v3_admission_pending_library ON public.staff_admission_requests_v3(library_id,status);
CREATE INDEX IF NOT EXISTS v3_payment_pending_library ON public.staff_payment_requests_v3(library_id,status);
CREATE INDEX IF NOT EXISTS v3_admission_initial_payment ON public.staff_admission_requests_v3(library_id,initial_payment_id) WHERE initial_payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS v3_change_pending_library ON public.staff_change_requests_v3(library_id,status);
CREATE INDEX IF NOT EXISTS v3_handover_pending_library ON public.cash_handovers_v3(library_id,status);
CREATE INDEX IF NOT EXISTS v3_hold_pending_library ON public.hold_requests_v3(library_id,status);

-- Convert matching leads only when a student actually enters the library (including approval transaction).
-- Never convert at Inquiry form submission or merely opening Add Student.
CREATE OR REPLACE FUNCTION public.v3_mark_inquiry_admitted() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.library_id IS NULL OR lower(coalesce(NEW.status,'')) IN ('left','hold') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN IF lower(coalesce(OLD.status,''))<>'left' THEN RETURN NEW; END IF; END IF;
 UPDATE public.inquiries SET status='admitted'
 WHERE library_id=NEW.library_id AND length(regexp_replace(NEW.phone,'[^0-9]','','g'))>=10 AND right(regexp_replace(phone,'[^0-9]','','g'),10)=right(regexp_replace(NEW.phone,'[^0-9]','','g'),10)
 AND coalesce(status,'pending') IN ('pending','interested');
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS v3_mark_inquiry_admitted ON public.students;
CREATE TRIGGER v3_mark_inquiry_admitted AFTER INSERT OR UPDATE OF status ON public.students FOR EACH ROW EXECUTE FUNCTION public.v3_mark_inquiry_admitted();

-- Authenticate using ONE database RPC; no session/auth cache, no credential hash exported.
-- Same token, hash format, expiry, active plan and credential revocation checks as the previous Node path.
CREATE OR REPLACE FUNCTION public.v3_fast_context(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=public,pg_temp AS $$
DECLARE ses public.app_sessions_v3%rowtype; l public.libraries%rowtype; st public.library_staff_v3%rowtype; pwd text; perms jsonb:='{}'; who text; profile jsonb;
BEGIN
 IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
 SELECT * INTO ses FROM public.app_sessions_v3 WHERE token_hash=p_token_hash AND expires_at>now();
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF ses.role='admin' THEN
  IF ses.library_id IS NOT NULL OR ses.staff_id IS NOT NULL THEN RETURN NULL; END IF;
  SELECT (SELECT password FROM public.admin_users WHERE username=ses.name) INTO pwd;
  IF pwd IS NULL OR pwd !~ '^scrypt[$][a-f0-9]{32}:[a-f0-9]{128}$' OR encode(sha256(convert_to(pwd,'UTF8')),'hex') IS DISTINCT FROM ses.credential_fingerprint THEN RETURN NULL; END IF;
  who:=ses.name;
 ELSIF ses.role IN ('owner','staff') THEN
  IF ses.library_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO l FROM public.libraries WHERE id=ses.library_id;
  IF NOT FOUND OR l.plan_status IS DISTINCT FROM 'active' OR (l.expiry_date IS NOT NULL AND l.expiry_date < (now() AT TIME ZONE 'Asia/Kolkata')::date) THEN RETURN NULL; END IF;
  profile:=jsonb_build_object('id',l.id,'name',l.name,'plan_status',l.plan_status,'expiry_date',l.expiry_date,'seats_config',l.seats_config,'logo_url',l.logo_url);
  IF ses.role='owner' THEN
   IF ses.staff_id IS NOT NULL OR l.password IS NULL OR l.password !~ '^scrypt[$][a-f0-9]{32}:[a-f0-9]{128}$' OR encode(sha256(convert_to(l.password,'UTF8')),'hex') IS DISTINCT FROM ses.credential_fingerprint THEN RETURN NULL; END IF;
   who:=l.name;
   profile:=profile||jsonb_build_object('owner_name',l.owner_name,'phone',l.phone,'auto_reminder_enabled',l.auto_reminder_enabled,'whatsapp_crm_enabled',l.whatsapp_crm_enabled);
  ELSE
   IF ses.staff_id IS NULL THEN RETURN NULL; END IF;
   SELECT * INTO st FROM public.library_staff_v3 WHERE id=ses.staff_id AND library_id=ses.library_id AND active=true;
   IF NOT FOUND OR st.password_hash IS NULL OR encode(sha256(convert_to(st.password_hash,'UTF8')),'hex') IS DISTINCT FROM ses.credential_fingerprint THEN RETURN NULL; END IF;
   who:=st.name; perms:=coalesce(st.permissions,'{}'::jsonb);
  END IF;
 ELSE RETURN NULL;
 END IF;
 RETURN jsonb_build_object('actor',jsonb_build_object('role',ses.role,'library_id',ses.library_id,'staff_id',ses.staff_id,'name',who),'permissions',perms,'library',profile);
END; $$;

-- Throttle and fetch account in one network trip; the server still verifies the scrypt hash.
CREATE OR REPLACE FUNCTION public.v3_fast_login_lookup(p_key text,p_role text,p_login text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE out_data jsonb;
BEGIN
 IF p_role NOT IN ('owner','staff','admin') OR p_key !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
 IF public.v3_login_attempt(p_key) IS DISTINCT FROM true THEN RETURN jsonb_build_object('allowed',false); END IF;
 IF p_role='owner' THEN
  SELECT (SELECT jsonb_build_object('id',id,'name',name,'password',password,'plan_status',plan_status,'expiry_date',expiry_date) FROM public.libraries WHERE phone=p_login) INTO out_data;
 ELSIF p_role='admin' THEN
  SELECT (SELECT jsonb_build_object('username',username,'password',password) FROM public.admin_users WHERE username=p_login) INTO out_data;
 ELSE
  SELECT (SELECT jsonb_build_object('id',st.id,'name',st.name,'library_id',st.library_id,'password_hash',st.password_hash,'active',st.active,'plan_status',l.plan_status,'expiry_date',l.expiry_date)
  FROM public.library_staff_v3 st JOIN public.libraries l ON l.id=st.library_id WHERE st.phone=p_login) INTO out_data;
 END IF;
 RETURN jsonb_build_object('allowed',true,'account',out_data);
END; $$;

-- One coherent dashboard snapshot, scoped by the authenticated token, not by the URL.
CREATE OR REPLACE FUNCTION public.v3_fast_dashboard(p_token_hash text,p_metadata_only boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=public,pg_temp AS $$
DECLARE ctx jsonb; lib uuid; staff uuid; own boolean; p jsonb; result jsonb; n bigint:=0;
BEGIN
 ctx:=public.v3_fast_context(p_token_hash);
 IF ctx IS NULL OR ctx->'actor'->>'role' NOT IN ('owner','staff') THEN RETURN NULL; END IF;
 lib:=(ctx->'actor'->>'library_id')::uuid; staff:=(ctx->'actor'->>'staff_id')::uuid; own:=ctx->'actor'->>'role'='owner'; p:=ctx->'permissions';
 IF own THEN SELECT
 (SELECT count(*) FROM public.staff_payment_requests_v3 WHERE library_id=lib AND status='pending')+
 (SELECT count(*) FROM public.staff_admission_requests_v3 WHERE library_id=lib AND status='pending')+
 (SELECT count(*) FROM public.hold_requests_v3 WHERE library_id=lib AND status='pending')+
 (SELECT count(*) FROM public.staff_change_requests_v3 WHERE library_id=lib AND status='pending')+
 (SELECT count(*) FROM public.cash_handovers_v3 WHERE library_id=lib AND status='pending') INTO n; END IF;
 result:=ctx||jsonb_build_object('pendingApprovals',n,'reserved',
 CASE WHEN own OR p->'admission'='true'::jsonb OR p->'collect'='true'::jsonb OR p->'students'='true'::jsonb THEN
 coalesce((SELECT jsonb_agg(jsonb_build_object('seat_no',seat_no,'shift',shift)) FROM public.staff_admission_requests_v3 WHERE library_id=lib AND status='pending' AND shift<>'Random' AND seat_no NOT IN ('FLOATING','WAITING','HOLD')),'[]'::jsonb) ELSE '[]'::jsonb END,
 'pending',CASE WHEN NOT own THEN coalesce((SELECT jsonb_agg(student_id) FROM public.staff_payment_requests_v3 WHERE library_id=lib AND staff_id=staff AND status='pending'),'[]'::jsonb) ELSE '[]'::jsonb END,
 'inquiryCount',CASE WHEN own OR p->'inquiries'='true'::jsonb THEN (SELECT count(*) FROM public.inquiries WHERE library_id=lib) ELSE 0 END,
 'feedbackCount',CASE WHEN own THEN (SELECT count(*) FROM public.library_feedbacks WHERE library_id=lib) ELSE 0 END);
 IF p_metadata_only THEN RETURN result; END IF;
 result:=result||jsonb_build_object('expenses',CASE WHEN own THEN coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.expense_date DESC) FROM public.library_expenses e WHERE e.library_id=lib),'[]'::jsonb) ELSE '[]'::jsonb END,
 'students',CASE WHEN own OR p->'students'='true'::jsonb OR p->'admission'='true'::jsonb OR p->'collect'='true'::jsonb THEN coalesce((
  SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (
   SELECT id,name,phone,seat_no,shift,monthly_fee,joining_date,billing_cycle_day,last_paid_date,last_payment_date,last_payment_mode,due_date,status,balance_due,gender,created_at,reminder_pause_until,
    CASE WHEN (own OR p->'photo'='true'::jsonb) AND photo_path LIKE lib::text||'/%' THEN photo_path ELSE NULL END AS photo_path
   FROM public.students WHERE library_id=lib AND (own OR status<>'left')
  ) x),'[]'::jsonb) ELSE '[]'::jsonb END);
 RETURN result;
END; $$;

-- Collection totals computed in the DB, instead of downloading every historical payment.
CREATE OR REPLACE FUNCTION public.v3_fast_collection(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=public,pg_temp AS $$
DECLARE ctx jsonb; lib uuid; st uuid; day date:=(now() AT TIME ZONE 'Asia/Kolkata')::date; p record; a record; h record;
BEGIN
 ctx:=public.v3_fast_context(p_token_hash);
 IF ctx IS NULL OR ctx->'actor'->>'role'<>'staff' THEN RETURN NULL; END IF;
 lib:=(ctx->'actor'->>'library_id')::uuid; st:=(ctx->'actor'->>'staff_id')::uuid;
 SELECT coalesce(sum(cash) FILTER(WHERE status='approved' AND payment_date=day),0) cash,
 coalesce(sum(online) FILTER(WHERE status='approved' AND payment_date=day),0) online,
 count(*) FILTER(WHERE status='approved' AND payment_date=day) approved_count,
 coalesce(sum(cash+online) FILTER(WHERE status='pending' AND payment_date=day),0) pending_today,
 count(*) FILTER(WHERE status='pending') pending_count,
 coalesce(sum(cash+online) FILTER(WHERE status='rejected' AND payment_date=day),0) rejected_today,
 coalesce(sum(cash) FILTER(WHERE status='approved'),0) approved_cash INTO p
 FROM public.staff_payment_requests_v3 WHERE library_id=lib AND staff_id=st;
 SELECT count(*) FILTER(WHERE status='pending') pending_count,
 coalesce(sum(initial_cash+initial_online) FILTER(WHERE status='pending' AND initial_payment_date=day),0) pending_today,
 coalesce(sum(initial_cash+initial_online) FILTER(WHERE status='rejected' AND initial_payment_date=day),0) rejected_today INTO a
 FROM public.staff_admission_requests_v3 WHERE library_id=lib AND staff_id=st;
 SELECT coalesce(sum(amount) FILTER(WHERE status='approved'),0) handed,coalesce(sum(amount) FILTER(WHERE status='pending'),0) pending INTO h
 FROM public.cash_handovers_v3 WHERE library_id=lib AND staff_id=st;
 RETURN jsonb_build_object('day',day,'cash',p.cash,'online',p.online,'approvedTotal',p.cash+p.online,'approvedCount',p.approved_count,'pendingToday',p.pending_today+a.pending_today,'pendingPayments',p.pending_count,'pendingAdmissions',a.pending_count,'rejectedToday',p.rejected_today+a.rejected_today,'approvedCash',p.approved_cash,'handed',h.handed,'cashBalance',p.approved_cash-h.handed,'handoverPending',h.pending,'availableHandover',greatest(0,p.approved_cash-h.handed-h.pending));
END; $$;

-- Optional hold/resume transactional-message consent; OFF by default.
ALTER TABLE public.hold_requests_v3 ADD COLUMN IF NOT EXISTS whatsapp_opt_in boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS whatsapp_status text NOT NULL DEFAULT 'not_requested';
CREATE OR REPLACE FUNCTION public.v3_queue_hold_notice() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.status='approved' AND NEW.whatsapp_opt_in AND NEW.whatsapp_status='not_requested' THEN
  IF EXISTS(SELECT 1 FROM public.libraries l WHERE l.id=NEW.library_id AND l.whatsapp_crm_enabled AND
    CASE WHEN NEW.kind='hold' THEN l.wa_hold_enabled ELSE l.wa_resume_enabled END) THEN NEW.whatsapp_status:='queued';
  ELSE NEW.whatsapp_status:='disabled'; END IF;
 END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS v3_queue_hold_notice ON public.hold_requests_v3;
CREATE TRIGGER v3_queue_hold_notice BEFORE INSERT OR UPDATE OF status,whatsapp_opt_in ON public.hold_requests_v3 FOR EACH ROW EXECUTE FUNCTION public.v3_queue_hold_notice();
CREATE OR REPLACE FUNCTION public.v7_request_hold(p_lib uuid,p_student uuid,p_staff uuid,p_kind text,p_reason text,p_return date,p_pause boolean,p_seat text,p_actor text,p_whatsapp_opt_in boolean) RETURNS uuid
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE rid uuid;
BEGIN
 rid:=public.v3_request_hold(p_lib,p_student,p_staff,p_kind,p_reason,p_return,p_pause,p_seat,p_actor);
 UPDATE public.hold_requests_v3 SET whatsapp_opt_in=coalesce(p_whatsapp_opt_in,false) WHERE id=rid AND library_id=p_lib;
 RETURN rid;
END; $$;

-- Owner-scoped settings save is all-or-nothing; links remain in the private settings table.
CREATE OR REPLACE FUNCTION public.v3_save_wa_settings(p_lib uuid,p_settings jsonb,p_girls text,p_boys text,p_welcome boolean) RETURNS void
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 UPDATE public.libraries SET whatsapp_crm_enabled=(p_settings->>'master')::boolean,
 wa_fee_receipt_enabled=(p_settings->>'feeReceipt')::boolean,
 wa_admission_receipt_enabled=(p_settings->>'admissionReceipt')::boolean,
 auto_reminder_enabled=(p_settings->>'autoReminder')::boolean,
 wa_manual_reminder_enabled=(p_settings->>'manualReminder')::boolean,
 wa_custom_message_enabled=(p_settings->>'custom')::boolean,
 wa_inquiry_message_enabled=(p_settings->>'inquiry')::boolean,
 wa_hold_enabled=(p_settings->>'hold')::boolean,wa_resume_enabled=(p_settings->>'resume')::boolean
 WHERE id=p_lib;
 IF NOT FOUND THEN RAISE EXCEPTION 'Library unavailable'; END IF;
 INSERT INTO public.admission_welcome_settings_v3(library_id,enabled,girls_link,boys_link)
 VALUES(p_lib,p_welcome,p_girls,p_boys) ON CONFLICT(library_id) DO UPDATE SET enabled=excluded.enabled,girls_link=excluded.girls_link,boys_link=excluded.boys_link;
END; $$;

REVOKE EXECUTE ON FUNCTION public.v3_fast_context(text),public.v3_fast_login_lookup(text,text,text),public.v3_fast_dashboard(text,boolean),public.v3_fast_collection(text),public.v3_mark_inquiry_admitted(),public.v3_queue_hold_notice(),public.v7_request_hold(uuid,uuid,uuid,text,text,date,boolean,text,text,boolean),public.v3_save_wa_settings(uuid,jsonb,text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.v3_fast_context(text),public.v3_fast_login_lookup(text,text,text),public.v3_fast_dashboard(text,boolean),public.v3_fast_collection(text),public.v3_mark_inquiry_admitted(),public.v3_queue_hold_notice(),public.v7_request_hold(uuid,uuid,uuid,text,text,date,boolean,text,text,boolean),public.v3_save_wa_settings(uuid,jsonb,text,text,boolean) TO service_role;

-- Staff workspace: one request instead of separate reads for each panel.
CREATE OR REPLACE FUNCTION public.v3_fast_workspace(p_token_hash text,p_view text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=public,pg_temp AS $$
DECLARE ctx jsonb; lib uuid; st uuid; own boolean; p jsonb;
BEGIN
 ctx:=public.v3_fast_context(p_token_hash);
 IF ctx IS NULL OR ctx->'actor'->>'role' NOT IN ('owner','staff') THEN RETURN NULL; END IF;
 lib:=(ctx->'actor'->>'library_id')::uuid; st:=(ctx->'actor'->>'staff_id')::uuid; own:=ctx->'actor'->>'role'='owner'; p:=ctx->'permissions';
 IF own THEN p:='{"collect":true,"students":true,"edit_profile":true,"admission":true,"photo":true,"discount":true,"inquiries":true,"inquiry_delete":true}'::jsonb; END IF;
 RETURN ctx||jsonb_build_object('permissions',p,
 'requests',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (SELECT id,student_id,staff_id,staff_name,student_name,seat_no,cash,online,amount,months,days,payment_date,expected_due,remaining_due,discount_amount,discount_reason,target_date,status,reason,ledger_id,receipt_status,created_at,decided_at FROM public.staff_payment_requests_v3 WHERE library_id=lib AND (own OR staff_id=st) ORDER BY created_at DESC,id LIMIT 500) x),'[]'::jsonb),
 'handovers',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (SELECT * FROM public.cash_handovers_v3 WHERE library_id=lib AND (own OR staff_id=st) ORDER BY created_at DESC,id LIMIT 500) x),'[]'::jsonb),
 'changes',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (SELECT * FROM public.staff_change_requests_v3 WHERE library_id=lib AND (own OR staff_id=st) ORDER BY created_at DESC,id LIMIT 500) x),'[]'::jsonb),
 'students',CASE WHEN own OR p->'students'='true'::jsonb THEN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.name,x.id) FROM (SELECT id,name,seat_no,status,shift FROM public.students WHERE library_id=lib AND status<>'left' ORDER BY name,id LIMIT 1000) x),'[]'::jsonb) ELSE '[]'::jsonb END,
 'members',CASE WHEN own THEN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.name,x.id) FROM (SELECT id,name,phone,active,permissions FROM public.library_staff_v3 WHERE library_id=lib) x),'[]'::jsonb) ELSE '[]'::jsonb END,
 'logs',CASE WHEN own AND p_view='activity' THEN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (SELECT * FROM public.staff_activity_v3 WHERE library_id=lib ORDER BY created_at DESC,id LIMIT 100) x),'[]'::jsonb) ELSE '[]'::jsonb END,
 'pending','[]'::jsonb);
END; $$;
REVOKE EXECUTE ON FUNCTION public.v3_fast_workspace(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.v3_fast_workspace(text,text) TO service_role;

COMMIT;

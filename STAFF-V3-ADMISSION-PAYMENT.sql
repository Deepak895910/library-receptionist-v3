-- TEST PROJECT ONLY. Requires STAFF-V3-PHOTO-DISCOUNT.sql.
begin;
alter table public.staff_admission_requests_v3
 add column if not exists initial_cash numeric(12,2) not null default 0 check(initial_cash>=0),
 add column if not exists initial_online numeric(12,2) not null default 0 check(initial_online>=0),
 add column if not exists initial_discount numeric(12,2) not null default 0 check(initial_discount>=0),
 add column if not exists initial_discount_reason text,
 add column if not exists initial_payment_date date,
 add column if not exists initial_payment_id uuid references public.staff_payment_requests_v3(id);

-- Keep the existing validated admission/photo submission, adding financial checks.
create or replace function public.v5_submit_admission(p_library uuid,p_staff uuid,p_name text,p_phone text,p_gender text,p_seat text,p_shift text,p_fee numeric,p_joining date,p_photo text,p_cash numeric,p_online numeric,p_discount numeric,p_discount_reason text)
returns public.staff_admission_requests_v3 language plpgsql set search_path=public,pg_temp as $$
declare r public.staff_admission_requests_v3%rowtype; st public.library_staff_v3%rowtype;
begin
 if p_cash is null or p_online is null or p_discount is null or p_fee is null or p_cash<0 or p_online<0 or p_discount<0 or p_cash<>round(p_cash,2) or p_online<>round(p_online,2) or p_discount<>round(p_discount,2) or p_cash+p_online+p_discount>p_fee then raise exception 'Invalid admission payment: total payment and discount must not exceed monthly fee'; end if;
 if p_discount=p_fee then raise exception 'Full fee waiver requires separate owner handling';end if;
 select * into st from public.library_staff_v3 where id=p_staff and library_id=p_library and active for update;
 if not found then raise exception 'Staff unavailable';end if;
 if p_cash+p_online>0 and coalesce(st.permissions->>'collect','false')<>'true' then raise exception 'Collection permission required';end if;
 if p_discount>0 and (coalesce(st.permissions->>'discount','false')<>'true' or length(trim(coalesce(p_discount_reason,''))) not between 1 and 300) then raise exception 'Discount permission and reason required';end if;
 r:=public.v4_submit_admission(p_library,p_staff,p_name,p_phone,p_gender,p_seat,p_shift,p_fee,p_joining,p_photo);
 update public.staff_admission_requests_v3 set initial_cash=p_cash,initial_online=p_online,initial_discount=p_discount,initial_discount_reason=case when p_discount>0 then trim(p_discount_reason) else null end,initial_payment_date=case when p_cash+p_online>0 then (now() at time zone 'Asia/Kolkata')::date else null end where id=r.id returning * into r;
 return r;
end;$$;

-- Serialize direct owner seat changes against pending staff reservations.
-- No role can silently occupy a pending seat via a normal students write.
create or replace function public.v5_guard_admission_seat() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if TG_OP='UPDATE' then
  if new.library_id is not distinct from old.library_id and new.seat_no is not distinct from old.seat_no and new.shift is not distinct from old.shift and (lower(coalesce(new.status,''))='left')=(lower(coalesce(old.status,''))='left') then return new;end if;
 end if;
 if new.library_id is null or lower(coalesce(new.status,''))='left' or coalesce(new.shift,'Morning')='Random' or upper(trim(coalesce(new.seat_no,''))) in ('','FLOATING','WAITING','HOLD') then return new;end if;
 perform pg_advisory_xact_lock(hashtextextended(new.library_id::text,331));
 if exists(select 1 from public.staff_admission_requests_v3 a where a.library_id=new.library_id and a.status='pending' and a.seat_no=upper(trim(new.seat_no)) and a.shift<>'Random' and (a.shift=coalesce(new.shift,'Morning') or a.shift='Full Day' or coalesce(new.shift,'Morning')='Full Day')) then raise exception 'Seat reserved by a pending admission request';end if;
 return new;
end;$$;
drop trigger if exists v5_guard_admission_seat on public.students;
create trigger v5_guard_admission_seat before insert or update of library_id,seat_no,shift,status on public.students for each row execute function public.v5_guard_admission_seat();

-- One approval transaction: admission, photo link, financial request and ledger.
create or replace function public.v3_decide_admission(p_library uuid,p_id uuid,p_approve boolean,p_note text,p_owner text) returns public.staff_admission_requests_v3 language plpgsql set search_path=public,pg_temp as $$
declare r public.staff_admission_requests_v3%rowtype; s public.students%rowtype; pay public.staff_payment_requests_v3%rowtype; pay_id uuid; target date; first_day date; remaining numeric; received numeric;
begin
 -- Acquire staff FK lock first, then students table and the reservation lock.
 -- Matches staff submissions and prevents approval from waiting on a staff row while holding the advisory lock.
 perform 1 from public.library_staff_v3 where id=(select staff_id from public.staff_admission_requests_v3 where id=p_id and library_id=p_library) for key share;
 if not found then raise exception 'Request unavailable';end if;
 lock table public.students in share row exclusive mode;
 perform pg_advisory_xact_lock(hashtextextended(p_library::text,331));
 select * into r from public.staff_admission_requests_v3 where id=p_id and library_id=p_library for update;
 if not found then raise exception 'Request unavailable';end if;
 if r.status<>'pending' then return r;end if;
 if not p_approve then
  if length(trim(coalesce(p_note,'')))=0 then raise exception 'Rejection reason required; include refund/reconciliation for any received funds';end if;
  update public.staff_admission_requests_v3 set status='rejected',owner_note=left(p_note,500),decided_at=now() where id=r.id returning * into r;
 else
  if exists(select 1 from public.students where library_id=p_library and phone=r.phone) then raise exception 'Student exists: reject and reconcile';end if;
  if r.shift<>'Random' and r.seat_no not in ('FLOATING','WAITING','HOLD') and exists(select 1 from public.students where library_id=p_library and lower(coalesce(status,''))<>'left' and upper(seat_no)=r.seat_no and coalesce(shift,'Morning')<>'Random' and (shift=r.shift or shift='Full Day' or r.shift='Full Day')) then raise exception 'Seat now occupied: reject and reconcile';end if;
  received:=r.initial_cash+r.initial_online;remaining:=r.monthly_fee-received-r.initial_discount;
  if remaining<0 or (received=0 and remaining=0) then raise exception 'Invalid initial fee';end if;
  first_day:=(date_trunc('month',r.joining_date)+interval '1 month')::date;
  target:=first_day+least(extract(day from r.joining_date)::integer,extract(day from (first_day+interval '1 month - 1 day'))::integer)-1;
  -- Release only this reservation inside the transaction. Rollback restores it on any failure.
  update public.staff_admission_requests_v3 set status='approved' where id=r.id;
  insert into public.students(library_id,name,phone,gender,seat_no,shift,monthly_fee,joining_date,billing_cycle_day,due_date,status,balance_due,photo_path,pending_paid_until)
  values(p_library,r.name,r.phone,r.gender,r.seat_no,r.shift,r.monthly_fee,r.joining_date::text,extract(day from r.joining_date)::integer,r.joining_date::text,'due',case when received=0 and r.initial_discount>0 then remaining else 0 end,r.photo_path,case when received=0 and r.initial_discount>0 then target else null end) returning * into s;
  if received>0 then
   pay_id:=gen_random_uuid();
   insert into public.staff_payment_requests_v3(id,library_id,student_id,staff_id,staff_name,student_name,student_phone,seat_no,shift,student_gender,cash,online,amount,months,days,payment_date,expected_due,remaining_due,target_date,snapshot,discount,discount_amount,discount_reason)
   values(pay_id,p_library,s.id,r.staff_id,r.staff_name,s.name,s.phone,s.seat_no,s.shift,s.gender,r.initial_cash,r.initial_online,received,1,0,coalesce(r.initial_payment_date,(now() at time zone 'Asia/Kolkata')::date),r.monthly_fee,remaining,target,public.v3_payment_snapshot(s),r.initial_discount>0,r.initial_discount,r.initial_discount_reason);
   pay:=public.v3_decide_payment(p_library,pay_id,true,null,p_owner);
   if pay.status<>'approved' or pay.ledger_id is null then raise exception 'Initial payment not confirmed';end if;
  end if;
  update public.staff_admission_requests_v3 set student_id=s.id,initial_payment_id=pay_id,owner_note=left(p_note,500),decided_at=now() where id=r.id returning * into r;
 end if;
 insert into public.staff_activity_v3(library_id,staff_id,actor_name,action,details) values(p_library,r.staff_id,p_owner,'admission_'||r.status,r.id::text);
 return r;
end;$$;
revoke execute on function public.v5_submit_admission(uuid,uuid,text,text,text,text,text,numeric,date,text,numeric,numeric,numeric,text),public.v5_guard_admission_seat(),public.v3_decide_admission(uuid,uuid,boolean,text,text) from public,anon,authenticated;
grant execute on function public.v5_submit_admission(uuid,uuid,text,text,text,text,text,numeric,date,text,numeric,numeric,numeric,text),public.v5_guard_admission_seat(),public.v3_decide_admission(uuid,uuid,boolean,text,text) to service_role;
commit;

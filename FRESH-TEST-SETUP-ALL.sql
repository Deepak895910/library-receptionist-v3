-- EMPTY SYNTHETIC TEST DATABASE ONLY. NEVER RUN ON THE CURRENT OR LIVE DATABASE.
BEGIN;
-- ===== RECEPTIONIST-TEST-BASE.sql =====
-- TEST PROJECT ONLY. Synthetic schema and dummy records, not a production backup.
-- Abort if any of the app's base tables already exists.

do $$
declare t text;
begin
  foreach t in array array['libraries','admin_users','students','fee_payments','inquiries','library_expenses','library_feedbacks','library_notes','library_lockers','library_staff_v3'] loop
    if to_regclass('public.'||t) is not null then
      raise exception 'Expected empty test database: table % already exists. Nothing changed.',t;
    end if;
  end loop;
end $$;

create table public.libraries (
 id uuid primary key default gen_random_uuid(), created_at timestamptz default now(),
 name text not null, owner_name text, phone text not null unique, password text not null,
 city text, plan_status text default 'active', expiry_date date, total_seats integer default 20,
 monthly_charge numeric default 600, seats_config text default 'A1-A20', logo_url text,
 auto_reminder_enabled boolean default false
);
create table public.admin_users (
 id uuid primary key default gen_random_uuid(), username text not null unique,
 password text not null, created_at timestamptz default now()
);
create table public.students (
 id uuid primary key default gen_random_uuid(), created_at timestamptz default now(),
 name text not null, phone text not null, seat_no text, shift text, monthly_fee numeric default 600,
 due_date text, status text default 'due', library_id uuid not null references public.libraries(id),
 joining_date text, last_paid_date text, last_payment_mode text, balance_due numeric default 0,
 last_reminder_date date, last_payment_date date, billing_cycle_day integer,
 reminder_snoozed_until date, reminder_pause_until date, photo_path text
);
create table public.fee_payments (
 id uuid primary key default gen_random_uuid(), library_id uuid not null references public.libraries(id),
 student_id uuid, student_name text, seat_no text, amount_paid numeric not null,
 months_count integer default 1, payment_mode text, payment_date date,
 paid_until_date date, created_at timestamptz default now()
);
create table public.inquiries (
 id uuid primary key default gen_random_uuid(), library_id uuid not null references public.libraries(id),
 name text, phone text, interested_shift text, interested_seat text, notes text,
 status text default 'pending', created_at timestamptz default now(), last_called_at timestamptz
);
create table public.library_expenses (
 id uuid primary key default gen_random_uuid(), library_id uuid not null references public.libraries(id),
 title text, amount numeric, category text, expense_date date, created_at timestamptz default now()
);
create table public.library_feedbacks (
 id uuid primary key default gen_random_uuid(), library_id uuid not null references public.libraries(id),
 student_name text, phone text, seat_no text, rating integer, category text, message text,
 status text default 'pending', created_at timestamptz default now()
);
create table public.library_notes (
 id uuid primary key default gen_random_uuid(), library_id uuid not null references public.libraries(id),
 title text, content text, created_at timestamptz default now(), updated_at timestamptz default now()
);
create table public.library_lockers (
 id uuid primary key default gen_random_uuid(), library_id uuid not null references public.libraries(id),
 locker_no text, student_id uuid, student_name text, remarks text, created_at timestamptz default now()
);
-- Never reproduce the old open browser permissions, even in staging.
do $$ declare t text; begin
 foreach t in array array['libraries','admin_users','students','fee_payments','inquiries','library_expenses','library_feedbacks','library_notes','library_lockers'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on table public.%I from public,anon,authenticated',t);
  execute format('grant select,insert,update,delete on table public.%I to service_role',t);
 end loop;
end $$;
insert into storage.buckets(id,name,public) values ('student-photos','student-photos',false),('library-logos','library-logos',true) on conflict(id) do nothing;

-- Invented records for local testing only. Do not send WhatsApp to these numbers.
insert into public.libraries(name,owner_name,phone,password,city,expiry_date)
values ('DEMO TEST LIBRARY','Demo Owner','6000000000',replace(gen_random_uuid()::text,'-',''),'Test City',current_date+365);
insert into public.admin_users(username,password) values ('test-admin',replace(gen_random_uuid()::text,'-',''));
insert into public.students(library_id,name,phone,seat_no,shift,monthly_fee,joining_date,last_paid_date,due_date,billing_cycle_day,status)
select id,'Demo Student A','0000000001','A1','Full Day',600,(current_date-interval '1 month')::date::text,current_date::text,current_date::text,extract(day from current_date)::integer,'due'
from public.libraries where phone='6000000000';
insert into public.students(library_id,name,phone,seat_no,shift,monthly_fee,joining_date,last_paid_date,due_date,billing_cycle_day,status)
select id,'Demo Student B','0000000002','A2','Full Day',600,(current_date-interval '1 month')::date::text,current_date::text,current_date::text,extract(day from current_date)::integer,'due'
from public.libraries where phone='6000000000';


-- ===== STAFF-V3.sql =====
-- Run on a staging clone first. This is an atomic, additive migration, except for access revocation.
-- Legacy owner/admin browser access is replaced by the authenticated server proxy.

create table if not exists public.library_staff_v3(id uuid primary key default gen_random_uuid(),library_id uuid not null references public.libraries(id),name text not null,phone text not null unique,password_hash text not null,active boolean not null default true,permissions jsonb not null default '{"collect":true,"students":true,"edit_profile":true}'::jsonb,created_at timestamptz not null default now());
create table if not exists public.app_sessions_v3(token_hash text primary key,role text not null check(role in ('owner','staff','admin')),library_id uuid,staff_id uuid references public.library_staff_v3(id),name text not null,expires_at timestamptz not null);
create table if not exists public.public_inquiry_tokens_v3(id uuid primary key,token_hash text not null,expires_at timestamptz not null);
create table if not exists public.login_attempts_v3(key text primary key,started_at timestamptz not null default now(),attempts integer not null default 1);
create table if not exists public.staff_payment_requests_v3(id uuid primary key default gen_random_uuid(),library_id uuid not null references public.libraries(id),student_id uuid not null,staff_id uuid references public.library_staff_v3(id),staff_name text not null,student_name text not null,student_phone text not null,seat_no text,shift text,cash numeric(12,2) not null check(cash>=0),online numeric(12,2) not null check(online>=0),amount numeric(12,2) not null check(amount>0),months integer not null,days integer not null default 0,payment_date date not null,expected_due numeric(12,2) not null,remaining_due numeric(12,2) not null,target_date date not null,snapshot jsonb not null,discount boolean not null default false,status text not null default 'pending' check(status in('pending','approved','rejected')),reason text,ledger_id text,receipt_status text not null default 'not_ready',created_at timestamptz not null default now(),decided_at timestamptz,check(amount=cash+online));
alter table public.staff_payment_requests_v3 add column if not exists student_gender text;
create unique index if not exists staff_one_pending_v3 on public.staff_payment_requests_v3(student_id) where status='pending';
create table if not exists public.staff_activity_v3(id uuid primary key default gen_random_uuid(),library_id uuid not null,staff_id uuid,actor_name text not null,action text not null,details text,created_at timestamptz not null default now());
create table if not exists public.staff_change_requests_v3(id uuid primary key default gen_random_uuid(),library_id uuid not null,staff_id uuid not null references public.library_staff_v3(id),student_id uuid not null,student_name text not null,staff_name text not null,kind text not null,reason text not null,status text not null default 'pending' check(status in('pending','approved','rejected')),owner_note text,created_at timestamptz not null default now(),decided_at timestamptz);
create table if not exists public.cash_handovers_v3(id uuid primary key default gen_random_uuid(),library_id uuid not null,staff_id uuid not null references public.library_staff_v3(id),amount numeric(12,2) not null check(amount>0),status text not null default 'pending' check(status in('pending','approved','rejected')),created_at timestamptz not null default now(),decided_at timestamptz);
alter table public.students add column if not exists gender text check(gender in('male','female','other'));
alter table public.students add column if not exists pending_paid_until date;
alter table public.fee_payments add column if not exists cash_amount numeric(12,2);
alter table public.fee_payments add column if not exists online_amount numeric(12,2);
alter table public.fee_payments add column if not exists remaining_due numeric(12,2);
alter table public.fee_payments add column if not exists collected_by uuid references public.library_staff_v3(id);
alter table public.fee_payments add column if not exists staff_request_id uuid references public.staff_payment_requests_v3(id);
create unique index if not exists fee_request_v3 on public.fee_payments(staff_request_id) where staff_request_id is not null;
create or replace function public.v3_login_attempt(p_key text) returns boolean language plpgsql set search_path=public,pg_temp as $$
declare n integer;begin insert into public.login_attempts_v3(key) values(p_key) on conflict(key) do update set attempts=case when login_attempts_v3.started_at<now()-interval '10 minutes' then 1 else least(login_attempts_v3.attempts+1,1000) end,started_at=case when login_attempts_v3.started_at<now()-interval '10 minutes' then now() else login_attempts_v3.started_at end returning attempts into n;return n<=8;end;$$;
create or replace function public.v3_payment_snapshot(s public.students) returns jsonb language sql stable set search_path=public,pg_temp as $$select jsonb_build_object('fee',s.monthly_fee,'balance',s.balance_due,'joining',s.joining_date,'paid',s.last_paid_date,'last_payment',s.last_payment_date,'status',s.status,'pending_until',s.pending_paid_until,'cycle',s.billing_cycle_day,'name',s.name,'phone',s.phone,'seat',s.seat_no,'shift',s.shift,'gender',s.gender)$$;
create or replace function public.v3_create_payment(p_id uuid,p_library uuid,p_student uuid,p_staff uuid,p_name text,p_cash numeric,p_online numeric,p_months integer,p_days integer,p_date date,p_discount boolean default false) returns public.staff_payment_requests_v3 language plpgsql set search_path=public,pg_temp as $$
declare s public.students%rowtype; r public.staff_payment_requests_v3%rowtype; need numeric; old_due numeric; total numeric; base date; target date; first_day date; cycle integer; st public.library_staff_v3%rowtype;
begin
if p_cash is null or p_online is null or p_cash<0 or p_online<0 or p_cash<>round(p_cash,2) or p_online<>round(p_online,2) or p_cash+p_online<=0 or p_cash+p_online>10000000 or p_months not between 1 and 12 or p_days not between 0 and 365 or p_date is null or p_date>(now() at time zone 'Asia/Kolkata')::date then raise exception 'Invalid payment details';end if;
if p_staff is not null then select * into st from public.library_staff_v3 where id=p_staff and library_id=p_library and active for update;if not found or not coalesce((st.permissions->>'collect')::boolean,false) then raise exception 'Collection not allowed';end if;p_name:=st.name;if p_discount or p_date<>(now() at time zone 'Asia/Kolkata')::date then raise exception 'Staff cannot apply discounts or backdate payments';end if;end if;
select * into s from public.students where id=p_student and library_id=p_library for update;if not found or s.status='left' then raise exception 'Student unavailable';end if;
select * into r from public.staff_payment_requests_v3 where id=p_id;if found then if r.library_id<>p_library or r.student_id<>p_student or r.staff_id is distinct from p_staff or r.cash<>p_cash or r.online<>p_online or r.months<>p_months or r.days<>p_days or r.payment_date<>p_date or r.discount<>p_discount then raise exception 'Request ID already used';end if;return r;end if;
old_due:=greatest(coalesce(s.balance_due,0),0);base:=coalesce(s.last_paid_date::date,s.joining_date::date);if base is null then raise exception 'Missing joining date';end if;cycle:=least(31,greatest(1,coalesce(s.billing_cycle_day,extract(day from s.joining_date::date)::integer,1)));
if old_due>0 then if p_months<>1 or p_days<>0 then raise exception 'Clear existing partial balance first (1 month)';end if;need:=old_due;if s.pending_paid_until is not null then target:=s.pending_paid_until;end if;else need:=case when p_days>0 then round(s.monthly_fee::numeric*p_days/30) else s.monthly_fee::numeric*p_months end;end if;
if target is null then if p_days>0 then target:=base+p_days;else first_day:=(date_trunc('month',base)+make_interval(months=>p_months))::date;target:=first_day+least(cycle,extract(day from (first_day+interval '1 month - 1 day'))::integer)-1;end if;end if;
total:=p_cash+p_online;if total>need then raise exception 'Payment exceeds due';end if;
insert into public.staff_payment_requests_v3(id,library_id,student_id,staff_id,staff_name,student_name,student_phone,seat_no,shift,student_gender,cash,online,amount,months,days,payment_date,expected_due,remaining_due,target_date,snapshot,discount) values(p_id,p_library,p_student,p_staff,p_name,s.name,s.phone,s.seat_no,s.shift,s.gender,p_cash,p_online,total,p_months,p_days,p_date,need,case when p_discount then 0 else need-total end,target,public.v3_payment_snapshot(s),p_discount) returning * into r;
insert into public.staff_activity_v3(library_id,staff_id,actor_name,action,details) values(p_library,p_staff,p_name,'payment_requested',r.id::text);return r;end;$$;
create or replace function public.v3_decide_payment(p_library uuid,p_id uuid,p_approve boolean,p_reason text,p_owner text) returns public.staff_payment_requests_v3 language plpgsql set search_path=public,pg_temp as $$
declare r public.staff_payment_requests_v3%rowtype;s public.students%rowtype; f public.fee_payments%rowtype; paid date; ledger text; mode text;begin
select * into r from public.staff_payment_requests_v3 where id=p_id and library_id=p_library for update;if not found then raise exception 'Payment request not found';end if;if r.status<>'pending' then return r;end if;
if not p_approve then if length(trim(coalesce(p_reason,'')))=0 then raise exception 'Rejection reason required';end if;update public.staff_payment_requests_v3 set status='rejected',reason=left(p_reason,500),decided_at=now() where id=r.id returning * into r;else
select * into s from public.students where id=r.student_id and library_id=p_library for update;if not found or public.v3_payment_snapshot(s) is distinct from r.snapshot then raise exception 'Student or fee changed since request; reject and re-enter after reconciliation';end if;
paid:=case when r.remaining_due=0 then r.target_date else s.last_paid_date::date end;mode:=case when r.online>0 then 'UPI/Online' else 'Cash' end;f.payment_mode:=mode;s.status:=case when r.remaining_due>0 then 'due' else 'paid' end;
insert into public.fee_payments(library_id,student_id,student_name,seat_no,amount_paid,months_count,payment_mode,payment_date,paid_until_date,cash_amount,online_amount,remaining_due,collected_by,staff_request_id) values(p_library,s.id,s.name,s.seat_no,r.amount,r.months,f.payment_mode,r.payment_date,paid,r.cash,r.online,r.remaining_due,r.staff_id,r.id) returning id::text into ledger;
s.due_date:=coalesce(paid,s.joining_date::date)::text;
update public.students set balance_due=r.remaining_due,last_paid_date=paid,last_payment_date=r.payment_date,due_date=s.due_date,status=s.status,last_payment_mode=f.payment_mode,last_reminder_date=null,reminder_pause_until=null,pending_paid_until=case when r.remaining_due>0 then r.target_date else null end where id=s.id and library_id=p_library;
update public.staff_payment_requests_v3 set status='approved',ledger_id=ledger,receipt_status='queued',decided_at=now() where id=r.id returning * into r;end if;
insert into public.staff_activity_v3(library_id,staff_id,actor_name,action,details) values(p_library,r.staff_id,p_owner,'payment_'||r.status,r.id::text);return r;end;$$;
create or replace function public.v3_owner_payment(p_id uuid,p_library uuid,p_student uuid,p_name text,p_cash numeric,p_online numeric,p_months integer,p_days integer,p_date date,p_discount boolean) returns public.staff_payment_requests_v3 language plpgsql set search_path=public,pg_temp as $$declare r public.staff_payment_requests_v3;begin r:=public.v3_create_payment(p_id,p_library,p_student,null,p_name,p_cash,p_online,p_months,p_days,p_date,p_discount);return public.v3_decide_payment(p_library,r.id,true,null,p_name);end;$$;
create or replace function public.v3_handover(p_library uuid,p_staff uuid,p_amount numeric) returns public.cash_handovers_v3 language plpgsql set search_path=public,pg_temp as $$declare collected numeric; reserved numeric; r public.cash_handovers_v3;begin
if p_amount is null or p_amount<=0 or p_amount<>round(p_amount,2) then raise exception 'Invalid cash amount';end if;
perform 1 from public.library_staff_v3 where id=p_staff and library_id=p_library and active for update;if not found then raise exception 'Staff unavailable';end if;
select coalesce(sum(cash),0) into collected from public.staff_payment_requests_v3 where library_id=p_library and staff_id=p_staff and status='approved';
select coalesce(sum(amount),0) into reserved from public.cash_handovers_v3 where library_id=p_library and staff_id=p_staff and status in ('pending','approved');if p_amount>collected-reserved then raise exception 'Amount exceeds available approved cash';end if;
insert into public.cash_handovers_v3(library_id,staff_id,amount) values(p_library,p_staff,p_amount) returning * into r;return r;end;$$;
revoke execute on function public.v3_handover(uuid,uuid,numeric) from public,anon,authenticated;
grant execute on function public.v3_handover(uuid,uuid,numeric) to service_role;
-- Server only: no direct anonymous access to old or new private tables.
do $$declare t text; cols text;begin foreach t in array array['libraries','admin_users','students','fee_payments','inquiries','library_expenses','library_feedbacks','library_notes','library_lockers','library_staff_v3','app_sessions_v3','login_attempts_v3','staff_payment_requests_v3','staff_activity_v3','cash_handovers_v3','staff_change_requests_v3','public_inquiry_tokens_v3'] loop if to_regclass('public.'||t) is not null then execute format('alter table public.%I enable row level security',t);execute format('revoke all on table public.%I from public,anon,authenticated',t);select string_agg(quote_ident(column_name),',') into cols from information_schema.columns where table_schema='public' and table_name=t;if cols is not null then execute format('revoke all privileges (%s) on table public.%I from public,anon,authenticated',cols,t);end if;execute format('grant select,insert,update,delete on table public.%I to service_role',t);end if;end loop;end;$$;
-- Prevent direct access via other public views/functions from anon/authenticated: inspect any additional app-specific grants separately.
revoke execute on function public.v3_login_attempt(text),public.v3_payment_snapshot(public.students),public.v3_create_payment(uuid,uuid,uuid,uuid,text,numeric,numeric,integer,integer,date,boolean),public.v3_decide_payment(uuid,uuid,boolean,text,text),public.v3_owner_payment(uuid,uuid,uuid,text,numeric,numeric,integer,integer,date,boolean) from public,anon,authenticated;
grant execute on function public.v3_login_attempt(text),public.v3_payment_snapshot(public.students),public.v3_create_payment(uuid,uuid,uuid,uuid,text,numeric,numeric,integer,integer,date,boolean),public.v3_decide_payment(uuid,uuid,boolean,text,text),public.v3_owner_payment(uuid,uuid,uuid,text,numeric,numeric,integer,integer,date,boolean) to service_role;
-- Block legacy public policies for these buckets, without changing other buckets.
drop policy if exists v3_private_staff_objects on storage.objects;
create policy v3_private_staff_objects on storage.objects as restrictive for all to anon,authenticated using(bucket_id not in ('student-photos','library-logos')) with check(bucket_id not in ('student-photos','library-logos'));
update storage.buckets set public=false where id='student-photos';


-- ===== STAFF-V3-SHARED-DASHBOARD.sql =====
-- TEST DATABASE ONLY. Run after STAFF-V3.sql. No changes to legacy table grants.

create table if not exists public.staff_admission_requests_v3 (
 id uuid primary key default gen_random_uuid(), library_id uuid not null references public.libraries(id), staff_id uuid not null references public.library_staff_v3(id), staff_name text not null,
 name text not null, phone text not null, gender text, seat_no text not null, shift text not null, monthly_fee numeric(12,2) not null, joining_date date not null,
 status text not null default 'pending' check(status in ('pending','approved','rejected')), owner_note text, student_id uuid, created_at timestamptz not null default now(), decided_at timestamptz
);
create unique index if not exists v3_pending_admission_phone on public.staff_admission_requests_v3(library_id,phone) where status='pending';
alter table public.staff_admission_requests_v3 enable row level security;
revoke all on public.staff_admission_requests_v3 from public,anon,authenticated;
grant select,insert,update,delete on public.staff_admission_requests_v3 to service_role;
create or replace function public.v3_submit_admission(p_library uuid,p_staff uuid,p_name text,p_phone text,p_gender text,p_seat text,p_shift text,p_fee numeric,p_joining date) returns public.staff_admission_requests_v3 language plpgsql set search_path=public,pg_temp as $$
declare st public.library_staff_v3%rowtype; r public.staff_admission_requests_v3%rowtype;
begin
 select * into st from public.library_staff_v3 where id=p_staff and library_id=p_library and active for update;
 if not found or coalesce(st.permissions->>'admission','false')<>'true' then raise exception 'Admission permission required';end if;
 if p_name is null or length(trim(p_name)) not between 1 and 100 or p_phone is null or p_phone!~'^[0-9]{10}$' or p_gender is null or p_gender not in ('','male','female','other') or p_shift is null or p_shift not in ('Morning','Evening','Full Day','Random') or p_seat is null or length(p_seat) not between 1 and 50 or p_fee is null or p_fee<=0 or p_fee>1000000 or p_fee<>round(p_fee,2) or p_joining is null or p_joining not between current_date-30 and current_date+365 then raise exception 'Invalid admission details';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_library::text,331));
 if exists(select 1 from public.students where library_id=p_library and phone=p_phone) then raise exception 'Existing student: owner must use re-admission or edit';end if;
 if p_shift<>'Random' and p_seat not in ('FLOATING','WAITING','HOLD') then
  if exists(select 1 from public.students where library_id=p_library and lower(coalesce(status,''))<>'left' and upper(seat_no)=p_seat and coalesce(shift,'Morning')<>'Random' and (shift=p_shift or shift='Full Day' or p_shift='Full Day')) or exists(select 1 from public.staff_admission_requests_v3 where library_id=p_library and status='pending' and seat_no=p_seat and shift<>'Random' and (shift=p_shift or shift='Full Day' or p_shift='Full Day')) then raise exception 'Seat already occupied or requested';end if;
 end if;
 insert into public.staff_admission_requests_v3(library_id,staff_id,staff_name,name,phone,gender,seat_no,shift,monthly_fee,joining_date) values(p_library,p_staff,st.name,trim(p_name),p_phone,nullif(p_gender,''),p_seat,p_shift,p_fee,p_joining) returning * into r;
 insert into public.staff_activity_v3(library_id,staff_id,actor_name,action,details) values(p_library,p_staff,st.name,'admission_requested',r.id::text);return r;
end;$$;
create or replace function public.v3_decide_admission(p_library uuid,p_id uuid,p_approve boolean,p_note text,p_owner text) returns public.staff_admission_requests_v3 language plpgsql set search_path=public,pg_temp as $$
declare r public.staff_admission_requests_v3%rowtype; new_id uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_library::text,331));
 select * into r from public.staff_admission_requests_v3 where id=p_id and library_id=p_library for update;
 if not found then raise exception 'Request unavailable';end if;if r.status<>'pending' then return r;end if;
 if p_approve then
  lock table public.students in share row exclusive mode;
  if exists(select 1 from public.students where library_id=p_library and phone=r.phone) then raise exception 'Student exists: reject and reconcile';end if;
  if r.shift<>'Random' and r.seat_no not in ('FLOATING','WAITING','HOLD') and exists(select 1 from public.students where library_id=p_library and lower(coalesce(status,''))<>'left' and upper(seat_no)=r.seat_no and coalesce(shift,'Morning')<>'Random' and (shift=r.shift or shift='Full Day' or r.shift='Full Day')) then raise exception 'Seat now occupied: reject and select another';end if;
  insert into public.students(library_id,name,phone,gender,seat_no,shift,monthly_fee,joining_date,billing_cycle_day,due_date,status,balance_due) values(p_library,r.name,r.phone,r.gender,r.seat_no,r.shift,r.monthly_fee,r.joining_date::text,extract(day from r.joining_date)::integer,r.joining_date::text,'due',0) returning id into new_id;
 else if length(trim(coalesce(p_note,'')))=0 then raise exception 'Rejection reason required';end if;end if;
 update public.staff_admission_requests_v3 set status=case when p_approve then 'approved' else 'rejected' end,student_id=new_id,owner_note=left(p_note,500),decided_at=now() where id=r.id returning * into r;
 insert into public.staff_activity_v3(library_id,staff_id,actor_name,action,details) values(p_library,r.staff_id,p_owner,'admission_'||r.status,r.id::text);return r;
end;$$;
revoke execute on function public.v3_submit_admission(uuid,uuid,text,text,text,text,text,numeric,date),public.v3_decide_admission(uuid,uuid,boolean,text,text) from public,anon,authenticated;
grant execute on function public.v3_submit_admission(uuid,uuid,text,text,text,text,text,numeric,date),public.v3_decide_admission(uuid,uuid,boolean,text,text) to service_role;


-- ===== STAFF-V3-PHOTO-DISCOUNT.sql =====
-- TEST DATABASE ONLY; after STAFF-V3-SHARED-DASHBOARD.sql

alter table public.staff_admission_requests_v3 add column if not exists photo_path text;
alter table public.staff_payment_requests_v3 add column if not exists discount_amount numeric(12,2) not null default 0 check(discount_amount>=0), add column if not exists discount_reason text;
alter table public.fee_payments add column if not exists discount_amount numeric(12,2) not null default 0 check(discount_amount>=0), add column if not exists discount_reason text;
-- Backfill historic concessions only when their approved request records exist.
update public.staff_payment_requests_v3 set discount_amount=greatest(0,expected_due-amount-remaining_due),discount_reason='Legacy concession' where discount and discount_amount=0 and expected_due>amount+remaining_due;
update public.fee_payments f set discount_amount=r.discount_amount,discount_reason=r.discount_reason from public.staff_payment_requests_v3 r where f.staff_request_id=r.id and r.status='approved' and f.library_id=r.library_id and f.discount_amount=0 and r.discount_amount>0;
create or replace function public.v4_create_payment(p_id uuid,p_library uuid,p_student uuid,p_staff uuid,p_name text,p_cash numeric,p_online numeric,p_months integer,p_days integer,p_date date,p_discount boolean, p_discount_amount numeric, p_discount_reason text) returns public.staff_payment_requests_v3 language plpgsql set search_path=public,pg_temp as $$
declare s public.students%rowtype; r public.staff_payment_requests_v3%rowtype; need numeric; old_due numeric; total numeric; base date; target date; first_day date; cycle integer; st public.library_staff_v3%rowtype;
begin
if p_discount_amount is null or p_discount_amount<0 or p_discount_amount<>round(p_discount_amount,2) or p_discount_amount>10000000 or (p_discount and p_discount_amount<>0) then raise exception 'Invalid discount';end if;
if p_cash is null or p_online is null or p_cash<0 or p_online<0 or p_cash<>round(p_cash,2) or p_online<>round(p_online,2) or p_cash+p_online<=0 or p_cash+p_online>10000000 or p_months not between 1 and 12 or p_days not between 0 and 365 or p_date is null or p_date>(now() at time zone 'Asia/Kolkata')::date then raise exception 'Invalid payment details';end if;
if p_staff is not null then select * into st from public.library_staff_v3 where id=p_staff and library_id=p_library and active for update;if not found or not coalesce((st.permissions->>'collect')::boolean,false) then raise exception 'Collection not allowed';end if;p_name:=st.name;if p_discount or p_date<>(now() at time zone 'Asia/Kolkata')::date then raise exception 'Staff cannot use full waiver or backdate payments';end if;if p_discount_amount>0 and coalesce(st.permissions->>'discount','false')<>'true' then raise exception 'Discount permission required';end if;end if;
select * into s from public.students where id=p_student and library_id=p_library for update;if not found or s.status='left' then raise exception 'Student unavailable';end if;
select * into r from public.staff_payment_requests_v3 where id=p_id;if found then if r.library_id<>p_library or r.student_id<>p_student or r.staff_id is distinct from p_staff or r.cash<>p_cash or r.online<>p_online or r.months<>p_months or r.days<>p_days or r.payment_date<>p_date or r.discount<>(p_discount or p_discount_amount>0) or (not p_discount and r.discount_amount<>p_discount_amount) or (p_discount_amount>0 and r.discount_reason is distinct from trim(p_discount_reason)) then raise exception 'Request ID already used';end if;return r;end if;
old_due:=greatest(coalesce(s.balance_due,0),0);base:=coalesce(s.last_paid_date::date,s.joining_date::date);if base is null then raise exception 'Missing joining date';end if;cycle:=least(31,greatest(1,coalesce(s.billing_cycle_day,extract(day from s.joining_date::date)::integer,1)));
if old_due>0 then if p_months<>1 or p_days<>0 then raise exception 'Clear existing partial balance first (1 month)';end if;need:=old_due;if s.pending_paid_until is not null then target:=s.pending_paid_until;end if;else need:=case when p_days>0 then round(s.monthly_fee::numeric*p_days/30) else s.monthly_fee::numeric*p_months end;end if;
if target is null then if p_days>0 then target:=base+p_days;else first_day:=(date_trunc('month',base)+make_interval(months=>p_months))::date;target:=first_day+least(cycle,extract(day from (first_day+interval '1 month - 1 day'))::integer)-1;end if;end if;
total:=p_cash+p_online;if total>need then raise exception 'Payment exceeds due';end if;
if p_discount then p_discount_amount:=need-total;p_discount_reason:='Owner full settlement';end if;
if p_discount_amount>need-total then raise exception 'Discount exceeds unpaid fee';end if;
if p_discount_amount>0 and length(trim(coalesce(p_discount_reason,''))) not between 1 and 300 then raise exception 'Discount reason required';end if;
insert into public.staff_payment_requests_v3(id,library_id,student_id,staff_id,staff_name,student_name,student_phone,seat_no,shift,student_gender,cash,online,amount,months,days,payment_date,expected_due,remaining_due,target_date,snapshot,discount,discount_amount,discount_reason) values(p_id,p_library,p_student,p_staff,p_name,s.name,s.phone,s.seat_no,s.shift,s.gender,p_cash,p_online,total,p_months,p_days,p_date,need,need-total-p_discount_amount,target,public.v3_payment_snapshot(s),(p_discount or p_discount_amount>0),p_discount_amount,case when p_discount_amount>0 then trim(p_discount_reason) else null end) returning * into r;
insert into public.staff_activity_v3(library_id,staff_id,actor_name,action,details) values(p_library,p_staff,p_name,'payment_requested',r.id::text);return r;end;$$;
create or replace function public.v3_decide_payment(p_library uuid,p_id uuid,p_approve boolean,p_reason text,p_owner text) returns public.staff_payment_requests_v3 language plpgsql set search_path=public,pg_temp as $$
declare r public.staff_payment_requests_v3%rowtype;s public.students%rowtype; f public.fee_payments%rowtype; paid date; ledger text; mode text;begin
select * into r from public.staff_payment_requests_v3 where id=p_id and library_id=p_library for update;if not found then raise exception 'Payment request not found';end if;if r.status<>'pending' then return r;end if;
if not p_approve then if length(trim(coalesce(p_reason,'')))=0 then raise exception 'Rejection reason required';end if;update public.staff_payment_requests_v3 set status='rejected',reason=left(p_reason,500),decided_at=now() where id=r.id returning * into r;else
select * into s from public.students where id=r.student_id and library_id=p_library for update;if not found or public.v3_payment_snapshot(s) is distinct from r.snapshot then raise exception 'Student or fee changed since request; reject and re-enter after reconciliation';end if;
paid:=case when r.remaining_due=0 then r.target_date else s.last_paid_date::date end;mode:=case when r.online>0 then 'UPI/Online' else 'Cash' end;f.payment_mode:=mode;s.status:=case when r.remaining_due>0 then 'due' else 'paid' end;
insert into public.fee_payments(library_id,student_id,student_name,seat_no,amount_paid,months_count,payment_mode,payment_date,paid_until_date,cash_amount,online_amount,remaining_due,collected_by,staff_request_id,discount_amount,discount_reason) values(p_library,s.id,s.name,s.seat_no,r.amount,r.months,f.payment_mode,r.payment_date,paid,r.cash,r.online,r.remaining_due,r.staff_id,r.id,r.discount_amount,r.discount_reason) returning id::text into ledger;
s.due_date:=coalesce(paid,s.joining_date::date)::text;
update public.students set balance_due=r.remaining_due,last_paid_date=paid,last_payment_date=r.payment_date,due_date=s.due_date,status=s.status,last_payment_mode=f.payment_mode,last_reminder_date=null,reminder_pause_until=null,pending_paid_until=case when r.remaining_due>0 then r.target_date else null end where id=s.id and library_id=p_library;
update public.staff_payment_requests_v3 set status='approved',ledger_id=ledger,receipt_status='queued',decided_at=now() where id=r.id returning * into r;end if;
insert into public.staff_activity_v3(library_id,staff_id,actor_name,action,details) values(p_library,r.staff_id,p_owner,'payment_'||r.status,r.id::text);return r;end;$$;
create or replace function public.v4_owner_payment(p_id uuid,p_library uuid,p_student uuid,p_name text,p_cash numeric,p_online numeric,p_months integer,p_days integer,p_date date,p_discount boolean,p_discount_amount numeric,p_discount_reason text) returns public.staff_payment_requests_v3 language plpgsql set search_path=public,pg_temp as $$declare r public.staff_payment_requests_v3;begin r:=public.v4_create_payment(p_id,p_library,p_student,null,p_name,p_cash,p_online,p_months,p_days,p_date,p_discount,p_discount_amount,p_discount_reason);return public.v3_decide_payment(p_library,r.id,true,null,p_name);end;$$;
create or replace function public.v4_submit_admission(p_library uuid,p_staff uuid,p_name text,p_phone text,p_gender text,p_seat text,p_shift text,p_fee numeric,p_joining date,p_photo text) returns public.staff_admission_requests_v3 language plpgsql set search_path=public,pg_temp as $$
declare st public.library_staff_v3%rowtype; r public.staff_admission_requests_v3%rowtype;
begin
 select * into st from public.library_staff_v3 where id=p_staff and library_id=p_library and active for update;
 if not found or coalesce(st.permissions->>'admission','false')<>'true' then raise exception 'Admission permission required';end if;
 if p_name is null or length(trim(p_name)) not between 1 and 100 or p_phone is null or p_phone!~'^[0-9]{10}$' or p_gender is null or p_gender not in ('','male','female','other') or p_shift is null or p_shift not in ('Morning','Evening','Full Day','Random') or p_seat is null or length(p_seat) not between 1 and 50 or p_fee is null or p_fee<=0 or p_fee>1000000 or p_fee<>round(p_fee,2) or p_joining is null or p_joining not between current_date-30 and current_date+365 then raise exception 'Invalid admission details';end if;
 if p_photo is not null and coalesce(st.permissions->>'photo','false')<>'true' then raise exception 'Photo permission required';end if;
 if p_photo is not null and (p_photo not like p_library::text||'/admission/%' or length(p_photo)>200) then raise exception 'Invalid photo path';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_library::text,331));
 if exists(select 1 from public.students where library_id=p_library and phone=p_phone) then raise exception 'Existing student: owner must use re-admission or edit';end if;
 if p_shift<>'Random' and p_seat not in ('FLOATING','WAITING','HOLD') then
  if exists(select 1 from public.students where library_id=p_library and lower(coalesce(status,''))<>'left' and upper(seat_no)=p_seat and coalesce(shift,'Morning')<>'Random' and (shift=p_shift or shift='Full Day' or p_shift='Full Day')) or exists(select 1 from public.staff_admission_requests_v3 where library_id=p_library and status='pending' and seat_no=p_seat and shift<>'Random' and (shift=p_shift or shift='Full Day' or p_shift='Full Day')) then raise exception 'Seat already occupied or requested';end if;
 end if;
 insert into public.staff_admission_requests_v3(library_id,staff_id,staff_name,name,phone,gender,seat_no,shift,monthly_fee,joining_date,photo_path) values(p_library,p_staff,st.name,trim(p_name),p_phone,nullif(p_gender,''),p_seat,p_shift,p_fee,p_joining,p_photo) returning * into r;
 insert into public.staff_activity_v3(library_id,staff_id,actor_name,action,details) values(p_library,p_staff,st.name,'admission_requested',r.id::text);return r;
end;$$;
create or replace function public.v3_decide_admission(p_library uuid,p_id uuid,p_approve boolean,p_note text,p_owner text) returns public.staff_admission_requests_v3 language plpgsql set search_path=public,pg_temp as $$
declare r public.staff_admission_requests_v3%rowtype; new_id uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_library::text,331));
 select * into r from public.staff_admission_requests_v3 where id=p_id and library_id=p_library for update;
 if not found then raise exception 'Request unavailable';end if;if r.status<>'pending' then return r;end if;
 if p_approve then
  lock table public.students in share row exclusive mode;
  if exists(select 1 from public.students where library_id=p_library and phone=r.phone) then raise exception 'Student exists: reject and reconcile';end if;
  if r.shift<>'Random' and r.seat_no not in ('FLOATING','WAITING','HOLD') and exists(select 1 from public.students where library_id=p_library and lower(coalesce(status,''))<>'left' and upper(seat_no)=r.seat_no and coalesce(shift,'Morning')<>'Random' and (shift=r.shift or shift='Full Day' or r.shift='Full Day')) then raise exception 'Seat now occupied: reject and select another';end if;
  insert into public.students(library_id,name,phone,gender,seat_no,shift,monthly_fee,joining_date,billing_cycle_day,due_date,status,balance_due,photo_path) values(p_library,r.name,r.phone,r.gender,r.seat_no,r.shift,r.monthly_fee,r.joining_date::text,extract(day from r.joining_date)::integer,r.joining_date::text,'due',0,r.photo_path) returning id into new_id;
 else if length(trim(coalesce(p_note,'')))=0 then raise exception 'Rejection reason required';end if;end if;
 update public.staff_admission_requests_v3 set status=case when p_approve then 'approved' else 'rejected' end,student_id=new_id,owner_note=left(p_note,500),decided_at=now() where id=r.id returning * into r;
 insert into public.staff_activity_v3(library_id,staff_id,actor_name,action,details) values(p_library,r.staff_id,p_owner,'admission_'||r.status,r.id::text);return r;
end;$$;
revoke execute on function public.v4_create_payment(uuid,uuid,uuid,uuid,text,numeric,numeric,integer,integer,date,boolean,numeric,text),public.v4_owner_payment(uuid,uuid,uuid,text,numeric,numeric,integer,integer,date,boolean,numeric,text),public.v4_submit_admission(uuid,uuid,text,text,text,text,text,numeric,date,text) from public,anon,authenticated;
grant execute on function public.v4_create_payment(uuid,uuid,uuid,uuid,text,numeric,numeric,integer,integer,date,boolean,numeric,text),public.v4_owner_payment(uuid,uuid,uuid,text,numeric,numeric,integer,integer,date,boolean,numeric,text),public.v4_submit_admission(uuid,uuid,text,text,text,text,text,numeric,date,text) to service_role;


-- ===== STAFF-V3-ADMISSION-PAYMENT.sql =====
-- TEST PROJECT ONLY. Requires STAFF-V3-PHOTO-DISCOUNT.sql.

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


-- ===== STAFF-V3-SECURITY-TEST.sql =====
-- TEST PROJECT ONLY. Run after all earlier V3 migrations. Existing test sessions will be revoked.

do $$ begin
 if not exists(select 1 from public.libraries where phone='6000000000' and name='DEMO TEST LIBRARY') then
   raise exception 'Expected synthetic test library; stop';
 end if;
 if to_regclass('public.staff_admission_requests_v3') is null or not exists(select 1 from information_schema.columns where table_schema='public' and table_name='staff_admission_requests_v3' and column_name='initial_cash') then
   raise exception 'Run previous V3 admission-payment migration first';
 end if;
end $$;
alter table public.app_sessions_v3 add column if not exists credential_fingerprint text;
delete from public.app_sessions_v3;
alter table public.app_sessions_v3 alter column credential_fingerprint set not null;
-- Service-only helper; old password is passed in POST body, not URL query parameters.
create or replace function public.v3_migrate_test_password(p_table text,p_id uuid,p_old text,p_new text) returns boolean
language plpgsql set search_path=public,pg_temp as $$
declare changed integer;
begin
 if p_table not in ('libraries','admin_users') or p_new !~ '^scrypt\$[a-f0-9]{32}:[a-f0-9]{128}$' then raise exception 'Invalid migration input'; end if;
 execute format('update public.%I set password=$1 where id=$2 and password=$3',p_table) using p_new,p_id,p_old;
 get diagnostics changed = row_count;
 return changed=1;
end $$;
revoke all on function public.v3_migrate_test_password(text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.v3_migrate_test_password(text,uuid,text,text) to service_role;


COMMIT;

-- TEST DATABASE ONLY. Run after STAFF-V3.sql. No changes to legacy table grants.
begin;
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
commit;

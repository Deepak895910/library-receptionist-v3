-- TEST PROJECT ONLY. Run after all earlier V3 migrations. Existing test sessions will be revoked.
begin;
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
commit;

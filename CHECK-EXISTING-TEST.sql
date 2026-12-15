-- READ ONLY. Use in your separate V3 test project. No passwords are returned.
WITH required_columns(tbl,col) AS (VALUES
 ('students','gender'),('students','pending_paid_until'),
 ('fee_payments','cash_amount'),('fee_payments','online_amount'),('fee_payments','discount_amount'),
 ('staff_payment_requests_v3','discount_amount'),('staff_admission_requests_v3','photo_path'),
 ('staff_admission_requests_v3','initial_cash'),('staff_admission_requests_v3','initial_online'),
 ('staff_admission_requests_v3','initial_payment_id'),('app_sessions_v3','credential_fingerprint')
), required_tables(tbl) AS (VALUES ('libraries'),('admin_users'),('students'),('fee_payments'),('inquiries'),('library_expenses'),('library_feedbacks'),('library_notes'),('library_lockers'),('library_staff_v3'),('app_sessions_v3'),('staff_payment_requests_v3'),('staff_activity_v3'),('cash_handovers_v3'),('staff_change_requests_v3'),('public_inquiry_tokens_v3'),('login_attempts_v3'),('staff_admission_requests_v3'))
SELECT 'Column: '||tbl||'.'||col AS check_name,
 CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=tbl AND column_name=col) THEN 'PASS' ELSE 'MISSING' END AS status FROM required_columns
UNION ALL
SELECT 'Table/RLS: '||tbl,CASE WHEN EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename=tbl AND rowsecurity) THEN 'PASS' ELSE 'MISSING OR RLS OFF' END FROM required_tables
UNION ALL
SELECT 'RPC: '||f,CASE WHEN to_regprocedure(f) IS NOT NULL THEN 'PASS' ELSE 'MISSING' END FROM (VALUES
 ('public.v4_create_payment(uuid,uuid,uuid,uuid,text,numeric,numeric,integer,integer,date,boolean,numeric,text)'),
 ('public.v5_submit_admission(uuid,uuid,text,text,text,text,text,numeric,date,text,numeric,numeric,numeric,text)'),
 ('public.v3_decide_admission(uuid,uuid,boolean,text,text)'),
 ('public.v3_migrate_test_password(text,uuid,text,text)')) AS funcs(f)
ORDER BY check_name;
-- Counts only. Hash format is a preliminary check, not proof of secure implementation.
SELECT 'Owner accounts' AS account_type,count(*) AS total,count(*) FILTER (WHERE password ~ '^scrypt\$[a-f0-9]{32}:[a-f0-9]{128}$') AS hashed FROM public.libraries
UNION ALL SELECT 'Admin accounts',count(*),count(*) FILTER (WHERE password ~ '^scrypt\$[a-f0-9]{32}:[a-f0-9]{128}$') FROM public.admin_users;

# V3 security hardening — local TEST project only
Apply after the latest Admission + Payment update and its SQL. This patch is intentionally pinned to the existing synthetic Supabase test project. Do not push, merge, or run on production.

1. Stop `npm run dev` (Ctrl+C). Keep a backup of your working test code and securely retain the existing demo login passwords before migration. Passwords are no longer retrievable as plain text afterward.
2. Extract this changed-files ZIP over `library-live-update` while on `receptionist-v3`.
3. In the NEW test Supabase SQL Editor run `STAFF-V3-SECURITY-TEST.sql` once. This revokes existing test sessions. The script checks for the demo library and earlier admission-payment schema. Do not run on the live database.
4. From the project root, with the test `.env.local` already configured and dependencies installed, use Node 22:
   `node --env-file=.env.local scripts/hash-test-passwords.mjs --confirm-test`
   This hashes existing test owner/admin passwords without changing what they type at login. It refuses other project URLs and prints only migration counts. If migration fails, stop and inspect the error; rerunning is safe for already hashed passwords.
5. Run `npx tsc --noEmit` and `npm run dev`. Open http://localhost:3000. Use the same test login details.
6. Test: unauthenticated private page redirect; unauthenticated API returns 401; staff cannot approve; owner can approve; direct URL for another library returns only the authorized library (or denies); refresh/app reopen during 24 hours; temporarily disconnect and reconnect; logout then reopen; staff disable; owner password reset revokes old sessions; mobile PWA same installation and origin. Run with dummy data only, real WhatsApp keys unset. Public inquiry/feedback remain intentionally public (not login routes).

Persistent cookie lasts 24 hours from login, not indefinitely; browser clearing site data/private browsing and OS cookie policies can require login earlier. Offline dashboard is not provided; transient verification failure hides content but retains the cookie. The session is checked server-side on protected pages and API calls, and on focus/reconnect plus every minute while the page is visible. Old sessions are invalidated once by migration. The password migration is test-only; a separately reviewed production rollout, migration, recovery/backup, key rotation and security tests are required. Do not use the old application against the migrated test database.

Remaining checks: full TypeScript type-check/build, real Supabase SQL execution, end-to-end role/tenant isolation, rate limits (including public form abuse), browser and mobile PWA testing, authorization audit of all APIs, dependency audit, and production migration planning. This patch does not add MFA or backups. Do not consider it a completed penetration test.

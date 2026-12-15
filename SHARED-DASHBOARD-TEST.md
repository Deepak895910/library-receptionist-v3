# Shared Owner / Receptionist dashboard — staging patch

Apply over `library-receptionist-base.zip` + `library-receptionist-v3-staging-changes.zip` + `library-receptionist-owner-style-update.zip` in the receptionist-v3 branch. This patch replaces the four existing source files and adds two new server routes (the file listing is authoritative). Do not copy .env files, push to main or use production data.

1. Run `STAFF-V3-SHARED-DASHBOARD.sql` in the separate **test** Supabase project after the original STAFF-V3.sql has succeeded. It creates one private admissions table and two service-role-only RPCs; it does not change legacy table grants.
2. Extract ZIP into `library-live-update` and replace files. Keep the test `.env.local`, with WhatsApp variables omitted. Check `git branch --show-current` -> receptionist-v3.
3. `npx tsc --noEmit`, `npm run build`, then `npm run dev`.
4. Owner login -> three-dot menu -> Manage Staff & Approvals -> Manage staff. Enable `students`, `admission`, `collect` for a test staff account. Existing staff accounts need explicit admission permission. Save. Use another browser profile for staff login.
5. Staff now enters `/library?id=...`, the same component as Owner. Staff server endpoint returns only tenant-scoped library metadata and student data for staff allowed to view, collect or admit. Owner-only data proxy remains owner/admin only. Staff fee form submits existing payment RPC, without receipt or student payment change until Owner approval. Staff Payments link opens own request history, not owner ledger.
6. Submit new admission using shared Add Student form. Owner -> Manage Staff & Approvals -> Admission approvals -> approve or reject. Approval creates the student, rejection does not. Refresh staff dashboard. Then submit payment separately; Owner -> Payment approvals -> approve/reject. With WhatsApp config omitted, receipt delivery may report failure; payment approval must still be persisted.

## Tests / limitations
- Syntax parser checked all 21 TypeScript files, no syntax errors. Dependency install, full TypeScript typecheck/build, actual SQL execution and browser tests are not performed here.
- Test separate tenants, disabled staff, no permissions, owner-only data route refusal, owner-only approval refusal, fee duplicate/reject/approve, repeated admission approval, phone duplicates, conflicting full-day/part-day seats, owner regression.
- New admissions have no initial payment attachment; approve admission first, then collect fees. Photo upload and re-admission are owner-only; staff profile edit, direct WhatsApp, seat edits, inquiry/feedback, notes and lockers are not enabled by this patch. Existing other change requests are manual review only, not automatic record changes.
- Pending requests prevent a second conflicting staff admission request; approval checks actual occupancy again and rejects conflicting seats. The existing owner direct admission/edit/swap paths do not honor pending requests or a common database seat invariant yet. A pending request is not a guaranteed seat reservation, and concurrent owner direct writes still need a coordinated database invariant. Do not claim double allocation is impossible; test and add that invariant before production.
- Staff photos are not returned by this patch. No changes to CRM, production DB, or Vercel. No real student data or messaging keys during tests.

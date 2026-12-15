# Receptionist collection dashboard — local test patch

Apply after all V3 migrations and the security update. This patch changes the shared library page, adds a read-only staff API and collection UI, and adds a pure calculation helper. No new SQL, credentials or environment variables. Keep the existing test-only server guard, password hashing and private layouts. Owner home UI stays unchanged. Do not deploy to production yet.

- Today uses Asia/Kolkata and the recorded payment date, not approval timestamp. Approved admission receipts are counted only through the payment ledger request. Pending/rejected admissions are separate. Confirmed handover and cash balance are cumulative; pending handover is not counted as received. Rejected money requires manual reconciliation.
- API identity is derived from the validated session; no client-supplied library or staff ID. Staff can view only their own totals. No financial mutation or new permission is provided. Existing database migrations must have succeeded.
- The summary refreshes every 30 seconds while open, and on focus. Student-list pending labels use the existing own-payment status and refresh with the existing dashboard Refresh control. No full-dashboard polling, notification, or automatic logout was added.
- Full build and live browser/API tests remain required. Large histories may need server-side aggregate RPCs for performance and transactional consistency; totals may momentarily differ during concurrent approvals. This is not a physical cash reconciliation system.

## Test checklist
1. Run `npx tsc --noEmit`, then `npm run dev`.
2. Login as a receptionist and confirm only their own approved/pending totals. Approve a test admission + payment as owner; refresh and verify it counts only once.
3. Confirm partial payment and mixed payment totals. Reject a test payment and verify it is not counted as approved; reconcile dummy money separately.
4. Test pending and approved handover. Verify cumulative cash balance, then log in as a different test staff member: totals must be separate.
5. Verify unauthenticated collection endpoint returns 401 and owner/admin access returns 403. Verify owner home unchanged and old security tests still pass.
6. Verify student-card pending badge on mobile and desktop; manually refresh the student list after approval.

Remaining: actual re-admission/edit/seat/shift approval transactions, inquiry/locker permissions, approval push notifications, attendance, full daily closing and pending-request correction. Do not interpret this patch as implementing those features.

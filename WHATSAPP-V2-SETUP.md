# Library App → WhatsApp CRM V2

This patch targets the uploaded `library-saas-main (1).zip`, not the separate secure-v2 library project. It preserves the existing student, fee, seat, payment and other app code. No SQL or package installation changes are required for this integration. Existing Supabase browser credentials and database schema are unchanged.

## Deploy checklist

1. Back up the current Library repository. Copy the new/changed files, preserving `.git` and private `.env.local`. Do not replace the CRM repo with this Library repo. The included `.env.whatsapp.example` contains placeholders only.
2. Rotate the previously exposed CRM admin password, CRM API secret, and Supabase server secret. Set the newly rotated `WA_SECRET` in both Render CRM and the Library Vercel project. Keep `ALLOW_LEGACY_QUERY_SECRET=false` in Render. Confirm Render `/` shows connected and `/test` sends successfully first. Keep the same working CRM session ID.
3. In Vercel → Library project → Settings → Environment Variables, add the values in `.env.whatsapp.example`. Preserve the existing public Supabase URL and anon key. None of the WA variables should start with `NEXT_PUBLIC_`. `WA_LIBRARY_ID` is the actual library ID from the Library URL `?id=...`; the existing cron's default ID is defined in `src/app/api/cron/reminders/route.ts`. Set `WA_CRON_LIBRARY_ID` to the same library if different. Generate each of `WA_LIBRARY_PASSWORD`, `WA_SESSION_SIGNING_KEY`, and `CRON_SECRET` independently with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Do not share these values or commit them. If several libraries use the project, configure each authorized library's own random messaging password in the optional `WA_LIBRARY_ACCESS_JSON` (JSON object of library IDs to passwords); never share one password across libraries.
4. Build locally with `npm ci`, `npm run build`. Deploy the changed files to the Library project's existing branch on Vercel and redeploy after environment configuration. No Render code update is required for this patch.
5. Open the Library dashboard as usual. The first WhatsApp send prompts for `WA_LIBRARY_PASSWORD` (not the CRM admin password or API secret). An HttpOnly, signed cookie lasts 8 hours. It is bound to the configured library ID; the server checks the number is stored in that library's students or inquiries. Send only to opted-in recipients. A successful result means CRM submission, not delivery. Test text and PDF receipts on a consenting test contact, then restart CRM and verify delivery separately. The proxy limits PDF base64 to 3.8 million characters to keep requests small. No automatic retry on ambiguous failures.
6. Configure the scheduler to send `Authorization: Bearer <CRON_SECRET>` to `/api/cron/reminders?live=true` (and `library_id` if needed). Use one scheduler at a time; do not expose the secret in URL. Without `live=true` it is a read-only dry run with no outgoing messages, including admin report. Review response before enabling live mode. The endpoint now marks a reminder as sent only after CRM confirms submission. A database lock-write failure is reported; check manually before rerunning. Existing daily lock and scheduling rules remain; this is not an exactly-once durable job queue.

## Important behavior change

The old public inquiry form could send arbitrary WhatsApp messages without trustworthy server authentication. This patch removes automatic public-form WhatsApp confirmation/admin/seat-choice alerts, while leaving inquiry insertion and seat selection intact. Staff can contact opted-in inquiry leads from the dashboard, or the existing manual WhatsApp link. Restoring automatic public notifications safely requires verified recipient consent, anti-abuse controls, and durable deduplication. No fake success text is displayed on the public form.

The original app's client-side login uses forgeable localStorage values and reads passwords through the browser. It is NOT a trustworthy server-side identity. This patch adds independent messaging access rather than trusting those values. It does not repair the original app's broader login, tenant isolation or RLS weaknesses. The original Supabase contact records are only as trustworthy as those database policies; migrate to server-side Supabase Auth/RLS before relying on multi-tenant security. The cron retains the original DB access approach; if policies restrict anonymous reads/writes, it will need an appropriately scoped server-side identity. Do not weaken RLS to make it work.

## Changed/new files
- `src/app/library/page.tsx` — uses same-origin proxy, receipt/bulk submission reporting, clears messaging cookie on logout.
- `src/app/inquiry/page.tsx` — public form keeps data/seat features; no unauthenticated sends.
- `src/app/api/cron/reminders/route.ts` — bearer-protected schedule, server CRM auth, correct failure reporting.
- `src/app/api/whatsapp/session/route.ts` — separate messaging access.
- `src/app/api/whatsapp/send/route.ts` — authenticated recipient-bound proxy.
- `src/lib/whatsapp-server.ts` and `src/lib/whatsapp-client.ts` — secure forwarding and browser helper.
- `.gitignore`, `.env.whatsapp.example`, this guide.

## Testing limits
Syntax transpilation and isolated helper tests are not a Next.js production build, Supabase integration test or actual WhatsApp delivery test. Validate against the deployed app before enabling auto-reminders.

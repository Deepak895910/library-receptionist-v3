V3 PRIVATE MEMORY CACHE PATCH
Base: Library-V3-Complete-Update.zip

Stop the local Next.js server (Ctrl+C). Back up the existing folder.
Extract this patch directly into C:\Users\MYPC\Desktop\library-live-update and replace matching src files.
Do NOT replace package.json, package-lock.json, .env.local or .git. This patch does not include them.
No SQL migration or npm install is required for this patch.
PowerShell:
  npx next typegen
  npx tsc --noEmit
  npm run build
  npm run start

What changed: 30-second bounded tab-memory snapshots for receptionist student dashboard and staff workspace (owner/receptionist). Fresh API read on navigation, cache hydration only after current session and permission verification, cache clears on supported mutations/notifications/logout, payment/admission actions gated during cached view. Owner library data reads run in parallel. No persistent private storage.
Validation: TypeScript transpilation syntax check and isolated cache unit tests passed. Full dependency-aware typecheck, build, browser and live timing tests not run here.
Use test database and keep WhatsApp OFF during testing. Do not deploy before security audit and functional tests.

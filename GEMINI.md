# Hostelrr — Project Engineering Instructions

Before making changes, read **[HOSTELRR_CODEBASE_GUIDE.md](HOSTELRR_CODEBASE_GUIDE.md)**. It is the current repository-grounded architecture and navigation guide. Treat source code and ordered SQL migrations as authoritative; documents in `docs/archive/` are historical and may be obsolete.

## Architecture

- Frontend: React 19 + TypeScript + Vite 6, React Router 7, Tailwind CSS 4.
- Shared app state: `src/context/AppContext.tsx`.
- Supabase access: primarily `src/lib/supabaseAPI.ts`, with a few intentional direct calls documented in the codebase guide.
- Backend: Supabase PostgreSQL, RLS, RPCs, triggers, migrations and Deno Edge Functions.
- Payments: resident rent cycles/payments are separate from Hostelrr owner subscription payments.
- Photos: Cloudflare R2 via the `resident-photo` Edge Function; do not reintroduce legacy public Storage upload paths without security review.
- Mobile: Capacitor 8; Android secure auth storage and FCM behavior are platform-specific.

## Required practices

1. Inspect existing implementation, tests and migrations before changing a feature. Search for existing helpers/RPCs to avoid duplicate logic.
2. Keep tenant isolation enforced in PostgreSQL/RLS/RPCs. UI filtering is not a security boundary.
3. Never expose service-role keys, Cashfree secrets, R2 secrets, Firebase service-account credentials, Turnstile secrets or webhook secrets to frontend code.
4. For schema changes, add a forward-only migration. Never casually rename/reorder an applied migration or edit an old migration to change deployed history.
5. For payments, verify provider state server-side and preserve idempotency, amount/currency validation and webhook signature checks.
6. For resident lifecycle, retain financial history and use existing archive/retention flows rather than destructive deletes.
7. For R2 photos, preserve one-time upload intents, validation, authorization, staged promotion and queued cleanup.
8. Preserve India Standard Time behavior for rent-cycle and due-date calculations.
9. Run `npm run lint`, `npm test` and `npm run build` after relevant changes. These do not replace authenticated E2E, SQL invariants or device verification.
10. Do not modify generated bundles under `dist/` or synced native `assets/public/`; modify React source then rebuild/sync.

## Data access

Most database access is wrapped in `supabaseAPI.ts`; direct exceptions currently include `ErrorReportButton.tsx`, a small set of bed reads in `AppContext.tsx`, public demo-request insertion in `LandingPage.tsx`, and hostel-scoped notes in `Notes.tsx`. Keep ownership checks and server authorization correct regardless of call location.

## Local-only default

Do not commit, push, deploy, apply Supabase migrations, change Edge Function secrets or alter production provider configuration unless the user explicitly asks. Preserve all pre-existing Git changes and report any test failures honestly.

## Cashfree changes

For any real Cashfree integration change, follow the detailed mandatory workflow in root `AGENTS.md` and read the relevant Cashfree skill(s) before editing. Do not bypass the required integration validation/feedback steps.

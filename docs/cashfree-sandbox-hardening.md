# Cashfree sandbox configuration

Use a separate, non-production Supabase project and matching frontend build for all sandbox payment testing. The known production project (`lfgouwvdwxlkirqqlwmt`) is explicitly rejected when `CASHFREE_ENV=sandbox`.

## Supabase Edge Function secrets

Configure these names in the sandbox project only; do not copy production credentials into it:

- `CASHFREE_APP_ID`
- `CASHFREE_SECRET_KEY`
- `CASHFREE_ENV=sandbox`
- `HOSTELRR_APP_ENV=sandbox`
- `HOSTELRR_SUPABASE_PROJECT_REF=<sandbox project reference>`
- `HOSTELRR_APP_URL=<sandbox frontend origin>`

Supabase supplies `SUPABASE_URL`. The backend checks that its project reference matches `HOSTELRR_SUPABASE_PROJECT_REF` and selects Cashfree's sandbox endpoint only from the explicit environment values. Cashfree credentials never reach the frontend.

Set the sandbox frontend build variable to `VITE_CASHFREE_ENV=sandbox`. The checkout refuses to open unless that mode exactly matches the backend value returned by `create-subscription-payment`. A production build later requires a separately reviewed production environment configuration; changing credentials alone does not switch endpoint or SDK mode.

## Webhook idempotency migration

`supabase/migrations/20261203100000_cashfree_webhook_idempotency.sql` adds a replay ledger with a SHA-256 event key, payment/order identity, processing state, retry count and short processing lease. It stores no raw request body or customer data. RLS is enabled; direct access is revoked from `PUBLIC`, `anon` and `authenticated`, and the table and RPCs are restricted to `service_role`.

This migration has not been applied. Apply it only to the isolated sandbox database before deploying the matching sandbox Edge Functions. Rollback can drop the added functions/table without deleting subscription or payment-order records, but it removes recorded replay history and may cause provider lookups to repeat. Do not apply it to production as part of this phase.

## Deno dependency pinning

Payment-related function imports and the import map pin `@supabase/supabase-js` to `2.105.3`, matching the installed workspace package version. `aws4fetch` was already pinned to `1.0.20`. A Deno lockfile was not generated because Deno is not installed in this workspace; no runtime/dependency was installed or upgraded.

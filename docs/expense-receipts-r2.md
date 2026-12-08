# Expense receipt storage

Expense attachments use the authenticated `expense-receipt` Supabase Edge Function and the existing Cloudflare R2 bucket configured for resident photos. Final R2 keys use `expense-receipts/{hostelId}/{expenseId}/{uuid}.{extension}`. Upload staging keys live under `staging/expense-receipts/` and expire through the cleanup queue after 24 hours.

The function verifies the bearer token, loads the expense from the database, and verifies that the authenticated user owns its hostel before every operation. It accepts JPEG, PNG, WebP, HEIC and PDF files up to 5 MiB, then checks file signatures server-side. R2 remains private; downloads use short-lived signed URLs.

`hostel_expenses.receipt_path` stores only the R2 key. Existing Supabase Storage attachments stay in the private `hostel-expense-receipts` bucket until first access. The function downloads a legacy object server-side, checks size, MIME type and signature, uploads it to R2, verifies R2 metadata, and commits the new key before the cleanup trigger queues the legacy object for removal. Failed copies leave the original untouched.

Replacement and expense deletion enqueue the previous key in `expense_receipt_cleanup_queue` in the same database transaction as the path change or row deletion. Queue claims are leased and retry failed removals. The existing Vault cleanup token authorizes a five-minute `expense-receipt` cleanup schedule, so retries continue even when owners are idle.

## Local validation

- `npm test -- --test-name-pattern=expense-receipt` runs receipt signature, size and key-scope tests.
- `npm run lint` checks frontend TypeScript.
- `npm run build` creates the production frontend bundle.
- Supabase Edge Function type-check requires Deno; use `deno check supabase/functions/expense-receipt/index.ts` and `deno check supabase/functions/resident-photo/index.ts` where Deno is installed.

## Production rollout sequence

1. Apply local migration `20261208100019_expense_receipt_cleanup_queue.sql` to create cleanup and owner-checked RPCs and schedule the cleanup action with existing Vault token.
2. Deploy the new `expense-receipt` function with existing `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, optional `R2_BUCKET_NAME` / `R2_ENDPOINT`, and Supabase function secrets already used by `resident-photo`.
3. Deploy the frontend that invokes `expense-receipt`.
4. Verify scheduled cleanup, owner upload, view, replacement, removal, expense deletion and first-access migration of a legacy attachment.
5. After all legacy receipt paths and bucket objects are gone, remove the old bucket and its policies in a separate reviewed migration.

No production function, migration, secret or data was changed as part of this local implementation.

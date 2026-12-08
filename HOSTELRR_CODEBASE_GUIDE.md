# Hostelrr — Current Codebase Guide

> **Purpose:** The primary, repository-grounded engineering guide for future Codex, OpenCode, Claude Code, and human development sessions.
>
> **Last inspected:** 8 December 2026
> **Repository:** Local Windows workspace, `Hostelrr - final`
> **Status:** Documentation-only changes in this pass. No application source, database migration, environment value, or deployment was changed.
>
> **Authority rule:** Treat the current source code and ordered SQL migrations as authoritative. This guide is a navigation and architecture map, not a substitute for reading the implementation before changing a sensitive flow. The files in `docs/archive/` are historical context and may describe superseded states.

## 1. Product and system overview

Hostelrr is a multi-tenant, owner-facing hostel/PG management SaaS. Hostel owners use the web dashboard to configure a property, floors, rooms and beds; manage residents and joining requests; track prepaid rent cycles and payments; send WhatsApp reminders; and manage their Hostelrr subscription. Residents do not need Hostelrr accounts.

The current repository is substantially beyond the original MVP PRD. It includes:
- Public marketing site and public resident join-request form.
- Owner dashboard and hostel operations.
- Separate platform-admin portal and server-side admin API.
- Supabase Auth, PostgreSQL, RLS, RPCs, triggers, scheduled billing jobs and Edge Functions.
- Cloudflare R2 resident/join-photo workflow with staged uploads, signed URLs and cleanup queue.
- Cashfree hosted checkout for Hostelrr subscription payments, webhook verification, pricing/agreements and lifetime-payment handling.
- Optional UPI payment links in owner rent reminders.
- Capacitor 8 Android/iOS project scaffolds; Android secure auth storage and FCM push support.
- Vercel static hosting with hostname-based marketing/app routing.

## 2. Technology stack

| Area | Current implementation |
|---|---|
| Frontend | React 19, TypeScript 5.8, Vite 6 |
| Routing | React Router 7 |
| Styling | Tailwind CSS 4 via `@tailwindcss/vite`; custom CSS in `src/index.css` |
| UI / animation | Lucide React, Motion, Sonner, Recharts, Lenis, Number Flow |
| Backend | Supabase PostgreSQL, Auth, Data API, RLS, SQL functions/triggers |
| Server functions | Supabase Edge Functions (Deno); shared Deno import map |
| Payments | Cashfree PG API v6 contract; API version `2026-01-01` |
| Resident photos | Cloudflare R2 through `resident-photo` Edge Function |
| Public anti-abuse | Cloudflare Turnstile on join-photo upload path |
| Mobile | Capacitor 8; Android and iOS native project directories |
| Android auth | Custom Capacitor plugin + Android Keystore AES-GCM |
| Push | Firebase Cloud Messaging HTTP v1 from Edge Functions |
| Hosting | Vercel SPA rewrite; `hostelrr.in` and `app.hostelrr.in` |
| Tests | Node test runner via `tsx`; SQL invariant/security scripts; Deno helper tests |

### Main npm commands

```powershell
npm install
npm run dev              # Vite on port 3000, host 0.0.0.0
npm run lint             # tsc --noEmit (type check, not ESLint)
npm test                 # tsx --test tests/*.test.ts
npm run build            # Vite production build
npm run preview
npm run cap:sync         # build + Capacitor sync
npm run cap:open:android
npm run supabase:version
npm run supabase:migrations:local
npm run supabase:migrations:linked
npm run supabase:functions:serve
```

The `clean` script uses `rm -rf` and is Unix-shell-oriented; on Windows PowerShell prefer a carefully scoped `Remove-Item dist -Recurse -Force` only when cleanup is actually needed.

## 3. Repository map

```text
.
├── src/
│   ├── App.tsx, main.tsx, index.css
│   ├── context/AppContext.tsx
│   ├── components/             # owner UI, dialogs, native lifecycle/push
│   ├── layouts/                # owner and admin shells
│   ├── pages/                  # product screens and admin screens
│   ├── routes/                 # hostname routing and route guards
│   ├── lib/                    # Supabase API, business helpers, integrations
│   ├── core/env.ts             # Vite feature flags
│   └── data/mock.ts            # demo fixtures and UI model types
├── supabase/
│   ├── migrations/             # ordered SQL history (110 files at inspection)
│   ├── functions/              # Deno Edge Functions and shared code
│   ├── tests/                  # SQL transactional/invariant checks
│   ├── seed/seed.sql
│   └── config.toml
├── tests/                      # Node/tsx unit and contract tests
├── android/                    # Capacitor Android project
├── ios/                        # Capacitor iOS project scaffold
├── public/                     # static assets
├── docs/                       # maintained operational notes
│   └── archive/                # superseded historical docs (not current guidance)
├── graphify-out/               # generated Graphify output; currently stale
├── .opencode/plugins/          # local OpenCode Graphify reminder plugin
├── AGENTS.md                   # Cashfree-specific agent workflow
├── GEMINI.md                   # project-wide coding instructions
├── HOSTELRR_CODEBASE_GUIDE.md  # this document
├── package.json
├── capacitor.config.ts
├── vite.config.ts
└── vercel.json
```

Do not treat `node_modules/`, `dist/`, generated Capacitor `assets/public/`, Gradle build output, or Graphify output as source code. The native `android/` and `ios/` directories contain generated/synced web assets; edit the React source under `src/`, then rebuild and sync rather than hand-editing generated bundles.

## 4. Application boot, state and routing

### Boot sequence

1. `src/main.tsx` mounts React StrictMode, BrowserRouter, global CSS and `App`.
2. `src/App.tsx` wraps the app in MotionConfig and `AppProvider`, and mounts offline handling and `AppRoutes`.
3. `AppContext.tsx` initializes Supabase auth/session listeners, resolves the signed-in user, loads the owner's hostel data and subscription summary, and exposes shared actions/state through `useApp()`.
4. Route guards wait for auth and initial data state before rendering protected screens.

### Core state owner

`src/context/AppContext.tsx` is the application state orchestration layer. It owns or exposes:
- Session/auth loading and user-scoped initialization.
- Hostel profile, onboarding completion and subscription overview.
- Floors/rooms/beds, residents, past residents, activities and join requests.
- Dashboard statistics, sharing-to-rent map, security deposit and demo mode.
- Rent payment, resident lifecycle, joining request review, bed/room operations and onboarding actions.
- Data loading/error state, refresh and support modal state.

The context is large (about 1,100 lines). Before modifying state behavior, trace the action from the page/component into the context, then into the relevant API wrapper/RPC and back through state refresh. Be careful about stale closures and duplicate refreshes.

### Hostname behavior

Defined in `src/routes/AppRoutes.tsx` and `src/lib/appUrls.ts`:
- `hostelrr.in` and `www.hostelrr.in`: marketing routes such as `/`, `/pricing`, `/about`, `/contact`.
- `app.hostelrr.in`: owner app, authentication, join form and admin portal.
- App paths opened on the marketing host are redirected to the app host.
- Capacitor uses native route handling; public join links are opened externally on the owner app URL.

Constants:
- Public website: `https://hostelrr.in`
- Owner app: `https://app.hostelrr.in`
- Public join prefix: `https://app.hostelrr.in/join`

### Route map

| Path | Screen / guard |
|---|---|
| `/` | Root redirect according to auth/admin state |
| `/login`, `/signin` | Owner sign-in |
| `/signup` | Owner registration |
| `/join/:slug` | Public joining request |
| `/onboarding` | Authenticated owner onboarding |
| `/dashboard` | Owner dashboard |
| `/rooms` | Building / floor / room / bed management |
| `/residents` | Resident and stay management |
| `/payments` | Rent projections, payments, transactions, reminders |
| `/monthly-overview` | Historical/period analytics |
| `/notes` | Owner notes |
| `/settings` | Property, reminders, policies, UPI and app settings |
| `/subscription` | Owner subscription and payment history |
| `/admin/login` | Admin sign-in |
| `/admin/*` | Separate admin shell, protected by AdminGuard |

Route definitions live in `routes.ts` and `ProtectedAppRoutes.tsx`. Owner auth is guarded by `AuthGuard`; admin access is separately checked by `AdminGuard` and `getPlatformAdminStatus()`. The admin role is based on trusted Supabase `app_metadata.platform_role`, not client-editable user metadata.
## 5. Frontend feature map

| File / folder | Responsibility and safe starting point |
|---|---|
| `pages/LandingPage.tsx` | Public marketing and demo request form |
| `pages/SignIn.tsx`, `SignUp.tsx` | Owner authentication and recovery |
| `pages/Onboarding.tsx` | Initial property profile, floors/rooms, sharing/rent setup |
| `components/BedLayoutBuilder.tsx` | Visual room/bed layout templates |
| `pages/BuildingView.tsx` | Building/floor/room/bed operations |
| `pages/Residents.tsx` | Resident list, lifecycle, profile, bed assignment |
| `components/AddResidentModal.tsx` | Resident creation/editing flow |
| `components/PropertyResidentsList.tsx` | Spreadsheet-like bulk resident onboarding |
| `pages/Payments.tsx` | Rent projections, payment queue, transaction history and reminders |
| `components/MarkRentPaidModal.tsx` | Rent payment capture |
| `components/MarkDepositPaidModal.tsx` | Security deposit capture |
| `pages/Dashboard.tsx` | Occupancy, rent KPIs, pending residents, notifications, join requests |
| `pages/MonthlyOverview.tsx` | Snapshot-based daily/monthly metrics |
| `pages/JoinForm.tsx` | Public applicant form, photo/Turnstile flow, terms display |
| `pages/Subscription.tsx` | Owner plan quote, Cashfree checkout, payment history |
| `pages/Settings.tsx` | Owner profile, property settings, reminder template, UPI links, policies |
| `pages/Notes.tsx` | Hostel-scoped owner notes |
| `pages/AdminConsole.tsx` | Admin overview, users, hostels, payments, system, audit, settings |
| `pages/AdminSubscriptionDetail.tsx` | Hostel-specific subscription agreement and trial controls |
| `layouts/AppLayout.tsx` | Owner navigation, notifications and global search |
| `layouts/AdminLayout.tsx` | Admin navigation and admin shell |

Reusable components include `ErrorBoundary`, `OfflineError`, `PageLoader`, skeletons, empty states, resident avatars/status cards, QR poster/modal, private photo display, subscription access/expiry UI, and native push settings/events.

### API and business-logic modules

- `src/lib/supabaseAPI.ts`: primary Supabase data-access module. It is large and currently mixes reads, writes, RPC wrappers, photo API calls, mapping and feature helpers. Search its exports before creating duplicates.
- `src/lib/utils.ts`: date/IST, rent/payment state, phone, room/bed ordering and formatting helpers.
- `src/lib/bedCapacity.ts`: bed-count entitlement/grace rules.
- `src/lib/subscriptionPricing.ts`: client-side display/normalization helpers for pricing.
- `src/lib/adminAPI.ts`: calls the privileged `admin-api` Edge Function; do not replace with browser service-role calls.
- `src/lib/cashfreeCheckout.ts`: loads Cashfree checkout SDK and validates environment/mode.
- `src/lib/androidAuthStorage.ts`: Android-specific encrypted auth storage bridge and legacy migration behavior.
- `src/lib/authSession.ts`, `logout.ts`: session failure classification and safe teardown.
- `src/lib/nativePush.ts`: Capacitor push registration helpers.
- `src/lib/reminderTemplate.ts`, `subscriptionReminder.ts`: reminder copy/placeholder and subscription reminder mapping.
- `src/lib/upiPaymentLinks.ts`, `upiPaymentLinkRules.ts`: UPI link construction and eligibility/rules.
- `src/lib/joinTerms.ts`: common join terms and custom policy display helpers.
- `src/lib/appUrls.ts`, `openExternalUrl.ts`: host and native external-link routing.
- `src/core/env.ts`: Vite feature flags; defaults are production-safe for demo mode and maintenance mode.

### Direct Supabase calls

Most backend operations are in `supabaseAPI.ts`, but the codebase is not strictly API-wrapper-only. Direct table access also exists in:
- `src/components/ErrorReportButton.tsx` → `hostel_error_reports`.
- `src/context/AppContext.tsx` → bed reads for room/bed updates.
- `src/pages/LandingPage.tsx` → public `demo_requests) insert.
- `src/pages/Notes.tsx` → owner-scoped `owner_notes) CRUD.

Preserve this observed architecture when documenting or refactoring. Do not assume all Supabase calls are centralized.

## 6. Database architecture and data model

The database source of truth is the ordered SQL history under `supabase/migrations/`. There were 110 migration files at inspection. The repository also contains `supabase/seed/seed.sql` for local seed data. No live database schema or migration ledger was queried during this documentation pass; a file existing locally does not prove it has been applied remotely.

### Main operational entities

- `users`: app profile associated with Supabase Auth.
- `hostels`: tenant/property root and owner relationship; property settings include reminder/UPI and join-policy fields.
- `floors`, `rooms`, `beds`: physical inventory and occupancy.
- `residents`: current and historical residents, lifecycle and rent details.
- `payment_cycles`: resident rent obligations for date ranges.
- `payments`: recorded rent payments against cycles.
- `join_requests`: public resident application and review lifecycle.
- `onboarding`: initial property setup payload and sharing configurations.
- `activity_logs`: owner-scoped operational activity feed.
- `owner_notes`: property-specific notes.

### Other domain tables

- Snapshots and analytics: `monthly_overview_snapshots`, `daily_overview_snapshots`.
- Support and marketing: `hostel_error_reports`, `demo_requests`.
- Subscription/pricing: `hostel_subscriptions`, `subscription_plans`, `subscription_plan_prices`, `subscription_discounts`, `hostel_subscription_price_overrides`, `subscription_platform_settings`, `subscription_payment_submissions`, `subscription_admin_audit`, `subscription_reminder_deliveries`, `subscription_lifetime_payments`.
- Subscription Cashfree: `subscription_cashfree_orders`, `subscription_cashfree_webhook_events`.
- Subscription agreements: `hostel_subscription_agreements`, `hostel_subscription_agreement_revisions`.
- Payment safety/idempotency: `payment_recording_requests`.
- Photo/R2 lifecycle: `resident_photo_uploads`, `join_photo_upload_intents`, `join_photo_rate_limits`, `join_photo_turnstile_claims`, `r2_photo_delete_queue`.
- Push: `push_devices`, `push_deliveries`.

A legacy `complaints` table/type appears in early migrations and a removal migration; do not assume it is an active feature just because the original schema history mentions it.

### Important relationship model

```text
auth.users
  └── public.users (profile)
       └── public.hostels (tenant root)
            ├── floors ── rooms ── beds
            ├── residents
            │    ├── payment_cycles
            │    │    └── payments
            │    └── resident photo reference (R2 key)
            ├── join_requests (public intake; can promote resident)
            ├── activity_logs
            ├── owner_notes
            ├── monthly/daily overview snapshots
            └── hostel_subscriptions
                 ├── Cashfree orders / webhook events
                 ├── subscription agreement + immutable revisions
                 └── lifetime subscription payment records
```

This is a conceptual map. Always inspect the actual FK definitions and RPC bodies in the migrations before altering constraints, deletes, or ownership relationships.

### Migration history cautions

- Migration sequence includes early numeric files, gaps, and timestamped files.
- Two historical files share numeric prefix `031`: `031_add_vacating_date.sql` and `031_fix_onboarding_permissions.sql`. Do not rename/reorder already-applied migrations or reset migration history casually.
- The repo includes migrations through `20261207120000_hostel_join_policies.sql`; that latest join-policy migration was an uncommitted user change at inspection.
- Before applying anything: compare local migration list with the target project's migration history, inspect SQL, confirm project ref, and get explicit authorization. Never infer production-applied state from local files.
- Migration SQL includes DDL, RLS/policies, grants, SECURITY DEFINER functions, triggers and data backfills. Read the full migration and its predecessor dependencies, not just the filename.
## 7. Core business workflows

### 7.1 Property setup and inventory

1. Owner signs up/signs in.
2. `AuthGuard` directs an owner without a completed hostel profile to onboarding.
3. Onboarding captures property/owner details, floors, rooms, bed counts/layout and sharing-to-rent configuration.
4. Data is written through `supabaseAPI.ts` and database operations/migrations.
5. Bed inventory is subject to bed-capacity entitlement/grace checks.

Room and bed operations are spread across `BuildingView.tsx`, `BedLayoutBuilder.tsx`, `AppContext.tsx` and API helpers. Check both UI state and SQL triggers/constraints when changing capacity or occupancy.

### 7.2 Resident lifecycle

Observed lifecycle includes:
- `reserved`: future move-in; should not be treated as active for rent/occupancy until confirmed.
- `active`: currently occupying a bed.
- `left`: vacated.
- `archived`: retained historical record / soft-deleted lifecycle state.

Relevant paths: `AddResidentModal.tsx`, `Residents.tsx`, `AppContext.tsx`, `supabaseAPI.ts`, and migrations 041–046 plus later fixes. Bed occupancy and resident status are protected by database functions/triggers. Do not implement bed swaps as unrelated frontend writes; use existing RPCs/transactional operations.

### 7.3 Rent cycles and payments

- Rent is represented by per-resident `payment_cycles`; payments are recorded separately.
- Product behavior includes prepaid rent, resident joining-based recurrence and India Standard Time date handling.
- IST calculations use `Asia/Kolkata`; relevant helpers live in `utils.ts` and SQL migrations 048–050.
- Daily PostgreSQL jobs are documented in `supabase/functions/CRON_SETUP.md`:
  - `public.generate_all_payment_cycles()`: 00:00 IST (UTC cron `30 18 * * *`).
  - `public.tag_late_cycles()`: 00:02 IST (UTC cron `32 18 * * *`).
- Rent payment recording uses the transactional `record_resident_payment` RPC and `payment_recording_requests` idempotency support. Client UI allocation and payment modals live in `Payments.tsx` and `MarkRentPaidModal.tsx`.
- Discounts/adjustments and pending resident rent changes have later migrations; inspect those before changing cycle totals.
- Security deposits are separate from rent-cycle payments and use dedicated UI/data fields.
- Historical reporting uses snapshot tables as well as live payment data; understand which screen metric is a snapshot and which is calculated.

Do not casually change currency units: resident rent/payment values are generally represented in rupees in the app/database, while Cashfree gateway amounts require paise conversion at the provider boundary.

### 7.4 Public joining requests

1. QR/public URL routes to `/join/:slug`.
2. `fetchPublicHostelForJoin()` calls `get_public_hostel_for_join` to resolve hostel name/contact and configured join policies.
3. `JoinForm.tsx` validates applicant fields and optionally collects a photo.
4. Public photo upload obtains a one-time intent through `resident-photo`, verifies Turnstile/rate-limit rules, uploads to a signed R2 URL, then submits the request using the intent/token.
5. Owner reviews requests in the dashboard/Residents flow and approves/rejects through database operations.

**Important current gap in the uncommitted join-terms feature:** the UI requires a checkbox and displays common plus hostel-specific terms, but the current `submitJoinRequestWithPhoto()` call does not include the checkbox acceptance, terms version or immutable terms snapshot; the current migration adds only `hostels.join_terms_policies` and extends the public lookup RPC. Therefore the database cannot yet prove which exact terms were accepted. Do not describe acceptance persistence as implemented until the RPC/table payload and owner review view store and expose timestamp, version and snapshot. This was present in the pre-existing user changes; it was not modified in this documentation pass.

### 7.5 Resident photo / Cloudflare R2

`supabase/functions/resident-photo/index.ts` is the trusted photo API. It handles owner and public-join actions, validates identity/ownership and upload intents, signs R2 operations, promotes staged objects, validates bounded image bytes/types and processes deferred deletes. Shared helpers/tests are alongside it:
- `photo-validation.ts` / `photo-validation.test.ts`
- `staged-upload.ts` / `staged-upload.test.ts`

Database migrations maintain upload intents and a delete queue. Existing legacy Supabase Storage photos were not bulk-migrated; existing demo/legacy references may not all be valid R2 keys. Do not reintroduce old public Storage upload paths without reviewing current security design.

### 7.6 Owner subscription and Cashfree

- Owner subscription is a platform subscription, separate from resident rent collected by the hostel.
- UI: `Subscription.tsx`; client checkout helper: `cashfreeCheckout.ts`; API wrappers: `supabaseAPI.ts`.
- Server: `create-subscription-payment`, `verify-subscription-payment`, `cashfree-subscription-webhook`, `admin-api`, and shared `_shared/cashfree.ts`, `cashfreeWebhook.ts`, `subscriptionPayments.ts`, `subscriptionPricing.ts`.
- Uses Cashfree hosted checkout / one-time order reservation for each renewal (not a Cashfree recurring-subscriptions product integration).
- Current PG API version in shared code: `2026-01-01`.
- Backend creates/prices reserved orders; payment confirmation must re-check provider order and successful payment attempt, amount and currency. Webhook signature verification and event idempotency are implemented in shared code and migrations.
- Subscription price agreements and immutable revisions are stored separately; lifetime subscription payment logic is represented by dedicated migrations/table.
- Admin-only subscription configuration/review is guarded by trusted `app_metadata.platform_role` and database authorization. Use `admin-api` for elevated platform operations; never expose service-role credentials in the browser.
- Cashfree-specific development rules are in root `AGENTS.md`. Read the relevant installed Cashfree skill before making actual gateway changes.

### 7.7 UPI rent reminders

- Owner settings control whether UPI payment links are appended to rent reminders and configure one or more UPI accounts.
- UI settings are in `Settings.tsx`; text/template handling is in `reminderTemplate.ts`; rules and link generation are in `upiPaymentLinkRules.ts` and `upiPaymentLinks.ts`.
- `rent-reminder-payment-link` is the authenticated server function for secure link generation.
- Static owner UPI QR uploads use the dedicated `hostel-upi-qr` Edge Function and the separate `hostel-upi-qr` R2 bucket. Object keys are stored on `hostels` (`upi_qr_image_path`, `upi_qr_enabled`); the bucket's public read URL is intended for residents, while uploads/deletes require the authenticated owner and a hostel ownership check.
- QR sharing uses the Web Share API when file sharing is supported; otherwise the manual WhatsApp click-to-chat message includes the public QR image URL. This does not automatically send WhatsApp messages or create a WhatsApp Business API integration.
- Cloudflare `r2.dev` is currently the development public URL only. Production needs a custom domain such as `media.hostelrr.in`, attached to the bucket after the `hostelrr.in` zone is available in the same Cloudflare account.
- Migration: `20261208101500_hostel_upi_qr.sql` adds the nullable object key and disabled-by-default toggle. It is local only until explicitly applied.
- The new R2 bucket currently has its `r2.dev` development URL enabled with GET/HEAD CORS only. The `r2.dev` URL is rate-limited and not production-grade; connect `media.hostelrr.in` as an R2 custom domain when `hostelrr.in` is available as a zone in the same Cloudflare account, then set both public-base environment variables to that URL.
- Replacements use unique immutable object keys and retain previous versions so previously shared reminders continue to reference the original QR. Removing the current QR deletes its current object; older replacement versions remain until a separate retention policy is chosen.
- Reminder copy and WhatsApp launch behavior are not proof of message delivery. Do not claim WhatsApp messages were sent merely because a draft/open link was created.

### 7.8 Notifications / Android FCM

- Client registration/event handling: `nativePush.ts`, `NativePushEvents.tsx`, `NativePushSettings.tsx`.
- Server: `push-devices` authenticates the user and binds token to that identity; `push-activity` handles activity feed events and sends FCM HTTP v1 notifications.
- `push_deliveries` supports deduplication; invalid tokens are deactivated.
- Push configuration requires Firebase service account and webhook secret in Supabase Edge Function secrets. Never store service account JSON in the app/repo.
- Production delivery and real-device receipt are separate from successful local builds; verify with a real Android device when needed.
## 8. Supabase Edge Functions

| Function | Main responsibility | Auth/security note |
|---|---|---|
| `admin-api` | Platform admin data/actions | Verifies admin identity and uses trusted server-side privileges; keep service role server-only |
| `cashfree-subscription-webhook` | Cashfree payment events | Raw-body signature verification + idempotency |
| `create-subscription-payment` | Create/reserve Cashfree checkout order | JWT verified; server validates owner and quote |
| `verify-subscription-payment` | Verify return/check payment status | JWT verified; ownership + provider-side order/payment verification |
| `generate-payment-cycles` | Restricted cycle-generation operation | JWT and service-role boundary; scheduled database cron is separate |
| `tag-late-cycles` | Restricted late-cycle operation | JWT and service-role boundary; scheduled database cron is separate |
| `resident-photo` | Resident/public join R2 uploads, reads, deletes, cleanup | Function-level JWT disabled for mixed public flow; each action must enforce its own authorization/intent rules |
| `hostel-upi-qr` | Owner-only static UPI QR upload/replacement/deletion to the dedicated `hostel-upi-qr` bucket | JWT required; function checks `hostels.user_id`; public bucket URL is read-only |
| `push-devices` | Register/deactivate device tokens | Function verifies signed-in user itself |
| `push-activity` | Activity webhook → FCM delivery | Webhook secret authentication |
| `reminder-admin` | Reminder template administration | Admin/owner policy checks in server/database |
| `rent-reminder-payment-link` | Generate UPI rent links | JWT verified; validates owner/property/payment context |

Shared Deno modules are under `supabase/functions/_shared/`. Import aliases and Deno compiler config are in `supabase/functions/deno.json` and `tsconfig.json`. Per-function `verify_jwt` settings are in `supabase/config.toml`; do not assume all functions use the same JWT mode. Public webhook or mixed-public endpoints intentionally disable gateway JWT and must validate their own signature/token/ownership controls.

## 9. Security and tenant-isolation rules

1. `hostels` is the tenant root. Tenant data must be scoped through the owner relationship and/or `hostel_id`.
2. RLS and database authorization are the security boundary. UI filtering is not security.
3. Keep `SECURITY DEFINER` functions narrow, set a safe `search_path`, validate ownership/role explicitly and grant execute only to intended roles.
4. Admin role must come from trusted `app_metadata.platform_role`, never request JSON or `user_metadata`.
5. Never expose `SUPABASE_SERVICE_ROLE_KEY`, Cashfree secret, Firebase service account, R2 secret, Turnstile secret or webhook secret to Vite/browser code.
6. Browser env vars prefixed with `VITE_` are public by design. Only Supabase URL/anon key and public Turnstile site key belong there.
7. Validate all public join request inputs on the server. Join-photo intents must be one-time, scoped to hostel/request, expiring and rate limited.
8. Photo object deletion must be reference-aware and deferred through the queue; do not delete R2 objects directly from UI code.
9. Payment verification must be provider-side and idempotent. Never trust a browser return parameter or client-reported amount/status.
10. Do not merge hostel rent payments with Hostelrr subscription revenue.
11. Do not print/read secrets during troubleshooting. Inspect env var names and presence only unless explicit secret access is necessary and authorized.
12. Avoid destructive operations on residents, hostels, subscriptions or payment history. Existing retention/anonymization paths preserve financial history.

## 10. Native application architecture

### Capacitor config

`capacitor.config.ts`:
- App ID: `in.hostelrr.app`
- App name: `Hostelrr`
- Web assets directory: `dist`
- Capacitor HTTP and push notification plugin configuration.

### Android

- Native project: `android/`; package/application ID `in.hostelrr.app`.
- Capacitor 8 plugins include App, Browser, App Launcher, Filesystem, Network, Push Notifications and Share; Cashfree native plugin is present in dependencies.
- `MainActivity.java` registers `SecureAuthStoragePlugin`.
- `SecureAuthStoragePlugin.java` uses Android Keystore AES-256-GCM; IV and ciphertext are stored in SharedPreferences, with key names as AAD.
- `src/lib/androidAuthStorage.ts` bridges secure storage and safely migrates legacy auth storage before removing the legacy copy.
- Android session persistence and token refresh behavior are platform-specific; web uses standard Supabase browser storage.
- `AndroidManifest.xml` declares Internet and notification permission. Gradle uses compile/target SDK 36, min SDK 24 in current checked-in variables.
- Firebase config file exists under `android/app/google-services.json`; do not copy its contents into docs or expose credentials.

### iOS

- `ios/` contains the Capacitor iOS scaffold, Xcode project, AppDelegate/SceneDelegate and brand assets.
- The repo includes iOS build configuration, but the current user preference/verification focus has been Android. No iOS build can be run on Windows without macOS/Xcode.
- Do not assume Android's custom Keystore auth plugin or Android push setup automatically applies to iOS.

### Native runtime behavior

`NativeAppLifecycle.tsx` manages app lifecycle, deep links/back navigation and Android refresh pausing/resuming. `NativePushEvents.tsx` handles foreground events and notification taps. Use Capacitor APIs rather than browser-only assumptions when adding native-specific behavior.

## 11. Environment and configuration

Files:
- `.env.local` exists locally but was deliberately not read.
- `.env.example` is stale AI Studio/Gemini starter content and should not be treated as a reliable current env template.
- `.gitignore` ignores `.env*` except `.env.example`, `node_modules`, `dist`, Graphify output, Supabase temp state and build output.
- `supabase/.temp/` contains local CLI project metadata; do not copy secrets or temporary local state into docs.
- `vercel.json` rewrites all paths to `/index.html` for SPA routing.

Known frontend variable names observed in code/config:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_CLOUDFLARE_TURNSTILE_SITE_KEY`
- `VITE_HOSTEL_UPI_QR_PUBLIC_BASE_URL` (public bucket base URL; currently the bucket's development `r2.dev` URL)
- Feature flags in `src/core/env.ts`: `VITE_DEMO_MODE`, `VITE_ENABLE_MONTHLY_OVERVIEW`, `VITE_ENABLE_WHATSAPP_AUTOMATION`, `VITE_ENABLE_AUTO_REMINDERS`, `VITE_ENABLE_DEPOSITS`, `VITE_MAINTENANCE_MODE`.

Server-side Edge Function variables used by the functions include platform-provided Supabase URL/anon/service keys; Cashfree app ID/secret/environment and expected project/environment guards; Hostelrr app URL/origin settings; Cloudflare R2 account/bucket/access credentials; `UPI_QR_PUBLIC_BASE_URL` (public QR base URL, currently falls back to the bucket's `r2.dev` domain); Turnstile secret; Firebase service account and push webhook secret. Exact secret names/values should be verified against the function source and deployment environment, never copied into this guide.

## 12. Tests and verification

### Node tests

`tests/*.test.ts` cover:
- Android auth storage and migration behavior.
- App origin selection and URL rules.
- Bed capacity limits.
- Cashfree runtime hardening, webhook signatures/idempotency, subscription agreements, checkout, pricing, cost recovery and trial transitions.
- UPI QR file-signature, size and hostel-scoped object-key validation.
- UPI reminder/link rules and reminder templates.
- Join-terms static content/policy-section helper.
- General date/phone/format utilities.

Run:
```powershell
npm test
npm run lint
npm run build
```

### SQL/Deno tests

- `supabase/tests/`: retention policies, R2 security/retention, subscription pricing and subscription invariants.
- `supabase/functions/resident-photo/*.test.ts`: photo validation and staged upload helper tests.
- Do not assume Node `npm test` executes SQL scripts or Deno tests; run them with their intended local Supabase/Deno test environment.

### Verification limitations

A passing type check/build is not a proof of correct authenticated owner/admin flows, RLS isolation, production webhook delivery, real R2 credentials, Cashfree settlement, FCM receipt or mobile behavior. End-to-end tests require an authorized browser session and/or real device and should be recorded separately.

## 13. Known engineering risks / open checks

- **Join-terms acceptance persistence:** current UI checkbox is not submitted/stored as an acceptance snapshot; see §7.4.
- **AppContext/data loading scale:** initial load fetches a broad set of property data, including payment history, then maps some relationships client-side. Review pagination/selective loading and refresh frequency before scaling to large properties.
- **Realtime + polling:** AppContext refreshes on timed/focus/Realtime events. Avoid adding duplicate full refresh loops.
- **Large frontend bundles:** prior build showed a large main JS chunk and mixed static/dynamic imports. Inspect current build output before splitting.
- **Migration versioning:** duplicate numeric 031 prefix; reconcile remote migration history before any repair.
- **Graphify output is stale:** report date is 7 Dec 2026 and its manifest predates latest current/uncommitted changes (including `joinTerms.ts` and `20261207120000_hostel_join_policies.sql`). Regenerate with the installed Graphify workflow before relying on it for current architecture questions.
- **Docs history:** several older audit/handoff documents contained outdated feature claims. They were moved to `docs/archive/` for historical context, not treated as current implementation truth.
- **No live backend verification in this pass:** do not treat this guide as a fresh production database, Supabase deployment, Vercel deployment or provider configuration audit.

## 14. Safe change workflows

### Add or modify a database-backed feature

1. Search existing API wrappers, RPCs, migrations, tests and UI before adding anything.
2. Trace ownership and RLS for every table/function involved.
3. Design a small forward-only migration; avoid rewriting applied migrations.
4. Implement server/database validation and transaction boundaries first for security-sensitive operations.
5. Add/extend API wrapper(s), then update context/page state.
6. Add tests for success, authorization failure, duplicate/idempotent requests and rollback/error paths.
7. Run typecheck, unit tests and build.
8. Compare local/remote migration history and request explicit authorization before applying or deploying.

### Change payments or subscriptions

- Read root `AGENTS.md` and relevant Cashfree skill before touching Cashfree code.
- Keep resident rent and Hostelrr subscription flows separate.
- Validate provider-side amount, currency, order and payment attempt.
- Preserve webhook signature validation, idempotency and server-only secrets.
- Never use production credentials or production Supabase for sandbox tests.

### Change resident photos

- Use `resident-photo` actions and existing R2 upload-intent/staging/finalization lifecycle.
- Preserve file type/size limits, one-time intent consumption, ownership and Turnstile/rate-limit rules.
- Test reference updates, queued deletion, retries and retention before changing cleanup logic.

### Change Android auth or push

- Preserve the browser auth storage path.
- Test legacy session migration, secure storage read/write failure and session restoration.
- Verify Android lifecycle and FCM on device/emulator; a Vite build is insufficient.

### Local-only discipline

Unless explicitly asked otherwise:
- Do not commit, push, create a PR, deploy to Vercel, deploy Edge Functions, apply Supabase migrations, alter secrets or change live provider configuration.
- Do not overwrite existing user changes or reset the Git worktree.
- Before edits, record `git status --short`; after edits, confirm the original user changes remain.
- Keep generated build artifacts ignored and do not stage them.

## 15. Current workspace state at inspection

Pre-existing user changes observed before this documentation pass:
- Modified: `src/lib/supabaseAPI.ts`
- Modified: `src/pages/JoinForm.tsx`
- Modified: `src/pages/Settings.tsx`
- Untracked: `src/lib/joinTerms.ts`
- Untracked: `supabase/migrations/20261207120000_hostel_join_policies.sql`
- Untracked: `tests/join-terms.test.ts`

These were preserved. This task only adds/updates documentation and moves older documentation into the archive. No application code, migration, tests, environment file, provider configuration or production resource was intentionally changed.

---

## 16. Quick navigation

- Start here: `HOSTELRR_CODEBASE_GUIDE.md`
- Project-specific coding instructions: `GEMINI.md`
- Cashfree integration workflow: `AGENTS.md`
- Scheduled rent jobs: `supabase/functions/CRON_SETUP.md`
- Cashfree sandbox isolation note: `docs/cashfree-sandbox-hardening.md`
- Historical audits/handoff: `docs/archive/`
- Frontend state: `src/context/AppContext.tsx`
- Backend API: `src/lib/supabaseAPI.ts`
- Database history: `supabase/migrations/`
- Edge Functions: `supabase/functions/`

## 17. Verification snapshot — 8 December 2026

These are results from this inspection session, not a promise that external services remain in the same state:

- `npm run lint` → passed; the script is TypeScript `tsc --noEmit`.
- `npm run build` → passed; Vite transformed 3,149 modules. The main bundle was approximately 2.33 MB (659 KB gzip), with dynamic/static import warnings and a chunk-size warning above 500 KB.
- `npm test` → 107 passed, 3 failed (110 total). The failing tests are static source-copy assertions in:
  - `subscription-agreement-checkout.test.ts`: expects “Payment processing charge” / “Total payable” wording that no longer matches the current Subscription UI wording.
  - `subscription-payment-cost-recovery.test.ts`: expects “Agreement payable”, “Payment processing charge” and “All-inclusive subscription revenue”; the current UI/admin copy has since changed (for example “Collected subscription revenue”).
  These failures need an intentional decision: update tests to the new approved wording or restore the old copy if it is still the product requirement. They do not by themselves establish a payment calculation defect.
- OpenCode Browse extension 0.3.1 was present and paired with Chrome. A local browse relay was started and the extension reported connected. The owner dashboard rendered and the Rooms & Beds screen rendered with existing test/account data. No create/update/delete/payment/admin action was submitted.
- Full-page reloads into Residents and Payments did not complete their auth/data loading during this smoke test. Console output showed WebSocket connections being closed when pages entered Chrome's back-forward cache; these messages alone do not prove an application runtime defect. Repeat with a clean browser session and capture the underlying fetch/RPC errors before diagnosing.
- The local browser session connected to the Supabase project ref visible in its Realtime hostname (`lfgouwvdwxlkirqqlwmt`). Therefore this was a read-only UI smoke test against the configured backend, not an isolated local Supabase stack. No backend write, migration, payment or deployment was performed.
- `OfflineError.tsx` decides connectivity by attempting a no-CORS fetch to `OWNER_APP_URL`; local development can temporarily show the offline overlay if that production-origin probe fails, even while the browser reports `navigator.onLine === true`. The overlay appeared briefly during the smoke test and later cleared. Consider separating browser network state from reachability of the deployed app host.


### Graphify tooling on the development machine

Graphify is installed for Codex under `%USERPROFILE%\.codex\skills\graphify`, with the CLI at `%USERPROFILE%\.local\bin\graphify.exe`. The repo also has `.opencode/plugins/graphify.js`, which injects a reminder to query `graphify-out/` when an OpenCode session starts shell work. The checked-in/local `graphify-out/GRAPH_REPORT.md` is dated 7 December 2026 and does not include the current join-terms files or this documentation consolidation. Treat it as a useful older map, not an up-to-date representation. Refresh it after the current source/documentation changes are finalized; Graphify's semantic documentation pass can be more involved than a code-only incremental update.

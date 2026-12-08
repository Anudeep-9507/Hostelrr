# Hostelrr Android push setup

## Implemented locally

- Capacitor 8 `@capacitor/push-notifications` is already installed and included in the Android Gradle project. Google Services Gradle plugin `4.4.4` is already configured.
- `android/app/google-services.json` matches Firebase project `hostelrr-app` and Android package `in.hostelrr.app`.
- Android 13+ notification permission is declared. The app creates `hostelrr_updates`, registers only on Android, and handles foreground pushes and notification taps.
- FCM tokens go to `push-devices`. Edge Function verifies the signed-in Supabase user and derives `user_id` from Auth; request body never accepts a user ID. A stable per-install ID updates rotated tokens. Logout deactivates that install's token.
- `push-activity` sends new `activity_logs` events through FCM HTTP v1. A unique activity delivery row suppresses duplicate webhook deliveries. Invalid FCM tokens are deactivated.
- Web notification code and iOS project/configuration were left in place. Push settings are Android-only.

## Firebase Console

1. Open Firebase project `hostelrr-app` and confirm Cloud Messaging is enabled.
2. Confirm Android app `in.hostelrr.app` exists and downloaded `google-services.json` is the file in `android/app/`.
3. Create a dedicated service account for server-side FCM. Grant only the Firebase Cloud Messaging API Admin role required to send HTTP v1 messages. Keep its private key JSON out of the repository and app bundle. FCM HTTP v1 uses OAuth 2.0 credentials from the server side. [Firebase HTTP v1 authorization](https://firebase.google.com/docs/cloud-messaging/send/v1-api)

No APNs or iOS push setup is needed.

## Supabase setup and production status

1. Production migration `20261126195803` is applied. The matching local file is `supabase/migrations/20261126195803_android_fcm_push.sql`. It creates service-role-only token and deduplication tables; RLS is enabled and client roles receive no table access.
2. Production functions `push-devices` and `push-activity` are deployed and active. To deploy future changes:

   ```powershell
   supabase functions deploy push-devices --project-ref lfgouwvdwxlkirqqlwmt
   supabase functions deploy push-activity --project-ref lfgouwvdwxlkirqqlwmt
   ```

3. The required secrets `FIREBASE_SERVICE_ACCOUNT` and `PUSH_WEBHOOK_SECRET` are present in Supabase. Their values were not read or changed. For a new project, add:
   - `FIREBASE_SERVICE_ACCOUNT`: entire service-account JSON from Firebase. Keep it in Supabase only.
   - `PUSH_WEBHOOK_SECRET`: a random value with at least 32 bytes of entropy.

   `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are platform-provided Edge Function values. Do not put service keys in the app.
4. The production Database Webhooks page currently has no webhook. Create one for `public.activity_logs`, event `INSERT`, method `POST`, URL:

   ```text
   https://lfgouwvdwxlkirqqlwmt.supabase.co/functions/v1/push-activity
   ```

   Add header `x-push-webhook-secret` with the same value as `PUSH_WEBHOOK_SECRET`. The function checks that secret itself; do not include it in frontend code or SQL. Supabase does not reveal a saved secret value, and the webhook form requires the literal header value. Use the originally saved value if available; otherwise, rotate the secret only with explicit authorization, then update the Edge Function secret and webhook header together.

The schema and deployed functions were verified in production. Function logs showed no invocation errors, but there have been no invocations to validate delivery. Push delivery has not been tested on a real Android device.

## Android device verification

1. Build/install the debug APK and sign in to a real Android device or emulator with Google Play services.
2. Open **Settings → Push notifications**, grant notification permission, and wait for secure registration.
3. Confirm one active `push_devices` row exists for that signed-in user and device. The function rejects a token actively owned by another account.
4. Background or close the app, then perform an action that writes an `activity_logs` row. Confirm a single notification arrives. Tap it and confirm navigation opens the relevant Hostelrr section.
5. Repeat with the app foregrounded; the app shows an in-app toast and keeps the existing activity feed. Log out and confirm that device's row becomes inactive. Denied permission leaves push disabled until the user enables it in Android settings.
6. Inspect `push_deliveries` for event status and duplicate suppression. Invalid/unregistered FCM tokens are deactivated automatically.

## Remaining production steps

- Create the Database Webhook using the existing `PUSH_WEBHOOK_SECRET` value. If that saved value is unavailable, authorize a coordinated secret rotation first.
- Test permission handling and push delivery on a real Android device with Google Play services.
- Notification permission and Google Play services are required on the Android test device.

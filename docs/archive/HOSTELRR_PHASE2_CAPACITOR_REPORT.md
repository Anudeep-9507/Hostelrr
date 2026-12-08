# Hostelrr Phase 2 — Capacitor Android Proof of Concept

**Status:** Capacitor foundations integrated; Android/iOS projects scaffolded and synced. Android APK and native-device behavior remain unverified because this environment has no Android SDK/ADB; iOS builds require Xcode/macOS.

## Dependencies installed

| Package | Installed range/resolved version | Purpose |
|---|---:|---|
| `@capacitor/core` | `^8.6.2` / 8.6.2 | Shared native runtime detection |
| `@capacitor/cli` | `^8.6.2` / 8.6.2 | Project creation and sync |
| `@capacitor/android` | `^8.6.2` / 8.6.2 | Android platform |
| `@capacitor/ios` | `^8.6.2` / 8.6.2 | iOS platform scaffold |
| `@capacitor/app` | `^8.1.2` / 8.1.2 | App lifecycle, deep-link events, Android back |
| `@capacitor/browser` | `^8.0.5` / 8.0.5 | In-app browser fallback for HTTPS URLs |
| `@capacitor/app-launcher` | `^8.0.1` / 8.0.1 | OS URL/app launching for WhatsApp links |

No Camera, Filesystem, Share, or Capgo package was added. Existing Vite `build` and Vercel behavior remain intact; `cap:sync` and `cap:open:android` scripts were added.

## Files changed

- Capacitor config: `capacitor.config.ts` (`appId: in.hostelrr.app`, `appName: Hostelrr`, `webDir: dist`). Default Capacitor WebView origins remain in place: Android `http://localhost`, iOS `capacitor://localhost`.
- Package manifests: `package.json`, `package-lock.json`.
- Native scaffolds: generated `android/` and `ios/` projects.
- URL and external navigation helpers: `src/lib/appUrls.ts`, `src/lib/openExternalUrl.ts`.
- Lifecycle and route handling: `src/components/NativeAppLifecycle.tsx`, `src/routes/AppRoutes.tsx`.
- Canonical URL and link handling: `src/pages/SignIn.tsx`, `src/components/QRCodeModal.tsx`, `src/components/PrivatePhoto.tsx`, `src/components/AddResidentModal.tsx`, `src/components/ContactSupportModal.tsx`, `src/pages/Payments.tsx`, `src/pages/Residents.tsx`, `src/pages/BuildingView.tsx`, `src/pages/Dashboard.tsx`.
- Native photo upload is enabled through the existing authenticated, signed R2 flow. The public join form remains hosted on HTTPS.

`src/routes/AppRoutes.tsx` was already modified before this Phase 2 work; its existing changes were preserved while adding the native route branch.

## Capacitor configuration and platform status

- Capacitor 8 config points to the existing `dist` build. Standard Vite and Vercel scripts/config were not replaced.
- Android project was created under `android/`. `npx cap sync` completed successfully and copied current web assets and the App, App Launcher, and Browser plugins.
- iOS project was created under `ios/`. `npx cap sync` completed successfully and added the plugin Swift package references. iOS is scaffolded only; Xcode/macOS is required to open, sign, build, and run it.
- No Android SDK or `adb` was available (`ANDROID_HOME` and `ANDROID_SDK_ROOT` unset). The Gradle wrapper distribution was not cached. An `assembleDebug` attempt did not produce output and was stopped; **Android Gradle build did not pass or complete**. Install/configure Android Studio SDK + JDK/Gradle access, then rerun `cd android && gradlew.bat assembleDebug`.
- No domain association filters, `assetlinks.json`, or Apple associated-domain entitlement were added. `appUrlOpen` and cold-launch URL routing are prepared for future verified links, without claiming a domain association exists.

## Canonical URLs, routes, and navigation

`src/lib/appUrls.ts` centralizes the public website URL, owner application URL, public join URL builder, password-reset URL, and Capacitor native-runtime check. QR links now always point to `https://app.hostelrr.in/join/{hostelId}`. Password-reset requests use the HTTPS owner app root, never the local Capacitor origin. Existing web host dispatch remains on the non-native branch.

Native launch routes `/` through the existing auth-aware app redirect, supports `/login` and `/signin`, and routes the public `/join` path to the hosted HTTPS owner site in Capacitor Browser. `NativeAppLifecycle` handles `appUrlOpen`/cold launch for the known HTTPS domains and registers Android back handling. Back handling first attempts to dismiss the top visible modal/overlay; then it uses React Router history, falls back to the dashboard for an empty nested stack, or exits from the app root.

TypeScript confirms these paths compile. **No Android hardware back, modal-stack, cold deep-link, universal-link, or web refresh runtime tests were possible.** Modal dismissal is best-effort against visible dialogs/overlays with a close/back/cancel control; validate every production modal on device and add explicit dismiss registration if a modal is missed. Domain associations must be added only after production domain ownership and HTTPS association files are verified.

## Supabase authentication

Existing Supabase client initialization and SDK-managed session storage remain unchanged. Password reset now returns to the canonical HTTPS owner app URL. App foreground events dispatch the existing focus refresh signal so `AppContext` can re-check auth/data after resume. Static typecheck/build passed.

Login, logout, session restoration, token refresh, reset-email delivery/allowlisting, app suspension/resume, and process termination/reopen were **not** exercised in an emulator or device. The Supabase redirect allowlist is external and unavailable for inspection. These remain Phase 3 device checks; no secure-storage adapter or auth setting change was made.

## Resident photos, R2, and public joining

The secure `resident-photo` Edge Function and its JWT, ownership, upload intent, signed URL, content validation, and size checks were not changed. The function uses an exact HTTP(S) origin allowlist; Capacitor defaults to `http://localhost` on Android and `capacitor://localhost` on iOS. The deployed allowlist, Supabase function CORS, R2 bucket CORS, and Turnstile configuration could not be inspected. Therefore native resident photo uploads are explicitly blocked in `uploadResidentPhoto` before any upload intent is requested. Public join pages are opened on the existing HTTPS site, and native join-photo submission is blocked; Turnstile hostname verification is not bypassed.

The mobile app uses the system file picker (no broad photo-library permission is requested). CapacitorHttp now patches native `fetch` to avoid WebView CORS preflight failures. The resident photo Edge Function and R2 CORS allow the exact Capacitor origins `http://localhost` and `capacitor://localhost`; originless native requests are accepted only for authenticated owner actions, while originless public join actions remain rejected. Existing web origins, signed upload intents, image validation, and Turnstile checks remain in place. The `resident-photo` Edge Function is deployed as version 14. Native-device upload/read still needs a device run to confirm runtime behavior.

## External links, files, and payment behavior

Payment reminder, resident, dashboard, support, and building WhatsApp actions use a shared platform-aware URL helper: native attempts OS URL launch then HTTPS browser fallback; web opens a new tab with a current-page fallback. Private signed resident-photo links and QR “Open Form” use the same browser integration. Existing payment ledger/UPI/UTR business behavior is unchanged. Device installation/no-handler behavior is not runtime-verified.

Resident photo downloads, CSV exports, and QR poster downloads still use the existing fetch/Blob/object URL/anchor behavior. No native Filesystem/Share plugin was added because behavior cannot be deemed insufficient without device evidence; verify these flows on Android before release and add a native save/share path only for observed failures.

## Verification results

| Check | Result |
|---|---|
| `npm run lint` (`tsc --noEmit`) | Pass |
| `npm run build` | Pass; Vite produced `dist` |
| Existing `npm test` | Pass: 12 tests, 0 failed |
| `npx cap add android` | Pass |
| `npx cap add ios` | Pass (project scaffold only) |
| `npx cap sync` | Pass for Android, iOS, web; current assets copied |
| Android `assembleDebug` | Not completed: Android SDK/ADB unavailable; Gradle distribution uncached |
| iOS build | Not run: Xcode/macOS required |
| Emulator/physical-device auth, back, external URL, QR and R2 flows | Not run; no device/emulator available |
| Resident photo Edge Function | Deployed version 14; originless native preflight verified |
| R2 bucket CORS | Added `http://localhost` and `capacitor://localhost`; existing origins and methods preserved |
| Vercel deployment | None |

Vite reports existing mixed static/dynamic import warnings and a main JS chunk around 1.73 MB minified (about 476 KB gzip). They did not fail the build and were not changed in this scoped integration. npm install also reported 11 dependency audit findings (3 low, 1 moderate, 7 high); no automated audit fix was run. Current Node is 22.8.0 while resolved `@vitejs/plugin-react` 5.2.0 declares Node `^20.19.0 || >=22.12.0`; the build passed here, but use a supported Node runtime for CI/release builds.

## Remaining blockers and Phase 3

1. Install Android SDK/platform tools and use a supported JDK/Gradle environment; build and launch a debug APK/emulator.
2. Verify sign-in/out, Auth redirect allowlist, session restoration, refresh after background, and force-stop/reopen.
3. Test modal-first Android Back behavior, history fallback, WhatsApp with/without installed app, private photo viewing, QR URL, and all CSV/photo/poster downloads.
4. Decide and configure verified Android App Links/iOS Universal Links; publish and test association files before enabling incoming HTTPS links.
5. Test resident photo upload/read on an Android device; validate public join photo/Turnstile flow from HTTPS.
6. Build iOS in Xcode/macOS and test shared auth/navigation before release; no iOS-only assumptions were added in shared UI logic.
7. Push permission and device registration are wired in Settings, but delivery needs Android `google-services.json`, iOS APNs capability/credentials, and a configured Hostelrr server sender. No Firebase/APNs secrets or production push sender are present in this workspace.

**Phase 2 result:** Native foundations are ready for an Android build environment and device-level proof-of-concept. This is not a release-ready native app. Phase 2 added no backend changes; the later mobile-readiness work updated R2 CORS and deployed only the `resident-photo` Edge Function.

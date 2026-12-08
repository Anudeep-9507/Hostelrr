# Hostelrr

Hostelrr is an owner-facing hostel/PG management SaaS built with React, TypeScript, Vite, Supabase and Capacitor.

## Start here

- **[Current codebase guide](HOSTELRR_CODEBASE_GUIDE.md)** — architecture, workflows, key files, database model, Edge Functions, native app, security and safe development practices.
- **[Project instructions](GEMINI.md)** — repository-specific engineering conventions.
- **[Cashfree integration instructions](AGENTS.md)** — required workflow for Cashfree changes.
- **[Scheduled billing jobs](supabase/functions/CRON_SETUP.md)** — rent-cycle generation and late-payment schedules.
- **[Cashfree sandbox isolation](docs/cashfree-sandbox-hardening.md)** — sandbox project/environment constraints.
- **[Historical documents](docs/archive/README.md)** — old PRD, audits and implementation handoffs retained for reference only.

## Local development

Requirements: Node.js 22+ and npm.

```powershell
npm install
npm run dev
```

The Vite development server runs on port 3000. Configure the required public Supabase and Turnstile Vite environment variables in a local environment file. Never place service-role, Cashfree secret, R2 secret, Firebase service-account or webhook secrets in frontend variables.

## Validation

```powershell
npm run lint
npm test
npm run build
```

Note: `npm run lint` currently runs TypeScript's `tsc --noEmit`, not ESLint.

## Local-only changes

Do not apply migrations, deploy Edge Functions, deploy Vercel, modify live provider settings, commit or push unless the task explicitly requests it. Read the codebase guide before changing payment, tenant-security, photo-storage, billing or native-auth flows.

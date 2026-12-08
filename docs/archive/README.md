# Archived Hostelrr documentation

These documents were moved here during the December 2026 documentation consolidation. They are preserved for historical context and Git history; they are **not current implementation guidance**.

Use the root `HOSTELRR_CODEBASE_GUIDE.md` for current architecture and behavior. If an archived document conflicts with current source, migrations or that guide, trust the current source/migrations and verify before acting.

| Archived document | Why archived |
|---|---|
| `analysis.md` | May 2026 codebase analysis; references obsolete app structure and flows |
| `handoff.md` | November 2026 handoff; useful product history, but predates later implementation |
| `PRD.md` | Early MVP PRD; subscription, R2, Cashfree and mobile functionality have since evolved |
| `HOSTELRR_AUDIT.md` | November audit with feature/deployment status that is now stale |
| `HOSTELRR_ADMIN_AUDIT.md` | Point-in-time admin audit; admin portal has since changed |
| `HOSTELRR_MOBILE_READINESS_AUDIT.md` | Pre-Capacitor readiness audit; Capacitor projects now exist |
| `HOSTELRR_PHASE2_CAPACITOR_REPORT.md` | Historical Capacitor implementation report |
| `HOSTELRR_ANDROID_PUSH_SETUP.md` | Point-in-time push setup/deployment checklist; verify current deployment before using |
| `HOSTELRR_R2_STORAGE_AUDIT.md` | Pre-R2 migration audit; describes old Supabase Storage architecture |
| `HOSTELRR_R2_IMPLEMENTATION_REPORT.md` | Point-in-time R2 rollout report; production state may have changed |
| `IMPLEMENTATION.md` | Historical file-upload/storage implementation summary |
| `STORAGE_RLS_SETUP.md` | Legacy Supabase Storage policy instructions; do not apply to current R2 architecture |
| `results.md` | May 2026 rent-card audit; recommendations/status superseded by later code and migrations |
| `supabase-backendAI.md` | Old backend capability summary |
| `supabase-supabase.md` | Old six-migration deployment guide; must not be used to deploy current schema |

Do not run old SQL snippets or deployment instructions from these documents without a fresh review.

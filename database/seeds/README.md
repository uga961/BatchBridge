# Database Seeds

- `apps/backend/src/database/seed.ts` seeds idempotent `system_settings` defaults (weekday Mon–Fri rules, ₹200 / `20000` paise allowance cap, IST cutoffs, partial release windows, cooldown policy) and optionally bootstraps the first `SUPER_ADMIN` from `BOOTSTRAP_SUPER_ADMIN_*` environment variables.
- Never seed fake production user accounts in production environments.

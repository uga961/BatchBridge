# BatchBridge Deployment Guide

## 1. Environments

| Environment | Database | Email Provider | Push Notifications |
|---|---|---|---|
| `development` | Local libSQL (`file:./local.db`) | `console` | Optional / Disabled |
| `test` | In-memory libSQL (`:memory:`) | `console` | Mocked |
| `production` | Turso (`libsql://...`) | `smtp` / `resend` | Firebase Cloud Messaging |

## 2. Backend Deployment Checklist

1. Set all environment variables from `.env.example` (never commit `.env`).
2. Generate a strong `JWT_ACCESS_SECRET` (>= 32 chars) and Turso `TURSO_AUTH_TOKEN`.
3. Set `BOOTSTRAP_SUPER_ADMIN_*` variables once for initial admin creation, run `npm run db:migrate && npm run db:seed`, then remove the bootstrap password from runtime environment if desired.
4. Ensure `TZ=Asia/Kolkata` and persistent process hosting (so the durable DB-backed `background_jobs` scheduler executes IST cutoffs reliably, with startup catch-up).
5. Serve strictly behind HTTPS.

## 3. Android Release APK (GitHub Actions)

Configure the following GitHub Repository Secrets before pushing a `vX.Y.Z` tag:
- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `PROD_API_BASE_URL`

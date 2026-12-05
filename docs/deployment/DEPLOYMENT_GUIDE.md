# BatchBridge Deployment Guide

## 1. Environments

| Environment | Database | Email Provider | Push Notifications |
|---|---|---|---|
| `development` | Local libSQL (`file:./local.db`) | `console` | Optional (`SKIPPED` without creds) |
| `test` | Temp libSQL (`file:/tmp/...`) | `console` (in-memory capture) | Mocked HTTP v1 |
| `production` | Turso (`libsql://...`) | `resend` (`EMAIL_RESEND_API_KEY`) | FCM HTTP v1 (`FIREBASE_SERVICE_ACCOUNT_JSON`) |

## 2. Backend Deployment (Docker / Render / Fly / VPS)

1. Build and run using `apps/backend/Dockerfile` (multi-stage Node 22 Alpine, `TZ=Asia/Kolkata`, non-root user) or `docker compose up --build`.
2. Set production environment variables:
   - `NODE_ENV=production`
   - `TZ=Asia/Kolkata`
   - `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`
   - `JWT_ACCESS_SECRET` (>= 32 random chars)
   - `EMAIL_PROVIDER=resend`, `EMAIL_RESEND_API_KEY`, `EMAIL_FROM`
   - `FIREBASE_PROJECT_ID`, `FIREBASE_SERVICE_ACCOUNT_JSON`
   - One-time `BOOTSTRAP_SUPER_ADMIN_*` variables for initial seed
3. Run migrations & initial seed:
   ```bash
   npm run db:migrate && npm run db:seed
   ```
4. Ensure `SCHEDULER_ENABLED=true` on a persistent container/instance so IST cutoffs (`17:00`, `20:00`, `08:00`, partial releases, reconciliation, and FCM flushing) run reliably with startup missed-job recovery.
5. Reference [render.yaml](../../render.yaml) and [docker-compose.yml](../../docker-compose.yml).

## 3. Android Release APK (Local or GitHub Actions)

1. Generate an upload keystore (never commit `.jks` or `key.properties`):
   ```bash
   keytool -genkey -v -keystore ~/.android/batchbridge-release.jks \
     -keyalg RSA -keysize 2048 -validity 10000 -alias batchbridge
   ```
2. Configure GitHub Repository Secrets:
   - `ANDROID_KEYSTORE_BASE64` (`base64 -w0 batchbridge-release.jks`)
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_PASSWORD`
   - `ANDROID_KEY_ALIAS`
   - `PROD_API_BASE_URL` (e.g., `https://api.yourdomain.com/api/v1`)
3. Push a semantic tag (`git tag v0.1.0 && git push origin v0.1.0`) to trigger `.github/workflows/release-apk.yml`, which builds the signed APK and creates a GitHub Release automatically.

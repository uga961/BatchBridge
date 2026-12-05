# NEXT_STEPS.md

## Phase 8 — Production Deployment & Signed Release Checklist

1. **Provision External Production Services:**
   - Create Turso production database (`libsql://...`) + auth token and run `npm run db:migrate && npm run db:seed` with `BOOTSTRAP_SUPER_ADMIN_*` env vars.
   - Configure Firebase project (`google-services.json` for Android & `FIREBASE_SERVICE_ACCOUNT_JSON` for backend FCM dispatch) and transactional email provider (`smtp` or `resend`).
   - Deploy backend to persistent Node 22 host with `TZ=Asia/Kolkata` and `NODE_ENV=production`.
2. **Create GitHub Remote & Secrets:**
   - Create GitHub repository via `gh repo create`, push `main` and `develop`.
   - Configure `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`, `ANDROID_KEY_ALIAS`, and `PROD_API_BASE_URL` in GitHub Repository Secrets.
3. **Tag & Release:**
   - Push semantic tag `v0.1.0` (or `v1.0.0`) to trigger `.github/workflows/release-apk.yml` and publish the signed Android APK on GitHub Releases.

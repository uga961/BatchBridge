# NEXT_STEPS.md

## Final Go-Live Steps

1. **GitHub Remote & Release Tag:**
   - Create GitHub repository (`private` or `public`), push `main` and `develop`.
   - Add Android signing secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`, `ANDROID_KEY_ALIAS`, `PROD_API_BASE_URL`) and push `v0.1.0` tag to publish the signed APK GitHub Release.
2. **External Production Credentials:**
   - Supply `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `EMAIL_RESEND_API_KEY`, `FIREBASE_PROJECT_ID`, `FIREBASE_SERVICE_ACCOUNT_JSON`, and `BOOTSTRAP_SUPER_ADMIN_*` to your container host (Render / Fly / VPS via `apps/backend/Dockerfile` or `render.yaml`).

# CHANGELOG.md

## [0.1.0] - 2026-12-05 (Phases 1–8 Local Build & Verification Complete)

### Added (Phase 8)
- **Production Push & Email Adapters:** Added `createFcmDispatcher` (FCM HTTP v1 via `jose` RS256 OAuth2 service-account JWTs, non-sensitive payloads, automatic `UNREGISTERED` token deactivation) and `ResendEmailProvider` in `apps/backend/src/services/`, wired into `server.ts` and `scheduler.service.ts` (`fcm-and-email.test.ts` passed).
- **Container & Cloud Deployment Configs:** Added multi-stage `apps/backend/Dockerfile`, `docker-compose.yml`, `render.yaml`, and updated `docs/deployment/DEPLOYMENT_GUIDE.md`.
- **Android App Branding & Local Release APK:** Installed Android SDK `36.0.0` + build-tools + NDK, updated `AndroidManifest.xml` (`BatchBridge` label + `INTERNET` permission), generated density-scaled `ic_launcher.png` icons from `logo.webp`, and built `apps/mobile/build/app/outputs/flutter-apk/app-release.apk` (`54.6MB`).

### Added (Phases 1–7)
- Monorepo, `@batchbridge/shared` (Mon–Fri IST & integer paise helpers), 30-table Drizzle Turso/libSQL schema & migrations, Argon2id auth + rotating refresh tokens + RBAC, lender calendar schedules, priority matching, dynamic cooldown, daily draw, expiry/rejection reassignment, partial claims, ad-hoc contributions, dual transfer confirmation, disputes, durable IST scheduler, Flutter M3 app, and CI/release workflows.

## [0.0.0] - 2026-12-05 (Phase 0 — Discovery & Architecture)
- Established `AGENTS.md` and `project-brain/` architecture, schema, algorithm, and API specifications.

# KNOWN_ISSUES.md

| ID | Severity | Area | Description | Status / Mitigation |
|---|---|---|---|---|
| KI-001 | Resolved | Local Toolchain | Flutter `3.50.2` (Dart `3.14.2`) was missing initially and is now installed at `/home/uga961/.local/flutter` (symlinked in `/home/uga961/.local/bin`). | `flutter analyze` and `flutter test` run locally cleanly. |
| KI-002 | Low | Android SDK Local | Local Android SDK / `adb` is not installed on this workstation; local `flutter build apk` is delegated to GitHub Actions (`.github/workflows/ci.yml` & `release-apk.yml`). | Install Android command-line tools locally if local APK compilation is desired. |
| KI-003 | Info | External Integrations | FCM push dispatch currently persists notifications in `notifications` (`fcm_status = 'PENDING'`) and email uses `ConsoleEmailProvider` until production Firebase & SMTP/Resend credentials are supplied. | Plug credentials into `.env` / deployment secrets in Phase 8. |
| KI-004 | Info | Git Hooks | Global `core.hookspath` points to `ggshield` secret scanner. | Beneficial safeguard; keep all secrets out of Git. |

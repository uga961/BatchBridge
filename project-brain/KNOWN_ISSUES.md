# KNOWN_ISSUES.md

| ID | Severity | Area | Description | Status / Mitigation |
|---|---|---|---|---|
| KI-001 | Resolved | Local Toolchain | Flutter `3.50.2` and Android SDK (`36.0.0`, NDK `28.2`, CMake `3.22.1`) are installed locally under `/home/uga961/.local/`. | `flutter analyze`, `flutter test`, and `flutter build apk --release` run locally. |
| KI-002 | Info | External Prod Credentials | Production Turso URL/token, Firebase FCM service account JSON, Resend API key, and Android release signing keystore are not provisioned yet. | Dev/test use local libSQL, console email, and debug APK signing; configure prod secrets for live release. |
| KI-003 | Info | Git Remote | Git repo is initialized locally (`main` & `develop` branches), awaiting GitHub remote creation & push. | Create repo with `gh repo create` once visibility (`private` vs `public`) is confirmed. |

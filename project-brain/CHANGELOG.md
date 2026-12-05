# CHANGELOG.md

## [0.1.0] - 2026-12-05 (Phases 1–7 Complete)

### Added
- **Monorepo & Shared Package (`packages/shared`):** Integer-paise formatting, error codes, domain enums, and strict `Asia/Kolkata` Monday–Friday weekday date math (`5/5` tests passed).
- **Database & Migrations (`apps/backend`, `database/migrations/`):** 30-table Drizzle schema for Turso/libSQL with `BEGIN IMMEDIATE` serialized write transactions, `SQLITE_BUSY` retry, `daily_participation` 1-role/day unique constraint, `daily_collector_lender_locks` 1-lender/collector/day lock table, `CHECK` constraints, and immutable `allocation_events` ledger.
- **Auth & Admin Approval:** Registration (`PENDING`), Argon2id hashing, email verification, password reset, rotating refresh tokens with family reuse detection, RBAC, self-approval prevention, and audited user moderation.
- **Participation, Calendar & Collector Rejection:** Mon–Fri weekday enforcement, `lender_schedules` ("Lend Until Date" calendar picker), 17:00 IST availability freeze + priority snapshots, collector request submission/withdrawal, and invitation rejection/decline.
- **Allocation, Fairness, Partial & Ad-Hoc Engine:** Dynamic cooldown formula, fairness scoring + CSPRNG tie-breaking, priority-first matching, 08:00 IST expiry & automatic reassignment, partial balance release windows, atomic concurrent claims, and voluntary ad-hoc contributions.
- **Dual Confirmation, Disputes & Durable Jobs:** Mutual transfer confirmation (`LENDER_CONFIRMED` + `COLLECTOR_CONFIRMED` -> `COMPLETED`), disputes workflow, reconciliation endpoint, notification inbox, and DB-backed IST scheduler with missed-job recovery (`24/24` backend tests passed).
- **Flutter Android App (`apps/mobile`):** Material 3 light/dark themes (`#29256F`, `#7546D8`, `#FFBB32`, `#FAF8F4`), brand `logo.webp`, Riverpod + `go_router` + `Dio` rotating-token client, Lender (with weekday calendar picker & drag-and-drop priorities), Collector (with Accept/Reject & partial claims), History, Notifications, Profile, and Admin screens (`flutter analyze` 0 issues, `5/5` widget/unit tests passed).
- **CI/CD:** `.github/workflows/ci.yml` and `.github/workflows/release-apk.yml`.

## [0.0.0] - 2026-12-05 (Phase 0 — Discovery & Architecture)
- Established `AGENTS.md` and `project-brain/` architecture, schema, algorithm, and API specifications.

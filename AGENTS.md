# AGENTS.md — BatchBridge Engineering Guide

**Product:** BatchBridge — *"A little from you. A lot for someone."*  
**Timezone:** `Asia/Kolkata` (all business dates, cutoffs, and schedules use backend IST time; never trust device clocks)  
**Currency:** INR (`₹`), stored strictly as integer **paise** (`₹200 = 20000`)

---

## Mandatory Session Startup Protocol

Every agent session MUST read these four files before planning or writing code:
1. `AGENTS.md` (this file)
2. `project-brain/PROJECT_CONTEXT.md`
3. `project-brain/DEVELOPMENT_STATUS.md`
4. `project-brain/NEXT_STEPS.md`

Read other files in `project-brain/` (`ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `BUSINESS_RULES.md`, `ALLOCATION_ENGINE.md`, `API_REFERENCE.md`, `DECISIONS.md`, `KNOWN_ISSUES.md`, `CHANGELOG.md`) only when relevant to the task at hand.

---

## Repository Map

```text
batchbridge/
├── apps/
│   ├── mobile/          # Flutter (Dart, Material 3, Android)
│   └── backend/         # Node.js + TypeScript + Fastify + Drizzle + libSQL
├── packages/
│   └── shared/          # Shared constants, error codes, enums, OpenAPI/JSON schemas
├── database/
│   ├── migrations/      # Drizzle SQL migrations for Turso / libSQL
│   ├── schema/          # Drizzle schema documentation/exports
│   └── seeds/           # Dev/test seed scripts (never prod fake data)
├── docs/                # Deep-dive technical documentation
├── project-brain/       # Persistent engineering memory (MUST stay synchronized)
├── scripts/             # Repo automation, verification, release helpers
├── .github/workflows/   # CI (lint, test, build) & Release APK workflows
└── AGENTS.md
```

---

## Non-Negotiable Engineering Invariants

1. **Money in integer paise only.** Never use floats for INR amounts.
2. **Backend is the single source of truth.** Never connect Flutter directly to Turso/libSQL; never trust client clocks or client-side allocation math.
3. **One role per user per day.** Enforced by `UNIQUE(user_id, participation_date)` in `daily_participation`.
4. **One lender per collector per day.** Enforced by `daily_collector_lender_locks` (`PRIMARY KEY(collector_user_id, allocation_date)`). A collector may receive multiple *partial* allocations on the same day **only** from that same locked lender.
5. **Immutable ledger & history.** Never overwrite or delete historical `allocations`, `allocation_events`, `invitations`, `draw_results`, or `audit_logs`.
6. **Dual transfer confirmation.** An allocation transitions to `COMPLETED` only when **both** lender and collector confirm (distinct `confirming_user_id`s).
7. **Concurrency safety.** SQLite/libSQL lacks `SELECT ... FOR UPDATE`; use `BEGIN IMMEDIATE` transactions, conditional `UPDATE ... WHERE remaining_amount_paise >= ?`, `CHECK` constraints, unique constraints, and `idempotency_records`.
8. **Security.** Argon2id password hashing, refresh-token rotation with reuse detection, RBAC, no hardcoded production secrets, no PII/amounts in public FCM push payloads.
9. **Test-driven completion.** A feature is complete only when backend logic, DB constraints, API validation, mobile integration, and automated tests pass. Never fabricate test results.
10. **Keep project brain synchronized.** Update `project-brain/DEVELOPMENT_STATUS.md`, `NEXT_STEPS.md`, `CHANGELOG.md`, and `change-history.jsonl` after meaningful changes.

---

## Phased Execution Protocol

Development follows Phases 0 → 8:
- **Phase 0:** Discovery & Architecture (current)
- **Phase 1:** Foundation (monorepo, Fastify + Drizzle + Turso/libSQL, Flutter + M3 theme, Git, CI)
- **Phase 2:** Authentication & Admin Approval
- **Phase 3:** Daily Participation, Lender Availability, Collector Requests, Priority Editor
- **Phase 4:** Allocation, Fairness, Dynamic Cooldown, Daily Draw & Expiry Reassignment Engine
- **Phase 5:** Partial Distribution & Ad-Hoc Contributions
- **Phase 6:** Dual Transfer Confirmation, Disputes, FCM Push & Durable Background Jobs
- **Phase 7:** Concurrency, Security, Integration & UI Hardening
- **Phase 8:** Production Deployment, Signed APK & GitHub Release

---

## Git & Verification Discipline

- Never commit `.env`, signing keys, Firebase service accounts, or Turso auth tokens.
- Run `npm test` / typecheck (backend) and `flutter analyze && flutter test` (mobile) before committing.
- Use conventional commit prefixes (`feat:`, `fix:`, `test:`, `docs:`, `refactor:`, `build:`).
- Never force-push or run destructive git commands without explicit approval.

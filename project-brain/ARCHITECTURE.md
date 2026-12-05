# ARCHITECTURE.md — BatchBridge System Architecture

## 1. High-Level Topology

```text
+-----------------------------------+
|   Flutter Android App (Material3) |
|   - Riverpod + go_router + Dio    |
|   - FlutterSecureStorage (tokens) |
|   - FCM Client (push + deep link) |
+-----------------+-----------------+
                  | HTTPS REST (/api/v1/*)
                  | Bearer Access Token + Idempotency-Key
                  v
+-----------------------------------+
|  Fastify Backend (Node 22 + TS)   |
|  - Zod Validation + OpenAPI Docs  |
|  - Auth / RBAC / Rate Limiter     |
|  - Domain Modules + Fairness Eng. |
|  - Durable Job Worker (IST Clock) |
+---+---------------------------+---+
    |                           |
    | Drizzle ORM (@libsql)     | External Services
    v                           v
+-------------------+   +---------------------------+
|  Turso / libSQL   |   | Firebase Cloud Messaging  |
|  - Relational DB  |   | Transactional Email (SMTP)|
|  - BEGIN IMMEDIATE|   +---------------------------+
|  - Ledger + Audit |
+-------------------+
```

## 2. Backend Module Breakdown (`apps/backend/src/modules/`)

| Module | Responsibilities |
|---|---|
| `auth` | Registration, Argon2id hashing, email verification, login, refresh-token rotation + reuse detection, logout, password reset |
| `users` | Profile, approved directory search (name / employee ID), password change, device FCM token registration |
| `admin` | User approval/rejection, suspend/reactivate, role/permission management, overrides with mandatory reason, reconciliation, job monitoring |
| `participation` | Daily role reservation (`LENDER` / `COLLECTOR`), IST cutoff checks, role-switch guards |
| `availability` | Lender daily allowance offer declaration, modification/withdrawal before 17:00 IST, 17:00 freeze snapshot |
| `lenders` | Lender preferred collector priority list (CRUD + reorder), assignments view, remaining balance, contribution history |
| `collectors` | Daily collection requests (requested paise + Morning/Afternoon/Evening + notes), active offers, status |
| `draws` | 20:00 IST daily draw orchestration, eligibility evaluation, candidate snapshots, deterministic seed commitment, draw audit |
| `invitations` | Invitation lifecycle (`PENDING`, `ACCEPTED`, `DECLINED`, `EXPIRED`), 08:00 IST expiry + automatic reassignment |
| `allocations` | Atomic slot/partial reservation, `daily_collector_lender_locks` enforcement, immutable `allocation_events` ledger |
| `contributions` | Regular + ad-hoc contribution records, partial release schedule execution, atomic open-pool claims |
| `transfers` / `confirmations` | Dual confirmation (`LENDER_CONFIRMED`, `COLLECTOR_CONFIRMED`, `COMPLETED`), timeout detection |
| `disputes` | Dispute creation, admin investigation & resolution (`RESOLVED_COMPLETED` / `RESOLVED_CANCELLED`) |
| `notifications` | Persistent notification inbox, read/unread state, deduplication, non-sensitive FCM dispatch + retries |
| `history` | Paginated user contribution/collection timelines and ledger summaries |
| `settings` | Dynamic `system_settings` (allowance cap, cutoffs, release windows, max reassignments, fallback policy) |
| `health` | Liveness (`/health/live`) and readiness (`/health/ready` verifying DB connectivity + IST clock) |

## 3. Mobile Architecture (`apps/mobile/lib/`)

- **Pattern:** Feature-first clean modular architecture (`core/`, `shared/`, `features/*`).
- **State Management:** `flutter_riverpod` (typed async state, invalidation on push/refresh, zero business math on client).
- **Navigation:** `go_router` with auth/status guards (`PENDING` -> Pending Approval screen, unverified -> Email Verification, `ADMIN` -> Admin Shell).
- **Networking:** `dio` with auth interceptor (single-flight refresh token rotation on 401), idempotency key interceptor for mutations, and standardized API error mapping.
- **Storage:** `flutter_secure_storage` for access/refresh tokens; no financial or admin cache stored unencrypted.

## 4. Concurrency & Consistency Strategy (libSQL / SQLite)

Turso / libSQL does not provide `SELECT ... FOR UPDATE`. To guarantee zero double allocations, zero negative balances, and atomic claims:
1. All mutating allocation/claim/confirmation workflows execute inside `BEGIN IMMEDIATE` transactions.
2. Balance deductions use conditional updates:
   `UPDATE lender_availability SET remaining_amount_paise = remaining_amount_paise - ? WHERE id = ? AND remaining_amount_paise >= ? AND status IN ('FROZEN', 'PARTIALLY_ALLOCATED')`
   and verify `rowsAffected === 1`.
3. Collector single-lender-per-day exclusivity is enforced at the database layer via `daily_collector_lender_locks` (`PRIMARY KEY(collector_user_id, allocation_date)`).
4. Client retries on `accept`, `claim`, `confirm`, and `ad-hoc` endpoints use `Idempotency-Key` backed by `idempotency_records`.

## 5. Durable Scheduling Architecture (`Asia/Kolkata`)

- All schedules compute target `YYYY-MM-DD` dates using `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })`.
- On startup and periodic tick (e.g., every 30s), the scheduler ensures expected daily jobs exist in `background_jobs` (keyed uniquely by `job_key`) and claims due `PENDING` jobs atomically via lease (`locked_by`, `locked_until`).
- Missed jobs after downtime (e.g., server restarted at 20:05 after missing 20:00 draw) are automatically detected and executed idempotently.
- Failed jobs retry with exponential backoff up to `max_attempts`, then surface in Admin Job Monitoring + alert admins.

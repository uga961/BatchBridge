# DECISIONS.md — Architectural & Business Decisions

## Confirmed Decisions

| ID | Date | Area | Decision | Rationale |
|---|---|---|---|---|
| DEC-001 | 2026-12-05 | Database | Use Turso / libSQL with Drizzle ORM and `BEGIN IMMEDIATE` write transactions + conditional balance updates (`WHERE remaining_amount_paise >= ?`). | libSQL/SQLite does not support `SELECT ... FOR UPDATE`; `BEGIN IMMEDIATE` + conditional SQL prevents race conditions and negative balances. |
| DEC-002 | 2026-12-05 | Money | Store all INR amounts in integer paise (`₹200 = 20000`). | Eliminates floating-point rounding errors across partial splits and ledger reconciliation. |
| DEC-003 | 2026-12-05 | Exclusivity | Enforce 1-lender-per-collector-per-day via dedicated `daily_collector_lender_locks` table (`PK(collector_user_id, allocation_date)`). | Supports Scenario 6: blocks Lender B from a collector already locked to Lender A on date `D`, while still allowing multiple partial rows in `allocations` from Lender A. |
| DEC-004 | 2026-12-05 | Confirmations | Enforce `UNIQUE(allocation_id, party_role)` and `UNIQUE(allocation_id, confirming_user_id)` on `transfer_confirmations`. | Guarantees neither party can confirm twice nor confirm on behalf of the counterparty. |
| DEC-005 | 2026-12-05 | Auth | Argon2id password hashing + 15-min JWT access tokens + rotating opaque SHA-256-hashed refresh tokens with token-family reuse revocation. | Meets security constraints and detects stolen refresh token replay immediately. |
| DEC-006 | 2026-12-05 | Timezone | All business dates and cutoffs use backend `Asia/Kolkata` time; device clocks are ignored. | Prevents client clock manipulation around 17:00 freeze, 20:00 draw, and 08:00 expiry. |
| DEC-007 | 2026-12-05 | Operating Days | System operates strictly on weekdays (`Monday–Friday` IST). Saturday/Sunday are non-operating days; Monday's cutoff/draw runs on previous operating day (`Friday` 17:00/20:00 IST, configurable via `monday_cutoff_mode`). | Confirmed by user ("application works on weekdays only, like monday - friday"). |
| DEC-008 | 2026-12-05 | Lender Calendar | Lenders can declare a calendar date range (`lender_schedules`: `start_date` to `end_date`) that reserves `LENDER` role & availability across all operating weekdays in range. | Confirmed by user ("let the lender set his lending role till a specific date using a calendar"). |
| DEC-009 | 2026-12-05 | Collector Rejection | Collectors can decline/reject incoming invitations (releasing lock & triggering reassignment) and withdraw open collection requests. | Confirmed by user ("let the collector reject the request, if they dont want"). |
| DEC-010 | 2026-12-05 | Architecture Defaults | Approved recommended defaults for `OPEN-001`–`OPEN-007` (configurable via `system_settings`) and local Flutter SDK installation. | User approved proceeding with Phase 1+ and installing missing tools. |

## Pending User Decisions (Phase 0 Approval Gate)

| ID | Question | Options / Recommendation | Impact |
|---|---|---|---|
| OPEN-001 | Partial remaining balance release trigger & offer model | **Option A (Recommended):** Initial invitation matches collector's `requested_amount_paise` (e.g., ₹130) and holds remaining ₹70 until configurable slot release time (e.g., Morning 09:00 / Afternoon 13:00 / Evening 17:00) + initial transfer accepted/confirmed, then releases via priority-windowed or first-valid atomic claim. **Option B:** Release immediately upon acceptance. | Affects Scenario 5 timing & ledger flow. |
| OPEN-002 | Partial redistribution mode (open pool vs targeted) | **Option A (Recommended):** Priority-first targeted invitation if preferred collector available, else open atomic claim to eligible general pool (`POST /allocations/partial/:id/claim`). **Option B:** Broadcast offer to all eligible collectors immediately. | Aligns Scenario 5 (priority) & Scenario 8 (concurrent claims). |
| OPEN-003 | Cooldown exhaustion policy (Scenario 10) | **Option A (Recommended):** Strict no-assignment (`PRESERVE_AND_ALERT`) — preserve lender balance, alert admin, zero forced allocations. **Option B:** Progressive cooldown relaxation (oldest collector first) with admin alert. | Directly impacts fairness guarantee in Scenario 10. |
| OPEN-004 | Reassigned invitation TTL & max reassignment count | **Recommended:** 2-hour acceptance TTL (or until 14:00 IST cutoff) and `max_reassignments_per_slot = 3` (admin configurable). | Prevents infinite reassignment loops after 08:00 expiry. |
| OPEN-005 | Unresolved transfer confirmation blocking & dispute SLA | **Recommended:** Flag overdue after `12h` past allocation day end (12:00 IST next day); optionally block collector with an open `DISPUTED` / overdue confirmation from next draw (configurable). | Balances fairness vs operational friction. |
| OPEN-006 | Collector request cutoff & pre-5PM role switching | **Recommended:** Collectors can submit/edit requests until `19:30 IST` on `D-1` (30 mins before 20:00 draw); users can switch `LENDER <-> COLLECTOR` before `17:00 IST` on `D-1` only after withdrawing open availability/request. | Defines exact UX around 17:00 and 20:00 deadlines. |
| OPEN-007 | Ad-hoc contribution date & cutoff rules | **Recommended:** Allowed for same-day `D` (up to `20:00 IST`) or `D+1`, provided user has no `COLLECTOR` role on that date and is not conflicting with an active `RUNNING` draw. | Ensures Section 14 isolation. |
| OPEN-008 | Local Flutter SDK & external service providers | Confirm whether to install Flutter/Android SDK locally on this machine (or rely on GitHub Actions CI for Flutter builds while developing backend first), and confirm transactional email provider (SMTP/Resend/Brevo) & Firebase project setup timeline. | Affects Phase 1 local verification workflow. |

# ALLOCATION_ENGINE.md — Matching, Fairness & Cooldown Design

## 1. Eligibility Filter (Applied Before Priority & General Selection)

For allocation date `D`, a user `U` is an eligible collector for lender `L` (`lender_user_id`) iff ALL hold:
1. `U.status == 'APPROVED'` and `U.email_verified_at IS NOT NULL`.
2. `U != L` (cannot allocate to oneself).
3. `U` has an active `COLLECTOR` role on `D` (`daily_participation.role == 'COLLECTOR'`) and an open `collection_requests` row for `D` with `remaining_request_paise = requested_amount_paise - allocated_amount_paise > 0`.
4. `U` is NOT locked to another lender on `D`: either no row exists in `daily_collector_lender_locks` for `(U, D)`, OR (for partial redistribution only) `lock.lender_user_id == L` and partial-same-lender rules allow it.
5. `U` is NOT in cooldown (`D >= cooldown_until_date` based on `U`'s latest `COMPLETED` allocation and dynamic cooldown calculation).
6. `U` has NO unresolved/disputed blocking allocation (configurable policy; e.g., pending confirmation from prior day or open dispute).
7. `U` has not already declined/expired an invitation from `L` for the same slot/draw attempt.

## 2. Dynamic Cooldown Formula

Before each draw for date `D`:
- `E` = count of collectors meeting structural eligibility (approved, `COLLECTOR` role + open request on `D`, no other-lender lock, no blocking unresolved allocation).
- `S` = total initial lender slots on `D` (count of frozen `lender_availability` rows with `remaining_amount_paise > 0`).
- If `S > 0` and `E > 0`:
  - `rotation_cycle = ceil(E / S)`
  - `cooldown_days = max(0, rotation_cycle - 1)`
- For each candidate collector `C`:
  - Look up `last_completed_date` = most recent `allocation_date` where `C` had an allocation reaching `COMPLETED` (never counting `DECLINED`, `EXPIRED`, or unaccepted `INVITED`).
  - If `last_completed_date` exists: `cooldown_until_date = addDays(last_completed_date, cooldown_days + 1)` (i.e., `days_since = diffDays(D, last_completed_date)`; in cooldown if `days_since <= cooldown_days`).
  - Record snapshot in `cooldown_history` for auditability.
- **Zero-eligible-after-cooldown edge case (Scenario 10):**
  - Do NOT silently violate cooldown or force an invalid assignment.
  - Record `UNASSIGNED` reason in `draw_results`, preserve lender funds per `system_settings.cooldown_exhausted_policy` (default: `PRESERVE_AND_ALERT`), and notify administrators.

## 3. Fairness Scoring

Among eligible collectors, fairness prioritizes collectors who have received fewer completed transfers and waited longer:
1. Primary sort key: `completed_collections_rolling_count` (ascending — fewer completed collections in lookback window / all-time first).
2. Secondary sort key: `days_since_last_completed` (descending — waited longest / never collected first).
3. Tertiary sort key: `unfulfilled_valid_participations_count` (descending — collectors who participated & stayed available without receiving get slight priority boost, without penalizing for declined/expired invitations unless configured).
4. Tie-breaker: Cryptographically secure PRNG (`crypto.randomBytes` / HMAC-SHA256 seeded from CSPRNG draw seed stored encrypted/committed in `draw_sessions`) to produce a uniform permutation across tied candidates.

## 4. Priority-First Matching Sequence (Per Lender Slot)

To prevent starvation or bias when multiple lenders exist, lender processing order is shuffled using the draw's CSPRNG seed (while recording `slot_order` in `draw_results`).

For each lender `L` with `remaining_amount_paise > 0`:
1. **Load frozen priority snapshot** (`lender_availability.priority_snapshot_json` captured at 17:00 IST).
2. **Group by `rank_order` ascending:**
   - Within rank `r`, filter candidates passing Eligibility (§1).
   - If 1 candidate passes -> select them.
   - If >1 candidates share rank `r` -> select top by Fairness Score + CSPRNG tie-break.
   - If 0 candidates pass -> advance to rank `r + 1`.
3. **General Fallback:**
   - If no preferred collector in `L`'s priority list is eligible, evaluate all remaining eligible collectors for `D` using Fairness Score + CSPRNG tie-break.
4. **Atomic Reservation:**
   - Inside `BEGIN IMMEDIATE`:
     - `allocated_paise = min(L.remaining_amount_paise, C.remaining_request_paise)`
     - Insert/verify `daily_collector_lender_locks(C, D, L)`
     - Decrement `L.remaining_amount_paise` conditionally (`WHERE remaining_amount_paise >= allocated_paise`)
     - Increment `C.allocated_amount_paise` conditionally (`WHERE requested_amount_paise - allocated_amount_paise >= allocated_paise`)
     - Create `allocations` (`INVITED`), `invitations` (`PENDING`, `expires_at = D 08:00:00 IST`), `draw_results`, and `allocation_events` ledger entry.

## 5. Expiry & Reassignment (08:00 IST on Day `D`)

1. Find all `REGULAR_DRAW` / `REASSIGNMENT` invitations for `D` with `status = 'PENDING'` and `expires_at <= now`.
2. For each expired invitation atomically:
   - Mark invitation `EXPIRED`.
   - Mark allocation `EXPIRED` and append ledger `INVITATION_EXPIRED`.
   - Restore `allocated_paise` to `lender_availability.remaining_amount_paise` and restore `collection_requests.allocated_amount_paise`.
   - Release `daily_collector_lender_locks` row if collector has no other active allocations with that lender on `D`.
   - Check `reassignment_count < system_settings.max_reassignments_per_slot` (default `3`).
   - If under limit: re-run Priority + Fairness selection excluding collectors who already declined/expired for this lender on `D`. If found, reserve atomically & send new invitation (`attempt_number + 1`); if none found, mark slot unallocated & alert admin.

## 6. Partial Amount Distribution & Concurrent Claim Safety

- After initial allocation of ₹130 from Lender A's ₹200 (leaving ₹70):
  - `remaining_amount_paise = 7000` stays in `lender_availability` (`PARTIALLY_ALLOCATED`).
  - Release happens only after the configured release schedule (e.g., after the initial allocation's `preferred_time` window/transfer or at configured slot release time in `system_settings`).
  - Eligible collectors (not locked to another lender on `D`, cooldown OK, remaining request > 0) receive partial offer notifications (priority tier first if configured, then general eligible).
  - Claims hit `POST /api/v1/allocations/partial/:contributionId/claim` with `Idempotency-Key`, executing `BEGIN IMMEDIATE` + conditional decrement (`remaining_amount_paise >= claim_paise`) + `daily_collector_lender_locks` check, guaranteeing strictly one winner among simultaneous claims (Scenario 8).

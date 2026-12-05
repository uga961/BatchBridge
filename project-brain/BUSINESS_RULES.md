# BUSINESS_RULES.md — Confirmed BatchBridge Business Rules

1. **Product Scope:** BatchBridge coordinates voluntary sharing of daily ₹200 (20000 paise) company allowance. It never holds money and never assumes a transfer happened without confirmation.
2. **Monetary Precision:** All amounts are stored and computed in integer paise (`₹1 = 100 paise`, `₹200 = 20000 paise`). Default max daily allowance is `20000` paise (configurable via `system_settings`).
3. **Authoritative Timezone:** All dates, deadlines, and job schedules run on backend `Asia/Kolkata` time (`IST`). Mobile device clocks are never trusted.
4. **Account Lifecycle:**
   - Required registration fields: Full name, Email (`UNIQUE`), Employee ID (`UNIQUE`), Password, Confirm Password.
   - New accounts begin in `PENDING` status and require both email verification and administrator approval (`APPROVED`) before participating.
   - Statuses: `PENDING`, `APPROVED`, `REJECTED`, `SUSPENDED`, `DISABLED`.
   - Self-approval is strictly prohibited.
5. **One Role Per User Per Day:**
   - A user may participate as `LENDER` or `COLLECTOR` on a given `participation_date`, never both.
   - Enforced at the DB level (`UNIQUE(user_id, participation_date)`).
   - Role switching is forbidden after cutoffs, after being locked into an allocation, or to bypass cooldown/fairness rules.
6. **Weekdays-Only Operating Schedule (`Monday–Friday` IST):**
   - Allocation & participation dates (`participation_date`, `allocation_date`, `draw_date`) are strictly **Monday through Friday** (`Asia/Kolkata`). Saturdays and Sundays are non-operating days (`NON_OPERATING_DAY`).
   - For Tuesday–Friday (`D`), availability freeze (`17:00 IST`) and daily draw (`20:00 IST`) execute on `D-1` (Monday–Thursday).
   - For Monday (`D = Monday`), freeze and draw run on the previous operating day (`Friday` at `17:00`/`20:00 IST`, configurable to `Sunday` via `system_settings.monday_cutoff_mode`).
7. **Lender Calendar Range Availability ("Lend Until Date"):**
   - Lenders may declare single-day availability OR select an end date via a calendar (`start_date` through `end_date` / `lend_until_date`) via `lender_schedules`.
   - The backend automatically reserves `LENDER` role + `lender_availability` across every operating weekday (`Mon–Fri`) in the selected range, skipping non-operating weekends and flagging/skipping any already-frozen dates or `COLLECTOR` role conflicts.
   - Lenders may modify or cancel future unfrozen days in their schedule before each day's `17:00 IST` freeze.
8. **Collector Rejection & Withdrawal:**
   - Collectors can **decline/reject** any received invitation (`POST /api/v1/invitations/:id/decline`) with an optional reason; this releases the reservation, preserves invitation history, does not penalize cooldown, and triggers immediate reassignment.
   - Collectors can also **withdraw/cancel** their own open collection request before acceptance (`DELETE /api/v1/collectors/requests/:date`).
9. **One Lender Per Collector Per Day:**
   - A collector can receive allocations from at most one lender on any `allocation_date`.
   - Partial allocations for a collector on the same day are allowed **only** from that same already-assigned lender.
   - Enforced via `daily_collector_lender_locks` (`PRIMARY KEY(collector_user_id, allocation_date)`).
10. **Daily Schedule (`Asia/Kolkata`):**
   - **Previous operating day, 17:00 IST:** Lender availability cutoff. Availability, declared amounts, and priority snapshots freeze. Ordinary lender edits blocked after 17:00; admin edits require reason + audit log.
   - **Previous operating day, 20:00 IST:** Daily draw executes idempotently for next operating weekday `D`. Invitations dispatched.
   - **D, 08:00 IST:** Unaccepted draw invitations expire (`EXPIRED`), reservations release, and automatic reassignment runs up to the configured max reassignment limit.
   - **D, configured slot times:** Remaining partial balances release for Morning / Afternoon / Evening windows.
11. **Matching Policy (Priority First, Then Fair Random):**
   - Evaluate lender's configured preferred collectors in rank order (filtering out ineligible/unavailable/wrong-role/already-assigned/in-cooldown/unresolved-allocation candidates).
   - If tied priority ranks exist, apply fairness scoring + CSPRNG tie-breaking.
   - If no preferred candidate is eligible, fall back to the general eligible collector population using fairness scoring + CSPRNG tie-breaking.
   - Priority never overrides role, cooldown, or one-lender-per-collector rules.
12. **Dynamic Fairness & Cooldown:**
   - Cooldown is recalculated dynamically before each draw:
     `rotation_cycle = ceil(eligible_collectors / daily_allocation_capacity)`
     `initial_cooldown_days = max(0, rotation_cycle - 1)`
   - Only `COMPLETED` (mutually confirmed) transfers count toward primary collection history / cooldown triggers — declined, expired, or unaccepted invitations do not penalize a collector as having collected.
   - If cooldown excludes all collectors, no invalid or forced allocation occurs by default; the configured fallback policy runs and admins are alerted.
13. **Partial Distribution:**
    - If Lender A offers ₹200 and Collector X takes ₹130 (e.g., Afternoon), remaining ₹70 stays reserved in Lender A's balance until the configured release time, then becomes available to eligible collectors (priority -> fairness, atomic claim, never exceeding collector's remaining request or lender's remaining balance).
14. **Ad-Hoc Contributions:**
    - Voluntary outside regular draw; must still obey weekdays-only, one-role-per-day, one-lender-per-collector-per-day, and cooldown rules without interfering with an active draw.
15. **Dual Transfer Confirmation:**
    - Allocation status flow: `DRAWN -> INVITED -> ACCEPTED -> TRANSFER_PENDING -> (LENDER_CONFIRMED | COLLECTOR_CONFIRMED) -> COMPLETED`.
    - `COMPLETED` requires confirmation from **both** distinct parties (`UNIQUE(allocation_id, party_role)` + `UNIQUE(allocation_id, confirming_user_id)`).
    - Disagreements or overdue confirmations raise a dispute (`DISPUTED`) and alert admins.

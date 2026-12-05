# Fairness, Cooldown & Matching Algorithms

Implemented in `apps/backend/src/algorithms/fairness.ts` and `apps/backend/src/modules/draws/draw-engine.service.ts`.

1. **Dynamic Cooldown:**
   - `rotationCycle = Math.ceil(eligibleCollectorsCount / dailySlotsCount)`
   - `cooldownDays = Math.max(0, rotationCycle - 1)`
   - Computed dynamically before every draw/reassignment. Only `COMPLETED` allocations count toward `lastCompletedAllocationDate`.
2. **Fairness Ordering:**
   - `completedCollectionsCount` ascending (fewest completed transfers first)
   - `daysSinceLastCompleted` descending (never collected / waited longest first)
   - `unfulfilledParticipationsCount` descending
   - CSPRNG HMAC-SHA256 tie-breaker derived from the draw session's 32-byte random seed
3. **Priority-First Matching:**
   - Evaluates lender's frozen `prioritySnapshotJson` by `rankOrder` ascending, filtering ineligible/cooldown/locked candidates, breaking ties within rank via fairness + CSPRNG, then falling back to the general eligible pool.
4. **Cooldown Exhaustion Policy:**
   - Default `PRESERVE_AND_ALERT`: preserves lender balances, records `UNASSIGNED` in `draw_results`, and notifies all active admins.

import crypto from 'node:crypto';
import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import {
  DEFAULT_PARTIAL_RELEASE_WINDOWS,
  ERROR_CODES,
  MIN_CONTRIBUTION_PAISE,
  isOperatingWeekday,
  istDateTimeToUtc,
  type PreferredTime,
} from '@batchbridge/shared';
import {
  computeDynamicCooldown,
  evaluateCollectorCooldownAndFairness,
} from '../../algorithms/fairness.js';
import { withImmediateTransaction, type DbContext } from '../../database/client.js';
import {
  allocationEvents,
  allocations,
  collectionRequests,
  contributionRecords,
  dailyCollectorLenderLocks,
  lenderAvailability,
  systemSettings,
  users,
} from '../../database/schema.js';
import { AppError } from '../../middleware/error-handler.js';
import {
  checkIdempotency,
  saveIdempotencyResult,
} from '../../services/idempotency.service.js';
import { createNotification } from '../../services/notification.service.js';
import type { Clock } from '../../services/settings.service.js';
import { loadCollectorFairnessStats } from '../draws/draw-engine.service.js';

export function createPartialService(dbCtx: DbContext, clock: Clock) {
  async function loadReleaseWindows(): Promise<Record<PreferredTime, string>> {
    const rows = await dbCtx.db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, 'partial_release_windows_ist'))
      .limit(1);
    if (!rows[0]) return { ...DEFAULT_PARTIAL_RELEASE_WINDOWS };
    try {
      return JSON.parse(rows[0].valueJson) as Record<PreferredTime, string>;
    } catch {
      return { ...DEFAULT_PARTIAL_RELEASE_WINDOWS };
    }
  }

  /**
   * Determines if a lender availability's remaining partial balance is released for claims.
   * Released once initial allocation's preferredTime window release time has passed (or initial transfer completed).
   */
  async function isPartialBalanceReleased(
    targetDate: string,
    lenderAvailabilityId: string,
    now: Date,
  ): Promise<boolean> {
    const existingAllocs = await dbCtx.db
      .select({
        status: allocations.status,
        preferredTime: allocations.preferredTime,
      })
      .from(allocations)
      .where(eq(allocations.lenderAvailabilityId, lenderAvailabilityId));

    if (existingAllocs.length === 0) {
      return true;
    }

    // If any prior allocation on this availability is already COMPLETED, remaining funds are released
    if (existingAllocs.some((a) => a.status === 'COMPLETED')) {
      return true;
    }

    const windows = await loadReleaseWindows();
    // Check if the latest/primary allocation's preferredTime window release time has arrived
    for (const alloc of existingAllocs) {
      if (
        alloc.status === 'DECLINED' ||
        alloc.status === 'EXPIRED' ||
        alloc.status === 'CANCELLED'
      ) {
        continue;
      }
      const pref = alloc.preferredTime as PreferredTime;
      const releaseHhMm = windows[pref] ?? DEFAULT_PARTIAL_RELEASE_WINDOWS.AFTERNOON;
      const releaseUtc = istDateTimeToUtc(targetDate, releaseHhMm);
      if (now.getTime() < releaseUtc.getTime()) {
        return false;
      }
    }

    return true;
  }

  async function releasePartialForWindow(targetDate: string, windowName: PreferredTime) {
    if (!isOperatingWeekday(targetDate)) {
      return { targetDate, windowName, notifiedCollectors: 0 };
    }
    const now = clock.now();
    const partialAvails = await dbCtx.db
      .select()
      .from(lenderAvailability)
      .where(
        and(
          eq(lenderAvailability.participationDate, targetDate),
          eq(lenderAvailability.status, 'PARTIALLY_ALLOCATED'),
          gt(lenderAvailability.remainingAmountPaise, 0),
        ),
      );

    let notifiedCollectors = 0;
    for (const avail of partialAvails) {
      const released = await isPartialBalanceReleased(targetDate, avail.id, now);
      if (!released) continue;

      const openReqs = await dbCtx.db
        .select({ collectorUserId: collectionRequests.collectorUserId })
        .from(collectionRequests)
        .where(
          and(
            eq(collectionRequests.participationDate, targetDate),
            inArray(collectionRequests.status, ['OPEN', 'PARTIALLY_FULFILLED']),
          ),
        );

      for (const req of openReqs) {
        if (req.collectorUserId === avail.userId) continue;
        await createNotification(dbCtx.db, {
          userId: req.collectorUserId,
          eventType: 'PARTIAL_BALANCE_RELEASED',
          title: 'Partial balance available',
          body: `Remaining ${windowName.toLowerCase()} partial allowance is now open to claim for ${targetDate}.`,
          deepLink: `/collector/offers/${targetDate}`,
          dedupeKey: `partial-rel:${avail.id}:${windowName}:${req.collectorUserId}`,
        });
        notifiedCollectors += 1;
      }
    }

    return { targetDate, windowName, notifiedCollectors };
  }

  async function listAvailableOffers(userId: string, targetDate: string) {
    const now = clock.now();
    const partialAvails = await dbCtx.db
      .select({
        availabilityId: lenderAvailability.id,
        lenderUserId: lenderAvailability.userId,
        lenderEmployeeId: users.employeeId,
        lenderFullName: users.fullName,
        participationDate: lenderAvailability.participationDate,
        remainingAmountPaise: lenderAvailability.remainingAmountPaise,
        status: lenderAvailability.status,
      })
      .from(lenderAvailability)
      .innerJoin(users, eq(lenderAvailability.userId, users.id))
      .where(
        and(
          eq(lenderAvailability.participationDate, targetDate),
          inArray(lenderAvailability.status, ['PARTIALLY_ALLOCATED', 'FROZEN']),
          gt(lenderAvailability.remainingAmountPaise, 0),
        ),
      );

    const lockRows = await dbCtx.db
      .select()
      .from(dailyCollectorLenderLocks)
      .where(
        and(
          eq(dailyCollectorLenderLocks.collectorUserId, userId),
          eq(dailyCollectorLenderLocks.allocationDate, targetDate),
        ),
      )
      .limit(1);
    const lock = lockRows[0];

    const offers = [];
    for (const avail of partialAvails) {
      if (avail.lenderUserId === userId) continue;
      if (lock && lock.lenderUserId !== avail.lenderUserId) continue;
      const released = await isPartialBalanceReleased(
        targetDate,
        avail.availabilityId,
        now,
      );
      if (released) {
        offers.push(avail);
      }
    }
    return offers;
  }

  /**
   * Atomically claims remaining partial balance from a lender availability.
   * Uses BEGIN IMMEDIATE + conditional balance decrement + daily_collector_lender_locks.
   */
  async function claimPartialOffer(
    userId: string,
    availabilityId: string,
    input: { claimAmountPaise?: number; idempotencyKey?: string },
  ) {
    const now = clock.now();
    const nowIso = now.toISOString();

    return withImmediateTransaction(dbCtx, async (tx) => {
      if (input.idempotencyKey) {
        const hit = await checkIdempotency(tx, {
          key: input.idempotencyKey,
          operation: `PARTIAL_CLAIM:${availabilityId}`,
          userId,
          requestPayload: { claimAmountPaise: input.claimAmountPaise ?? null },
        });
        if (hit.hit) {
          return hit.body as Record<string, unknown>;
        }
      }

      const availRows = await tx
        .select()
        .from(lenderAvailability)
        .where(eq(lenderAvailability.id, availabilityId))
        .limit(1);
      const avail = availRows[0];
      if (!avail) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Lender availability not found');
      }
      if (avail.userId === userId) {
        throw new AppError(
          403,
          ERROR_CODES.FORBIDDEN,
          'Lender cannot claim their own contribution',
        );
      }
      if (
        (avail.status !== 'PARTIALLY_ALLOCATED' && avail.status !== 'FROZEN') ||
        avail.remainingAmountPaise <= 0
      ) {
        throw new AppError(
          409,
          ERROR_CODES.INSUFFICIENT_BALANCE,
          'No remaining balance available to claim',
        );
      }

      // Check release schedule using transaction-safe check on existing allocations
      const existingAllocs = await tx
        .select({
          status: allocations.status,
          preferredTime: allocations.preferredTime,
        })
        .from(allocations)
        .where(eq(allocations.lenderAvailabilityId, availabilityId));

      const hasCompleted = existingAllocs.some((a) => a.status === 'COMPLETED');
      if (!hasCompleted && existingAllocs.length > 0) {
        const windows = await loadReleaseWindows();
        for (const alloc of existingAllocs) {
          if (
            alloc.status === 'DECLINED' ||
            alloc.status === 'EXPIRED' ||
            alloc.status === 'CANCELLED'
          ) {
            continue;
          }
          const releaseHhMm =
            windows[alloc.preferredTime as PreferredTime] ??
            DEFAULT_PARTIAL_RELEASE_WINDOWS.AFTERNOON;
          const releaseUtc = istDateTimeToUtc(avail.participationDate, releaseHhMm);
          if (now.getTime() < releaseUtc.getTime()) {
            throw new AppError(
              409,
              ERROR_CODES.PAST_DEADLINE,
              'Partial balance is not released yet for this window',
            );
          }
        }
      }

      // Verify collector has an open request on that date
      const reqRows = await tx
        .select()
        .from(collectionRequests)
        .where(
          and(
            eq(collectionRequests.collectorUserId, userId),
            eq(collectionRequests.participationDate, avail.participationDate),
          ),
        )
        .limit(1);
      const req = reqRows[0];
      if (!req || req.status === 'WITHDRAWN' || req.status === 'EXPIRED') {
        throw new AppError(
          409,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          'Active collector request required on that date before claiming',
        );
      }

      const remainingRequest = req.requestedAmountPaise - req.allocatedAmountPaise;
      if (remainingRequest <= 0) {
        throw new AppError(
          409,
          ERROR_CODES.CONFLICT,
          'Collector request is already fully allocated',
        );
      }

      // Enforce one-lender-per-collector-per-day (same lender partial OK; different lender rejected!)
      const lockRows = await tx
        .select()
        .from(dailyCollectorLenderLocks)
        .where(
          and(
            eq(dailyCollectorLenderLocks.collectorUserId, userId),
            eq(dailyCollectorLenderLocks.allocationDate, avail.participationDate),
          ),
        )
        .limit(1);
      const lock = lockRows[0];
      if (lock && lock.lenderUserId !== avail.userId) {
        throw new AppError(
          409,
          ERROR_CODES.COLLECTOR_ALREADY_LOCKED,
          'Collector is already assigned to another lender on this date',
        );
      }

      // Enforce dynamic cooldown unless already locked to this same lender today
      if (!lock) {
        const statsMap = await loadCollectorFairnessStats(tx, [userId]);
        const stat = statsMap.get(userId);
        if (stat && stat.lastCompletedAllocationDate) {
          const allOpen = await tx
            .select({ id: collectionRequests.id })
            .from(collectionRequests)
            .where(eq(collectionRequests.participationDate, avail.participationDate));
          const allSlots = await tx
            .select({ id: lenderAvailability.id })
            .from(lenderAvailability)
            .where(eq(lenderAvailability.participationDate, avail.participationDate));
          const cd = computeDynamicCooldown(allOpen.length, Math.max(1, allSlots.length));
          const scored = evaluateCollectorCooldownAndFairness(
            stat,
            avail.participationDate,
            cd.cooldownDays,
          );
          if (scored.isInCooldown) {
            throw new AppError(
              409,
              ERROR_CODES.COOLDOWN_ACTIVE,
              `Collector is in dynamic cooldown until ${scored.cooldownUntilDate}`,
            );
          }
        }
      }

      const claimPaise =
        input.claimAmountPaise ?? Math.min(avail.remainingAmountPaise, remainingRequest);
      if (
        !Number.isInteger(claimPaise) ||
        claimPaise < MIN_CONTRIBUTION_PAISE ||
        claimPaise > avail.remainingAmountPaise ||
        claimPaise > remainingRequest
      ) {
        throw new AppError(
          409,
          ERROR_CODES.INSUFFICIENT_BALANCE,
          `Requested claim (${claimPaise} paise) exceeds available balance (${avail.remainingAmountPaise} paise) or remaining need (${remainingRequest} paise)`,
        );
      }

      const newAvailRemaining = avail.remainingAmountPaise - claimPaise;
      const newAvailStatus =
        newAvailRemaining === 0 ? 'FULLY_ALLOCATED' : 'PARTIALLY_ALLOCATED';

      // Conditional balance update (prevents negative balance & race conditions)
      const availUpdate = await tx
        .update(lenderAvailability)
        .set({
          remainingAmountPaise: sql`${lenderAvailability.remainingAmountPaise} - ${claimPaise}`,
          status: newAvailStatus,
          updatedAt: nowIso,
        })
        .where(
          and(
            eq(lenderAvailability.id, avail.id),
            sql`${lenderAvailability.remainingAmountPaise} >= ${claimPaise}`,
          ),
        );
      if (availUpdate.rowsAffected !== 1) {
        throw new AppError(
          409,
          ERROR_CODES.INSUFFICIENT_BALANCE,
          'Partial balance already claimed concurrently',
        );
      }

      const newReqAllocated = req.allocatedAmountPaise + claimPaise;
      const newReqStatus =
        newReqAllocated >= req.requestedAmountPaise ? 'MATCHED' : 'PARTIALLY_FULFILLED';
      const reqUpdate = await tx
        .update(collectionRequests)
        .set({
          allocatedAmountPaise: sql`${collectionRequests.allocatedAmountPaise} + ${claimPaise}`,
          status: newReqStatus,
          updatedAt: nowIso,
        })
        .where(
          and(
            eq(collectionRequests.id, req.id),
            sql`${collectionRequests.requestedAmountPaise} - ${collectionRequests.allocatedAmountPaise} >= ${claimPaise}`,
          ),
        );
      if (reqUpdate.rowsAffected !== 1) {
        throw new AppError(
          409,
          ERROR_CODES.CONFLICT,
          'Collector request remaining capacity changed concurrently',
        );
      }

      if (!lock) {
        await tx.insert(dailyCollectorLenderLocks).values({
          collectorUserId: userId,
          allocationDate: avail.participationDate,
          lenderUserId: avail.userId,
          activeAllocationCount: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      } else {
        await tx
          .update(dailyCollectorLenderLocks)
          .set({
            activeAllocationCount: sql`${dailyCollectorLenderLocks.activeAllocationCount} + 1`,
            updatedAt: nowIso,
          })
          .where(
            and(
              eq(dailyCollectorLenderLocks.collectorUserId, userId),
              eq(dailyCollectorLenderLocks.allocationDate, avail.participationDate),
            ),
          );
      }

      const allocationId = crypto.randomUUID();
      await tx.insert(allocations).values({
        id: allocationId,
        allocationDate: avail.participationDate,
        sourceType: 'PARTIAL_RELEASE',
        lenderUserId: avail.userId,
        collectorUserId: userId,
        lenderAvailabilityId: avail.id,
        collectionRequestId: req.id,
        offeredAmountPaise: claimPaise,
        acceptedAmountPaise: claimPaise,
        status: 'TRANSFER_PENDING',
        preferredTime: req.preferredTime,
        releaseWindow: req.preferredTime,
        reassignmentCount: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      await tx.insert(allocationEvents).values({
        id: crypto.randomUUID(),
        allocationId,
        lenderUserId: avail.userId,
        collectorUserId: userId,
        allocationDate: avail.participationDate,
        eventType: 'PARTIAL_CLAIMED',
        amountPaise: claimPaise,
        currency: 'INR',
        previousBalancePaise: avail.remainingAmountPaise,
        newBalancePaise: newAvailRemaining,
        confirmationStatus: 'TRANSFER_PENDING',
        initiatingUserId: userId,
        metadataJson: JSON.stringify({ availabilityId: avail.id }),
        createdAt: nowIso,
      });

      await tx
        .update(contributionRecords)
        .set({
          totalAllocatedPaise: sql`${contributionRecords.totalAllocatedPaise} + ${claimPaise}`,
          remainingPaise: newAvailRemaining,
          status: newAvailStatus,
          updatedAt: nowIso,
        })
        .where(
          and(
            eq(contributionRecords.sourceType, 'REGULAR'),
            eq(contributionRecords.sourceId, avail.id),
          ),
        );

      await createNotification(tx, {
        userId: avail.userId,
        eventType: 'PARTIAL_AMOUNT_CLAIMED',
        title: 'Partial balance claimed',
        body: `Your remaining partial allowance for ${avail.participationDate} was claimed.`,
        deepLink: `/allocations/${allocationId}`,
        dedupeKey: `partial-claimed:${allocationId}`,
      });

      const responseBody = {
        allocationId,
        availabilityId: avail.id,
        claimedAmountPaise: claimPaise,
        remainingLenderBalancePaise: newAvailRemaining,
        status: 'TRANSFER_PENDING',
      };

      if (input.idempotencyKey) {
        const hash = crypto
          .createHash('sha256')
          .update(JSON.stringify({ claimAmountPaise: input.claimAmountPaise ?? null }))
          .digest('hex');
        await saveIdempotencyResult(tx, {
          key: input.idempotencyKey,
          operation: `PARTIAL_CLAIM:${availabilityId}`,
          userId,
          requestHash: hash,
          statusCode: 200,
          body: responseBody,
        });
      }

      return responseBody;
    });
  }

  async function getAllocationDetails(
    userId: string,
    isAdmin: boolean,
    allocationId: string,
  ) {
    const rows = await dbCtx.db
      .select()
      .from(allocations)
      .where(eq(allocations.id, allocationId))
      .limit(1);
    const alloc = rows[0];
    if (!alloc) {
      throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Allocation not found');
    }
    if (
      !isAdmin &&
      alloc.lenderUserId !== userId &&
      alloc.collectorUserId !== userId
    ) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Access denied to allocation');
    }

    const events = await dbCtx.db
      .select()
      .from(allocationEvents)
      .where(eq(allocationEvents.allocationId, allocationId))
      .orderBy(desc(allocationEvents.createdAt));

    return { allocation: alloc, events };
  }

  return {
    releasePartialForWindow,
    listAvailableOffers,
    claimPartialOffer,
    getAllocationDetails,
  };
}

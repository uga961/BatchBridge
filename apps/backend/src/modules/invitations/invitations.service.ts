import crypto from 'node:crypto';
import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  DEFAULT_MAX_REASSIGNMENTS_PER_SLOT,
  DEFAULT_REASSIGNMENT_TTL_MINUTES,
  ERROR_CODES,
  MIN_CONTRIBUTION_PAISE,
} from '@batchbridge/shared';
import {
  computeDynamicCooldown,
  evaluateCollectorCooldownAndFairness,
  generateDrawSeed,
  type ScoredCollector,
} from '../../algorithms/fairness.js';
import { withImmediateTransaction, type Database, type DbContext } from '../../database/client.js';
import {
  adminUsers,
  allocationEvents,
  allocations,
  collectionRequests,
  contributionRecords,
  dailyCollectorLenderLocks,
  disputes,
  invitations,
  lenderAvailability,
  users,
} from '../../database/schema.js';
import { AppError } from '../../middleware/error-handler.js';
import {
  checkIdempotency,
  saveIdempotencyResult,
} from '../../services/idempotency.service.js';
import { createNotification } from '../../services/notification.service.js';
import { getNumericSetting, type Clock } from '../../services/settings.service.js';
import {
  loadCollectorFairnessStats,
  selectCollectorForLender,
} from '../draws/draw-engine.service.js';

export function createInvitationsService(dbCtx: DbContext, clock: Clock) {
  async function releaseCollectorLockIfUnused(
    tx: Database,
    collectorUserId: string,
    allocationDate: string,
  ) {
    const lockRows = await tx
      .select()
      .from(dailyCollectorLenderLocks)
      .where(
        and(
          eq(dailyCollectorLenderLocks.collectorUserId, collectorUserId),
          eq(dailyCollectorLenderLocks.allocationDate, allocationDate),
        ),
      )
      .limit(1);

    const lock = lockRows[0];
    if (!lock) return;

    if (lock.activeAllocationCount <= 1) {
      await tx
        .delete(dailyCollectorLenderLocks)
        .where(
          and(
            eq(dailyCollectorLenderLocks.collectorUserId, collectorUserId),
            eq(dailyCollectorLenderLocks.allocationDate, allocationDate),
          ),
        );
    } else {
      await tx
        .update(dailyCollectorLenderLocks)
        .set({
          activeAllocationCount: sql`${dailyCollectorLenderLocks.activeAllocationCount} - 1`,
          updatedAt: clock.now().toISOString(),
        })
        .where(
          and(
            eq(dailyCollectorLenderLocks.collectorUserId, collectorUserId),
            eq(dailyCollectorLenderLocks.allocationDate, allocationDate),
          ),
        );
    }
  }

  async function reassignLenderSlotTx(
    tx: Database,
    params: {
      previousAllocation: typeof allocations.$inferSelect;
      maxReassignments: number;
      reassignmentTtlMinutes: number;
      now: Date;
    },
  ): Promise<{ reassigned: boolean; newInvitationId?: string; reason?: string }> {
    const { previousAllocation, maxReassignments, reassignmentTtlMinutes, now } = params;
    const nowIso = now.toISOString();

    if (previousAllocation.sourceType !== 'REGULAR' || !previousAllocation.lenderAvailabilityId) {
      return { reassigned: false, reason: 'NON_REGULAR_ALLOCATION' };
    }

    if (previousAllocation.reassignmentCount >= maxReassignments) {
      const admins = await tx
        .select({ userId: adminUsers.userId })
        .from(adminUsers)
        .where(eq(adminUsers.isActive, true));
      for (const a of admins) {
        await createNotification(tx, {
          userId: a.userId,
          eventType: 'ADMIN_REASSIGNMENT_LIMIT_REACHED',
          title: 'Reassignment limit reached',
          body: `Allocation ${previousAllocation.id} on ${previousAllocation.allocationDate} hit max reassignments (${maxReassignments}).`,
          deepLink: `/admin/operations/${previousAllocation.allocationDate}`,
          dedupeKey: `reassign-limit:${previousAllocation.id}:${a.userId}`,
        });
      }
      return { reassigned: false, reason: 'MAX_REASSIGNMENTS_REACHED' };
    }

    const availRows = await tx
      .select()
      .from(lenderAvailability)
      .where(eq(lenderAvailability.id, previousAllocation.lenderAvailabilityId))
      .limit(1);
    const lenderAvail = availRows[0];
    if (!lenderAvail || lenderAvail.remainingAmountPaise <= 0) {
      return { reassigned: false, reason: 'NO_REMAINING_BALANCE' };
    }

    // Exclude collectors who already declined or expired for this lender on this date
    const priorAttempts = await tx
      .select({ collectorUserId: invitations.collectorUserId })
      .from(invitations)
      .where(
        and(
          eq(invitations.lenderUserId, lenderAvail.userId),
          eq(invitations.allocationDate, previousAllocation.allocationDate),
          inArray(invitations.status, ['DECLINED', 'EXPIRED']),
        ),
      );
    const excludedSet = new Set(priorAttempts.map((p) => p.collectorUserId));

    const openReqs = await tx
      .select({
        requestId: collectionRequests.id,
        collectorUserId: collectionRequests.collectorUserId,
        requestedAmountPaise: collectionRequests.requestedAmountPaise,
        allocatedAmountPaise: collectionRequests.allocatedAmountPaise,
        preferredTime: collectionRequests.preferredTime,
        userStatus: users.status,
        emailVerifiedAt: users.emailVerifiedAt,
      })
      .from(collectionRequests)
      .innerJoin(users, eq(collectionRequests.collectorUserId, users.id))
      .where(
        and(
          eq(collectionRequests.participationDate, previousAllocation.allocationDate),
          inArray(collectionRequests.status, ['OPEN', 'PARTIALLY_FULFILLED']),
        ),
      );

    const locks = await tx
      .select()
      .from(dailyCollectorLenderLocks)
      .where(eq(dailyCollectorLenderLocks.allocationDate, previousAllocation.allocationDate));
    const lockedSet = new Set(locks.map((l) => l.collectorUserId));

    const openDisputes = await tx
      .select({ collectorUserId: allocations.collectorUserId })
      .from(disputes)
      .innerJoin(allocations, eq(disputes.allocationId, allocations.id))
      .where(inArray(disputes.status, ['OPEN', 'UNDER_REVIEW']));
    const disputedSet = new Set(openDisputes.map((d) => d.collectorUserId));

    const eligibleReqs = openReqs.filter(
      (r) =>
        r.userStatus === 'APPROVED' &&
        Boolean(r.emailVerifiedAt) &&
        r.requestedAmountPaise - r.allocatedAmountPaise > 0 &&
        !lockedSet.has(r.collectorUserId) &&
        !disputedSet.has(r.collectorUserId) &&
        !excludedSet.has(r.collectorUserId),
    );

    if (eligibleReqs.length === 0) {
      const admins = await tx
        .select({ userId: adminUsers.userId })
        .from(adminUsers)
        .where(eq(adminUsers.isActive, true));
      for (const a of admins) {
        await createNotification(tx, {
          userId: a.userId,
          eventType: 'ADMIN_REASSIGNMENT_NO_ELIGIBLE',
          title: 'No eligible collector for reassignment',
          body: `No eligible replacement collector found on ${previousAllocation.allocationDate} for lender ${lenderAvail.userId}.`,
          deepLink: `/admin/operations/${previousAllocation.allocationDate}`,
          dedupeKey: `reassign-none:${previousAllocation.id}:${a.userId}`,
        });
      }
      return { reassigned: false, reason: 'NO_ELIGIBLE_COLLECTOR' };
    }

    const activeLendersCount = (
      await tx
        .select({ id: lenderAvailability.id })
        .from(lenderAvailability)
        .where(
          and(
            eq(lenderAvailability.participationDate, previousAllocation.allocationDate),
            inArray(lenderAvailability.status, ['FROZEN', 'PARTIALLY_ALLOCATED']),
          ),
        )
    ).length;

    const cooldownCalc = computeDynamicCooldown(
      eligibleReqs.length,
      Math.max(1, activeLendersCount),
    );
    const statsMap = await loadCollectorFairnessStats(
      tx,
      eligibleReqs.map((r) => r.collectorUserId),
    );
    const scored: ScoredCollector[] = eligibleReqs.map((r) =>
      evaluateCollectorCooldownAndFairness(
        statsMap.get(r.collectorUserId)!,
        previousAllocation.allocationDate,
        cooldownCalc.cooldownDays,
      ),
    );

    let prioritySnapshot: Array<{ targetCollectorUserId: string; rankOrder: number }> = [];
    if (lenderAvail.prioritySnapshotJson) {
      try {
        prioritySnapshot = JSON.parse(lenderAvail.prioritySnapshotJson);
      } catch {
        prioritySnapshot = [];
      }
    }

    const { seedHex } = generateDrawSeed();
    const selection = await selectCollectorForLender({
      lenderUserId: lenderAvail.userId,
      prioritySnapshot,
      eligibleCollectors: scored,
      excludedCollectorIds: excludedSet,
      seedHex,
      scopeKey: `reassign:${previousAllocation.id}`,
    });

    if (!selection.collector) {
      return { reassigned: false, reason: 'ALL_IN_COOLDOWN' };
    }

    const collectorReq = eligibleReqs.find(
      (r) => r.collectorUserId === selection.collector!.userId,
    )!;
    const remainingRequest =
      collectorReq.requestedAmountPaise - collectorReq.allocatedAmountPaise;
    const offeredAmountPaise = Math.min(
      lenderAvail.remainingAmountPaise,
      remainingRequest,
    );

    await tx.insert(dailyCollectorLenderLocks).values({
      collectorUserId: collectorReq.collectorUserId,
      allocationDate: previousAllocation.allocationDate,
      lenderUserId: lenderAvail.userId,
      activeAllocationCount: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const newRemaining = lenderAvail.remainingAmountPaise - offeredAmountPaise;
    const newAvailStatus =
      newRemaining === 0 ? 'FULLY_ALLOCATED' : 'PARTIALLY_ALLOCATED';
    await tx
      .update(lenderAvailability)
      .set({
        remainingAmountPaise: sql`${lenderAvailability.remainingAmountPaise} - ${offeredAmountPaise}`,
        status: newAvailStatus,
        updatedAt: nowIso,
      })
      .where(
        and(
          eq(lenderAvailability.id, lenderAvail.id),
          sql`${lenderAvailability.remainingAmountPaise} >= ${offeredAmountPaise}`,
        ),
      );

    await tx
      .update(collectionRequests)
      .set({
        allocatedAmountPaise: sql`${collectionRequests.allocatedAmountPaise} + ${offeredAmountPaise}`,
        status: 'MATCHED',
        updatedAt: nowIso,
      })
      .where(eq(collectionRequests.id, collectorReq.requestId));

    const newAllocId = crypto.randomUUID();
    const newInviteId = crypto.randomUUID();
    const nextAttempt = previousAllocation.reassignmentCount + 1;
    const newExpiresAt = new Date(
      now.getTime() + reassignmentTtlMinutes * 60 * 1000,
    ).toISOString();

    await tx.insert(allocations).values({
      id: newAllocId,
      allocationDate: previousAllocation.allocationDate,
      sourceType: 'REGULAR',
      drawSessionId: previousAllocation.drawSessionId,
      lenderUserId: lenderAvail.userId,
      collectorUserId: collectorReq.collectorUserId,
      lenderAvailabilityId: lenderAvail.id,
      collectionRequestId: collectorReq.requestId,
      offeredAmountPaise,
      acceptedAmountPaise: 0,
      status: 'INVITED',
      preferredTime: collectorReq.preferredTime,
      releaseWindow: 'INITIAL',
      reassignmentCount: nextAttempt,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await tx.insert(invitations).values({
      id: newInviteId,
      allocationId: newAllocId,
      drawSessionId: previousAllocation.drawSessionId,
      invitationType: 'REASSIGNMENT',
      lenderUserId: lenderAvail.userId,
      collectorUserId: collectorReq.collectorUserId,
      allocationDate: previousAllocation.allocationDate,
      offeredAmountPaise,
      expiresAt: newExpiresAt,
      status: 'PENDING',
      attemptNumber: nextAttempt + 1,
      createdAt: nowIso,
    });

    await tx.insert(allocationEvents).values({
      id: crypto.randomUUID(),
      allocationId: newAllocId,
      drawSessionId: previousAllocation.drawSessionId,
      lenderUserId: lenderAvail.userId,
      collectorUserId: collectorReq.collectorUserId,
      allocationDate: previousAllocation.allocationDate,
      eventType: 'REASSIGNMENT_ISSUED',
      amountPaise: offeredAmountPaise,
      currency: 'INR',
      previousBalancePaise: lenderAvail.remainingAmountPaise,
      newBalancePaise: newRemaining,
      confirmationStatus: 'INVITED',
      initiatingUserId: lenderAvail.userId,
      metadataJson: JSON.stringify({
        previousAllocationId: previousAllocation.id,
        attemptNumber: nextAttempt + 1,
      }),
      createdAt: nowIso,
    });

    await createNotification(tx, {
      userId: collectorReq.collectorUserId,
      eventType: 'REASSIGNMENT',
      title: 'Allowance invitation reassigned to you',
      body: 'A slot opened up for you. Accept or decline before it expires.',
      deepLink: `/invitations/${newInviteId}`,
      dedupeKey: `reassign-invite:${newInviteId}`,
    });

    return { reassigned: true, newInvitationId: newInviteId };
  }

  async function listForCollector(userId: string) {
    return dbCtx.db
      .select({
        id: invitations.id,
        allocationId: invitations.allocationId,
        invitationType: invitations.invitationType,
        lenderUserId: invitations.lenderUserId,
        lenderEmployeeId: users.employeeId,
        lenderFullName: users.fullName,
        allocationDate: invitations.allocationDate,
        offeredAmountPaise: invitations.offeredAmountPaise,
        expiresAt: invitations.expiresAt,
        status: invitations.status,
        attemptNumber: invitations.attemptNumber,
        respondedAt: invitations.respondedAt,
        createdAt: invitations.createdAt,
      })
      .from(invitations)
      .innerJoin(users, eq(invitations.lenderUserId, users.id))
      .where(eq(invitations.collectorUserId, userId))
      .orderBy(desc(invitations.allocationDate), desc(invitations.createdAt));
  }

  async function acceptInvitation(
    userId: string,
    invitationId: string,
    input: { acceptedAmountPaise?: number; idempotencyKey?: string },
  ) {
    const now = clock.now();
    const nowIso = now.toISOString();

    return withImmediateTransaction(dbCtx, async (tx) => {
      if (input.idempotencyKey) {
        const hit = await checkIdempotency(tx, {
          key: input.idempotencyKey,
          operation: `INVITATION_ACCEPT:${invitationId}`,
          userId,
          requestPayload: { acceptedAmountPaise: input.acceptedAmountPaise ?? null },
        });
        if (hit.hit) {
          return hit.body as Record<string, unknown>;
        }
      }

      const invRows = await tx
        .select()
        .from(invitations)
        .where(eq(invitations.id, invitationId))
        .limit(1);
      const inv = invRows[0];
      if (!inv || inv.collectorUserId !== userId) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Invitation not found');
      }
      if (inv.status !== 'PENDING') {
        throw new AppError(
          409,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          `Invitation is already ${inv.status}`,
        );
      }
      if (inv.expiresAt <= nowIso) {
        throw new AppError(
          409,
          ERROR_CODES.PAST_DEADLINE,
          'Invitation acceptance deadline has expired',
        );
      }

      const acceptedAmountPaise = input.acceptedAmountPaise ?? inv.offeredAmountPaise;
      if (
        !Number.isInteger(acceptedAmountPaise) ||
        acceptedAmountPaise < MIN_CONTRIBUTION_PAISE ||
        acceptedAmountPaise > inv.offeredAmountPaise
      ) {
        throw new AppError(
          400,
          ERROR_CODES.VALIDATION_ERROR,
          `Accepted amount must be between ${MIN_CONTRIBUTION_PAISE} and ${inv.offeredAmountPaise} paise`,
        );
      }

      const delta = inv.offeredAmountPaise - acceptedAmountPaise;
      const alloc = (
        await tx
          .select()
          .from(allocations)
          .where(eq(allocations.id, inv.allocationId))
          .limit(1)
      )[0]!;

      let prevLenderRemaining = 0;
      let newLenderRemaining = 0;
      if (delta > 0 && alloc.lenderAvailabilityId) {
        const avail = (
          await tx
            .select()
            .from(lenderAvailability)
            .where(eq(lenderAvailability.id, alloc.lenderAvailabilityId))
            .limit(1)
        )[0]!;
        prevLenderRemaining = avail.remainingAmountPaise;
        newLenderRemaining = prevLenderRemaining + delta;

        await tx
          .update(lenderAvailability)
          .set({
            remainingAmountPaise: sql`${lenderAvailability.remainingAmountPaise} + ${delta}`,
            status: 'PARTIALLY_ALLOCATED',
            updatedAt: nowIso,
          })
          .where(eq(lenderAvailability.id, avail.id));

        await tx
          .update(contributionRecords)
          .set({
            totalAllocatedPaise: sql`${contributionRecords.totalAllocatedPaise} - ${delta}`,
            remainingPaise: newLenderRemaining,
            status: 'PARTIALLY_ALLOCATED',
            updatedAt: nowIso,
          })
          .where(
            and(
              eq(contributionRecords.sourceType, 'REGULAR'),
              eq(contributionRecords.sourceId, avail.id),
            ),
          );

        if (alloc.collectionRequestId) {
          await tx
            .update(collectionRequests)
            .set({
              allocatedAmountPaise: sql`${collectionRequests.allocatedAmountPaise} - ${delta}`,
              updatedAt: nowIso,
            })
            .where(eq(collectionRequests.id, alloc.collectionRequestId));
        }
      }

      await tx
        .update(invitations)
        .set({ status: 'ACCEPTED', respondedAt: nowIso })
        .where(eq(invitations.id, invitationId));

      await tx
        .update(allocations)
        .set({
          acceptedAmountPaise,
          status: 'TRANSFER_PENDING',
          updatedAt: nowIso,
        })
        .where(eq(allocations.id, alloc.id));

      await tx.insert(allocationEvents).values({
        id: crypto.randomUUID(),
        allocationId: alloc.id,
        drawSessionId: alloc.drawSessionId,
        lenderUserId: alloc.lenderUserId,
        collectorUserId: alloc.collectorUserId,
        allocationDate: alloc.allocationDate,
        eventType: 'INVITATION_ACCEPTED',
        amountPaise: acceptedAmountPaise,
        currency: 'INR',
        previousBalancePaise: prevLenderRemaining,
        newBalancePaise: newLenderRemaining,
        confirmationStatus: 'TRANSFER_PENDING',
        initiatingUserId: userId,
        metadataJson: JSON.stringify({
          invitationId,
          releasedDeltaPaise: delta,
        }),
        createdAt: nowIso,
      });

      await createNotification(tx, {
        userId: alloc.lenderUserId,
        eventType: 'INVITATION_ACCEPTED',
        title: 'Collector accepted invitation',
        body: 'Your matched collector accepted. Complete and confirm the transfer.',
        deepLink: `/allocations/${alloc.id}`,
        dedupeKey: `invite-accepted:${invitationId}`,
      });

      const responseBody = {
        invitationId,
        allocationId: alloc.id,
        acceptedAmountPaise,
        releasedDeltaPaise: delta,
        allocationStatus: 'TRANSFER_PENDING',
      };

      if (input.idempotencyKey) {
        const hash = crypto
          .createHash('sha256')
          .update(JSON.stringify({ acceptedAmountPaise: input.acceptedAmountPaise ?? null }))
          .digest('hex');
        await saveIdempotencyResult(tx, {
          key: input.idempotencyKey,
          operation: `INVITATION_ACCEPT:${invitationId}`,
          userId,
          requestHash: hash,
          statusCode: 200,
          body: responseBody,
        });
      }

      return responseBody;
    });
  }

  async function declineInvitation(
    userId: string,
    invitationId: string,
    input: { reason?: string; idempotencyKey?: string },
  ) {
    const now = clock.now();
    const nowIso = now.toISOString();
    const maxReassignments = await getNumericSetting(
      dbCtx,
      'max_reassignments_per_slot',
      DEFAULT_MAX_REASSIGNMENTS_PER_SLOT,
    );
    const reassignmentTtlMinutes = await getNumericSetting(
      dbCtx,
      'reassignment_ttl_minutes',
      DEFAULT_REASSIGNMENT_TTL_MINUTES,
    );

    return withImmediateTransaction(dbCtx, async (tx) => {
      if (input.idempotencyKey) {
        const hit = await checkIdempotency(tx, {
          key: input.idempotencyKey,
          operation: `INVITATION_DECLINE:${invitationId}`,
          userId,
          requestPayload: { reason: input.reason ?? null },
        });
        if (hit.hit) {
          return hit.body as Record<string, unknown>;
        }
      }

      const invRows = await tx
        .select()
        .from(invitations)
        .where(eq(invitations.id, invitationId))
        .limit(1);
      const inv = invRows[0];
      if (!inv || inv.collectorUserId !== userId) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Invitation not found');
      }
      if (inv.status !== 'PENDING') {
        throw new AppError(
          409,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          `Invitation is already ${inv.status}`,
        );
      }

      const alloc = (
        await tx
          .select()
          .from(allocations)
          .where(eq(allocations.id, inv.allocationId))
          .limit(1)
      )[0]!;

      await tx
        .update(invitations)
        .set({
          status: 'DECLINED',
          respondedAt: nowIso,
          declineReason: input.reason ?? null,
        })
        .where(eq(invitations.id, invitationId));

      await tx
        .update(allocations)
        .set({ status: 'DECLINED', updatedAt: nowIso })
        .where(eq(allocations.id, alloc.id));

      let prevBalance = 0;
      let newBalance = 0;
      if (alloc.lenderAvailabilityId) {
        const avail = (
          await tx
            .select()
            .from(lenderAvailability)
            .where(eq(lenderAvailability.id, alloc.lenderAvailabilityId))
            .limit(1)
        )[0]!;
        prevBalance = avail.remainingAmountPaise;
        newBalance = prevBalance + inv.offeredAmountPaise;
        await tx
          .update(lenderAvailability)
          .set({
            remainingAmountPaise: sql`${lenderAvailability.remainingAmountPaise} + ${inv.offeredAmountPaise}`,
            status: newBalance === avail.declaredAmountPaise ? 'FROZEN' : 'PARTIALLY_ALLOCATED',
            updatedAt: nowIso,
          })
          .where(eq(lenderAvailability.id, avail.id));
      }

      if (alloc.collectionRequestId) {
        await tx
          .update(collectionRequests)
          .set({
            allocatedAmountPaise: sql`MAX(0, ${collectionRequests.allocatedAmountPaise} - ${inv.offeredAmountPaise})`,
            status: 'OPEN',
            updatedAt: nowIso,
          })
          .where(eq(collectionRequests.id, alloc.collectionRequestId));
      }

      await releaseCollectorLockIfUnused(
        tx,
        alloc.collectorUserId,
        alloc.allocationDate,
      );

      await tx.insert(allocationEvents).values({
        id: crypto.randomUUID(),
        allocationId: alloc.id,
        drawSessionId: alloc.drawSessionId,
        lenderUserId: alloc.lenderUserId,
        collectorUserId: alloc.collectorUserId,
        allocationDate: alloc.allocationDate,
        eventType: 'INVITATION_DECLINED',
        amountPaise: inv.offeredAmountPaise,
        currency: 'INR',
        previousBalancePaise: prevBalance,
        newBalancePaise: newBalance,
        confirmationStatus: 'DECLINED',
        initiatingUserId: userId,
        metadataJson: JSON.stringify({ invitationId, reason: input.reason ?? null }),
        createdAt: nowIso,
      });

      const reassignment = await reassignLenderSlotTx(tx, {
        previousAllocation: alloc,
        maxReassignments,
        reassignmentTtlMinutes,
        now,
      });

      const responseBody = {
        invitationId,
        status: 'DECLINED',
        reassignment,
      };

      if (input.idempotencyKey) {
        const hash = crypto
          .createHash('sha256')
          .update(JSON.stringify({ reason: input.reason ?? null }))
          .digest('hex');
        await saveIdempotencyResult(tx, {
          key: input.idempotencyKey,
          operation: `INVITATION_DECLINE:${invitationId}`,
          userId,
          requestHash: hash,
          statusCode: 200,
          body: responseBody,
        });
      }

      return responseBody;
    });
  }

  /**
   * Expires all overdue PENDING invitations (e.g., 08:00 IST) and automatically reassigns slots.
   */
  async function expireAndReassignForDate(targetDate: string) {
    const now = clock.now();
    const nowIso = now.toISOString();
    const maxReassignments = await getNumericSetting(
      dbCtx,
      'max_reassignments_per_slot',
      DEFAULT_MAX_REASSIGNMENTS_PER_SLOT,
    );
    const reassignmentTtlMinutes = await getNumericSetting(
      dbCtx,
      'reassignment_ttl_minutes',
      DEFAULT_REASSIGNMENT_TTL_MINUTES,
    );

    return withImmediateTransaction(dbCtx, async (tx) => {
      const overdue = await tx
        .select()
        .from(invitations)
        .where(
          and(
            eq(invitations.allocationDate, targetDate),
            eq(invitations.status, 'PENDING'),
            lte(invitations.expiresAt, nowIso),
          ),
        );

      let expiredCount = 0;
      let reassignedCount = 0;

      for (const inv of overdue) {
        const alloc = (
          await tx
            .select()
            .from(allocations)
            .where(eq(allocations.id, inv.allocationId))
            .limit(1)
        )[0];
        if (!alloc || alloc.status !== 'INVITED') continue;

        await tx
          .update(invitations)
          .set({ status: 'EXPIRED', respondedAt: nowIso })
          .where(eq(invitations.id, inv.id));

        await tx
          .update(allocations)
          .set({ status: 'EXPIRED', updatedAt: nowIso })
          .where(eq(allocations.id, alloc.id));

        let prevBalance = 0;
        let newBalance = 0;
        if (alloc.lenderAvailabilityId) {
          const avail = (
            await tx
              .select()
              .from(lenderAvailability)
              .where(eq(lenderAvailability.id, alloc.lenderAvailabilityId))
              .limit(1)
          )[0]!;
          prevBalance = avail.remainingAmountPaise;
          newBalance = prevBalance + inv.offeredAmountPaise;
          await tx
            .update(lenderAvailability)
            .set({
              remainingAmountPaise: sql`${lenderAvailability.remainingAmountPaise} + ${inv.offeredAmountPaise}`,
              status: newBalance === avail.declaredAmountPaise ? 'FROZEN' : 'PARTIALLY_ALLOCATED',
              updatedAt: nowIso,
            })
            .where(eq(lenderAvailability.id, avail.id));
        }

        if (alloc.collectionRequestId) {
          await tx
            .update(collectionRequests)
            .set({
              allocatedAmountPaise: sql`MAX(0, ${collectionRequests.allocatedAmountPaise} - ${inv.offeredAmountPaise})`,
              status: 'OPEN',
              updatedAt: nowIso,
            })
            .where(eq(collectionRequests.id, alloc.collectionRequestId));
        }

        await releaseCollectorLockIfUnused(
          tx,
          alloc.collectorUserId,
          alloc.allocationDate,
        );

        await tx.insert(allocationEvents).values({
          id: crypto.randomUUID(),
          allocationId: alloc.id,
          drawSessionId: alloc.drawSessionId,
          lenderUserId: alloc.lenderUserId,
          collectorUserId: alloc.collectorUserId,
          allocationDate: alloc.allocationDate,
          eventType: 'INVITATION_EXPIRED',
          amountPaise: inv.offeredAmountPaise,
          currency: 'INR',
          previousBalancePaise: prevBalance,
          newBalancePaise: newBalance,
          confirmationStatus: 'EXPIRED',
          initiatingUserId: alloc.lenderUserId,
          metadataJson: JSON.stringify({ invitationId: inv.id }),
          createdAt: nowIso,
        });

        await createNotification(tx, {
          userId: alloc.collectorUserId,
          eventType: 'INVITATION_EXPIRED',
          title: 'Invitation expired',
          body: `Your allowance invitation for ${targetDate} expired before acceptance.`,
          deepLink: '/collector',
          dedupeKey: `invite-expired:${inv.id}`,
        });

        expiredCount += 1;

        const res = await reassignLenderSlotTx(tx, {
          previousAllocation: alloc,
          maxReassignments,
          reassignmentTtlMinutes,
          now,
        });
        if (res.reassigned) {
          reassignedCount += 1;
        }
      }

      return { targetDate, expiredCount, reassignedCount };
    });
  }

  return {
    listForCollector,
    acceptInvitation,
    declineInvitation,
    expireAndReassignForDate,
  };
}

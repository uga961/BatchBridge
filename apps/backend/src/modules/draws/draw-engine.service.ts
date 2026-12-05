import crypto from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  ERROR_CODES,
  isOperatingWeekday,
  type SelectionSource,
} from '@batchbridge/shared';
import {
  computeDynamicCooldown,
  evaluateCollectorCooldownAndFairness,
  generateDrawSeed,
  seededShuffle,
  sortCollectorsByFairnessAndRandom,
  type CollectorFairnessStats,
  type ScoredCollector,
} from '../../algorithms/fairness.js';
import { withImmediateTransaction, type Database, type DbContext } from '../../database/client.js';
import {
  adminUsers,
  allocationEvents,
  allocations,
  collectionRequests,
  contributionRecords,
  cooldownHistory,
  dailyCollectorLenderLocks,
  dailyParticipation,
  disputes,
  drawCandidates,
  drawResults,
  drawSessions,
  invitations,
  lenderAvailability,
  users,
} from '../../database/schema.js';
import { AppError } from '../../middleware/error-handler.js';
import {
  getTargetDeadlinesUtc,
  loadScheduleRules,
} from '../../services/ist-clock.service.js';
import { createNotification } from '../../services/notification.service.js';
import { getStringSetting, type Clock } from '../../services/settings.service.js';
import { createAvailabilityService } from '../availability/availability.service.js';

interface PrioritySnapshotEntry {
  targetCollectorUserId: string;
  rankOrder: number;
  employeeId?: string;
}

export async function loadCollectorFairnessStats(
  tx: Database,
  collectorUserIds: string[],
): Promise<Map<string, CollectorFairnessStats>> {
  const result = new Map<string, CollectorFairnessStats>();
  if (collectorUserIds.length === 0) return result;

  const userRows = await tx
    .select({ id: users.id, employeeId: users.employeeId })
    .from(users)
    .where(inArray(users.id, collectorUserIds));

  for (const u of userRows) {
    result.set(u.id, {
      userId: u.id,
      employeeId: u.employeeId,
      completedCollectionsCount: 0,
      lastCompletedAllocationDate: null,
      unfulfilledParticipationsCount: 0,
    });
  }

  // Only COMPLETED transfers count toward fairness history & cooldown
  const completedRows = await tx
    .select({
      collectorUserId: allocations.collectorUserId,
      allocationDate: allocations.allocationDate,
    })
    .from(allocations)
    .where(
      and(
        inArray(allocations.collectorUserId, collectorUserIds),
        eq(allocations.status, 'COMPLETED'),
      ),
    );

  const completedDatesByUser = new Map<string, Set<string>>();
  for (const row of completedRows) {
    const stat = result.get(row.collectorUserId);
    if (!stat) continue;
    stat.completedCollectionsCount += 1;
    if (
      !stat.lastCompletedAllocationDate ||
      row.allocationDate > stat.lastCompletedAllocationDate
    ) {
      stat.lastCompletedAllocationDate = row.allocationDate;
    }
    let dateSet = completedDatesByUser.get(row.collectorUserId);
    if (!dateSet) {
      dateSet = new Set();
      completedDatesByUser.set(row.collectorUserId, dateSet);
    }
    dateSet.add(row.allocationDate);
  }

  const participationRows = await tx
    .select({
      userId: dailyParticipation.userId,
      participationDate: dailyParticipation.participationDate,
    })
    .from(dailyParticipation)
    .where(
      and(
        inArray(dailyParticipation.userId, collectorUserIds),
        eq(dailyParticipation.role, 'COLLECTOR'),
      ),
    );

  for (const p of participationRows) {
    const stat = result.get(p.userId);
    if (!stat) continue;
    const completedSet = completedDatesByUser.get(p.userId);
    if (!completedSet || !completedSet.has(p.participationDate)) {
      stat.unfulfilledParticipationsCount += 1;
    }
  }

  return result;
}

export async function selectCollectorForLender(params: {
  lenderUserId: string;
  prioritySnapshot: PrioritySnapshotEntry[];
  eligibleCollectors: ScoredCollector[];
  excludedCollectorIds: Set<string>;
  seedHex: string;
  scopeKey: string;
}): Promise<{
  collector: ScoredCollector | null;
  selectionSource: SelectionSource;
  priorityRankUsed: number | null;
  decisionReason: string;
}> {
  const available = params.eligibleCollectors.filter(
    (c) =>
      c.userId !== params.lenderUserId &&
      !c.isInCooldown &&
      !params.excludedCollectorIds.has(c.userId),
  );

  if (available.length === 0) {
    return {
      collector: null,
      selectionSource: 'UNASSIGNED',
      priorityRankUsed: null,
      decisionReason: 'No eligible non-cooldown collectors available',
    };
  }

  const byId = new Map(available.map((c) => [c.userId, c]));

  // Group priority snapshot by rankOrder ascending
  const rankGroups = new Map<number, ScoredCollector[]>();
  for (const entry of params.prioritySnapshot) {
    const candidate = byId.get(entry.targetCollectorUserId);
    if (!candidate) continue;
    const list = rankGroups.get(entry.rankOrder) ?? [];
    list.push(candidate);
    rankGroups.set(entry.rankOrder, list);
  }

  const sortedRanks = [...rankGroups.keys()].sort((a, b) => a - b);
  for (const rank of sortedRanks) {
    const tier = rankGroups.get(rank)!;
    if (tier.length === 1) {
      return {
        collector: tier[0]!,
        selectionSource: 'PRIORITY',
        priorityRankUsed: rank,
        decisionReason: `Matched lender priority rank ${rank}`,
      };
    }
    if (tier.length > 1) {
      const ordered = sortCollectorsByFairnessAndRandom(
        tier,
        params.seedHex,
        `${params.scopeKey}:prio:${rank}`,
      );
      return {
        collector: ordered[0]!,
        selectionSource: 'PRIORITY',
        priorityRankUsed: rank,
        decisionReason: `Matched tied lender priority rank ${rank} via fairness + CSPRNG`,
      };
    }
  }

  // Fallback to general eligible collector population
  const orderedGeneral = sortCollectorsByFairnessAndRandom(
    available,
    params.seedHex,
    `${params.scopeKey}:general`,
  );
  return {
    collector: orderedGeneral[0]!,
    selectionSource: 'FAIR_RANDOM',
    priorityRankUsed: null,
    decisionReason: 'Selected from general eligible pool via fairness + CSPRNG',
  };
}

export function createDrawEngineService(dbCtx: DbContext, clock: Clock) {
  async function executeDailyDraw(targetDate: string) {
    if (!isOperatingWeekday(targetDate)) {
      throw new AppError(
        400,
        ERROR_CODES.NON_OPERATING_DAY,
        `Cannot run draw on non-operating weekend date ${targetDate}`,
      );
    }

    // Ensure any remaining OPEN lender availabilities for targetDate are frozen first
    const availabilitySvc = createAvailabilityService(dbCtx, clock);
    await availabilitySvc.freezeForDate(targetDate);

    const rules = await loadScheduleRules(dbCtx);
    const deadlines = getTargetDeadlinesUtc(targetDate, rules);
    const cooldownExhaustedPolicy = await getStringSetting(
      dbCtx,
      'cooldown_exhausted_policy',
      'PRESERVE_AND_ALERT',
    );
    const nowIso = clock.now().toISOString();

    return withImmediateTransaction(dbCtx, async (tx) => {
      // Idempotency: return existing completed draw for targetDate
      const existingDraw = await tx
        .select()
        .from(drawSessions)
        .where(eq(drawSessions.drawDate, targetDate))
        .limit(1);

      if (
        existingDraw[0] &&
        (existingDraw[0].status === 'COMPLETED' ||
          existingDraw[0].status === 'COMPLETED_WITH_WARNINGS')
      ) {
        return {
          alreadyExecuted: true,
          drawSession: existingDraw[0],
        };
      }

      const drawSessionId = existingDraw[0]?.id ?? crypto.randomUUID();
      const { seedHex, commitmentHash } = generateDrawSeed();

      if (!existingDraw[0]) {
        await tx.insert(drawSessions).values({
          id: drawSessionId,
          drawDate: targetDate,
          scheduledAt: deadlines.dailyDrawAtUtc.toISOString(),
          startedAt: nowIso,
          status: 'RUNNING',
          seedCommitmentHash: commitmentHash,
          encryptedSeedPayload: seedHex,
          createdAt: nowIso,
        });
      }

      // Load frozen lender availabilities with remaining balance > 0
      const lenderAvails = await tx
        .select()
        .from(lenderAvailability)
        .where(
          and(
            eq(lenderAvailability.participationDate, targetDate),
            inArray(lenderAvailability.status, ['FROZEN', 'PARTIALLY_ALLOCATED']),
          ),
        );
      const activeLenders = lenderAvails.filter((l) => l.remainingAmountPaise > 0);
      const totalLenderCapacityPaise = activeLenders.reduce(
        (sum, l) => sum + l.remainingAmountPaise,
        0,
      );

      // Load open collection requests joined with approved & verified users
      const rawCollectorRequests = await tx
        .select({
          requestId: collectionRequests.id,
          collectorUserId: collectionRequests.collectorUserId,
          requestedAmountPaise: collectionRequests.requestedAmountPaise,
          allocatedAmountPaise: collectionRequests.allocatedAmountPaise,
          preferredTime: collectionRequests.preferredTime,
          userStatus: users.status,
          emailVerifiedAt: users.emailVerifiedAt,
          employeeId: users.employeeId,
        })
        .from(collectionRequests)
        .innerJoin(users, eq(collectionRequests.collectorUserId, users.id))
        .where(
          and(
            eq(collectionRequests.participationDate, targetDate),
            inArray(collectionRequests.status, ['OPEN', 'PARTIALLY_FULFILLED']),
          ),
        );

      // Existing locks on targetDate
      const existingLocks = await tx
        .select()
        .from(dailyCollectorLenderLocks)
        .where(eq(dailyCollectorLenderLocks.allocationDate, targetDate));
      const lockedCollectors = new Set(existingLocks.map((l) => l.collectorUserId));

      // Collectors with open disputes (blocking unresolved allocations)
      const openDisputes = await tx
        .select({ collectorUserId: allocations.collectorUserId })
        .from(disputes)
        .innerJoin(allocations, eq(disputes.allocationId, allocations.id))
        .where(inArray(disputes.status, ['OPEN', 'UNDER_REVIEW']));
      const disputedCollectors = new Set(openDisputes.map((d) => d.collectorUserId));

      // Structurally eligible collectors before cooldown
      const structurallyEligible: typeof rawCollectorRequests = [];
      const ineligibleRecords: Array<{
        userId: string;
        reason: string;
      }> = [];

      for (const req of rawCollectorRequests) {
        const remainingNeed = req.requestedAmountPaise - req.allocatedAmountPaise;
        if (req.userStatus !== 'APPROVED' || !req.emailVerifiedAt) {
          ineligibleRecords.push({
            userId: req.collectorUserId,
            reason: 'USER_NOT_APPROVED_OR_UNVERIFIED',
          });
        } else if (remainingNeed <= 0) {
          ineligibleRecords.push({
            userId: req.collectorUserId,
            reason: 'REQUEST_ALREADY_FULFILLED',
          });
        } else if (lockedCollectors.has(req.collectorUserId)) {
          ineligibleRecords.push({
            userId: req.collectorUserId,
            reason: 'ALREADY_LOCKED_TO_LENDER',
          });
        } else if (disputedCollectors.has(req.collectorUserId)) {
          ineligibleRecords.push({
            userId: req.collectorUserId,
            reason: 'UNRESOLVED_DISPUTED_ALLOCATION',
          });
        } else {
          structurallyEligible.push(req);
        }
      }

      const cooldownCalc = computeDynamicCooldown(
        structurallyEligible.length,
        activeLenders.length,
      );

      const collectorIds = structurallyEligible.map((r) => r.collectorUserId);
      const statsMap = await loadCollectorFairnessStats(tx, collectorIds);

      const scoredCollectors: ScoredCollector[] = [];
      const reqByCollectorId = new Map(
        structurallyEligible.map((r) => [r.collectorUserId, r]),
      );

      for (const req of structurallyEligible) {
        const stat = statsMap.get(req.collectorUserId)!;
        const scored = evaluateCollectorCooldownAndFairness(
          stat,
          targetDate,
          cooldownCalc.cooldownDays,
        );
        scoredCollectors.push(scored);

        await tx.insert(cooldownHistory).values({
          id: crypto.randomUUID(),
          userId: req.collectorUserId,
          calculatedForDate: targetDate,
          drawSessionId,
          eligibleCollectorsCount: cooldownCalc.eligibleCollectorsCount,
          dailySlotsCount: cooldownCalc.dailySlotsCount,
          rotationCycle: cooldownCalc.rotationCycle,
          cooldownDays: cooldownCalc.cooldownDays,
          lastCompletedAllocationDate: scored.lastCompletedAllocationDate,
          cooldownUntilDate: scored.cooldownUntilDate,
          isInCooldown: scored.isInCooldown,
          fallbackApplied: false,
          createdAt: nowIso,
        });

        await tx
          .insert(drawCandidates)
          .values({
            id: crypto.randomUUID(),
            drawSessionId,
            userId: req.collectorUserId,
            role: 'COLLECTOR',
            isEligible: !scored.isInCooldown,
            exclusionReason: scored.isInCooldown ? 'IN_COOLDOWN' : null,
            fairnessScore: scored.fairnessScore,
            daysSinceLastCollection: scored.daysSinceLastCompleted,
            completedCollectionsCount: scored.completedCollectionsCount,
            cooldownUntilDate: scored.cooldownUntilDate,
            snapshotJson: JSON.stringify({
              requestedAmountPaise: req.requestedAmountPaise,
              preferredTime: req.preferredTime,
            }),
            createdAt: nowIso,
          })
          .onConflictDoNothing();
      }

      for (const inelig of ineligibleRecords) {
        await tx
          .insert(drawCandidates)
          .values({
            id: crypto.randomUUID(),
            drawSessionId,
            userId: inelig.userId,
            role: 'COLLECTOR',
            isEligible: false,
            exclusionReason: inelig.reason,
            completedCollectionsCount: 0,
            snapshotJson: '{}',
            createdAt: nowIso,
          })
          .onConflictDoNothing();
      }

      // Shuffle lender processing order securely
      const shuffledLenders = seededShuffle(activeLenders, seedHex, 'lender-order');
      const assignedInThisDraw = new Set<string>();
      const expiresAtIso = deadlines.invitationExpiryAtUtc.toISOString();

      let assignedCount = 0;
      let unassignedLenderSlots = 0;

      for (let i = 0; i < shuffledLenders.length; i++) {
        const lender = shuffledLenders[i]!;
        const slotOrder = i + 1;
        let prioritySnapshot: PrioritySnapshotEntry[] = [];
        if (lender.prioritySnapshotJson) {
          try {
            prioritySnapshot = JSON.parse(lender.prioritySnapshotJson);
          } catch {
            prioritySnapshot = [];
          }
        }

        const selection = await selectCollectorForLender({
          lenderUserId: lender.userId,
          prioritySnapshot,
          eligibleCollectors: scoredCollectors,
          excludedCollectorIds: assignedInThisDraw,
          seedHex,
          scopeKey: `slot:${slotOrder}:${lender.userId}`,
        });

        if (!selection.collector) {
          unassignedLenderSlots += 1;
          await tx.insert(drawResults).values({
            id: crypto.randomUUID(),
            drawSessionId,
            slotOrder,
            lenderUserId: lender.userId,
            lenderAvailabilityId: lender.id,
            collectorUserId: null,
            offeredAmountPaise: 0,
            selectionSource: 'UNASSIGNED',
            decisionReason: `${selection.decisionReason} (policy=${cooldownExhaustedPolicy})`,
            createdAt: nowIso,
          });
          continue;
        }

        const collector = selection.collector;
        const collectorReq = reqByCollectorId.get(collector.userId)!;
        const remainingRequest =
          collectorReq.requestedAmountPaise - collectorReq.allocatedAmountPaise;
        const offeredAmountPaise = Math.min(
          lender.remainingAmountPaise,
          remainingRequest,
        );

        assignedInThisDraw.add(collector.userId);

        // 1. Atomic collector-lender day lock
        await tx.insert(dailyCollectorLenderLocks).values({
          collectorUserId: collector.userId,
          allocationDate: targetDate,
          lenderUserId: lender.userId,
          activeAllocationCount: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        // 2. Conditional lender balance update
        const newRemaining = lender.remainingAmountPaise - offeredAmountPaise;
        const newAvailStatus =
          newRemaining === 0 ? 'FULLY_ALLOCATED' : 'PARTIALLY_ALLOCATED';
        const availUpdate = await tx
          .update(lenderAvailability)
          .set({
            remainingAmountPaise: sql`${lenderAvailability.remainingAmountPaise} - ${offeredAmountPaise}`,
            status: newAvailStatus,
            updatedAt: nowIso,
          })
          .where(
            and(
              eq(lenderAvailability.id, lender.id),
              sql`${lenderAvailability.remainingAmountPaise} >= ${offeredAmountPaise}`,
            ),
          );
        if (availUpdate.rowsAffected !== 1) {
          throw new Error(`Concurrent balance conflict for availability ${lender.id}`);
        }

        // 3. Conditional collector request update
        const reqUpdate = await tx
          .update(collectionRequests)
          .set({
            allocatedAmountPaise: sql`${collectionRequests.allocatedAmountPaise} + ${offeredAmountPaise}`,
            status: 'MATCHED',
            updatedAt: nowIso,
          })
          .where(
            and(
              eq(collectionRequests.id, collectorReq.requestId),
              sql`${collectionRequests.requestedAmountPaise} - ${collectionRequests.allocatedAmountPaise} >= ${offeredAmountPaise}`,
            ),
          );
        if (reqUpdate.rowsAffected !== 1) {
          throw new Error(`Concurrent request conflict for request ${collectorReq.requestId}`);
        }

        // 4. Create allocation + invitation + draw result + ledger event
        const allocationId = crypto.randomUUID();
        const invitationId = crypto.randomUUID();

        await tx.insert(allocations).values({
          id: allocationId,
          allocationDate: targetDate,
          sourceType: 'REGULAR',
          drawSessionId,
          lenderUserId: lender.userId,
          collectorUserId: collector.userId,
          lenderAvailabilityId: lender.id,
          collectionRequestId: collectorReq.requestId,
          offeredAmountPaise,
          acceptedAmountPaise: 0,
          status: 'INVITED',
          preferredTime: collectorReq.preferredTime,
          releaseWindow: 'INITIAL',
          reassignmentCount: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        await tx.insert(invitations).values({
          id: invitationId,
          allocationId,
          drawSessionId,
          invitationType: 'REGULAR_DRAW',
          lenderUserId: lender.userId,
          collectorUserId: collector.userId,
          allocationDate: targetDate,
          offeredAmountPaise,
          expiresAt: expiresAtIso,
          status: 'PENDING',
          attemptNumber: 1,
          createdAt: nowIso,
        });

        await tx.insert(drawResults).values({
          id: crypto.randomUUID(),
          drawSessionId,
          slotOrder,
          lenderUserId: lender.userId,
          lenderAvailabilityId: lender.id,
          collectorUserId: collector.userId,
          offeredAmountPaise,
          selectionSource: selection.selectionSource,
          priorityRankUsed: selection.priorityRankUsed,
          fairnessScoreUsed: collector.fairnessScore,
          decisionReason: selection.decisionReason,
          createdAt: nowIso,
        });

        await tx.insert(allocationEvents).values({
          id: crypto.randomUUID(),
          allocationId,
          drawSessionId,
          lenderUserId: lender.userId,
          collectorUserId: collector.userId,
          allocationDate: targetDate,
          eventType: 'INVITATION_ISSUED',
          amountPaise: offeredAmountPaise,
          currency: 'INR',
          previousBalancePaise: lender.remainingAmountPaise,
          newBalancePaise: newRemaining,
          confirmationStatus: 'INVITED',
          initiatingUserId: lender.userId,
          metadataJson: JSON.stringify({
            invitationId,
            selectionSource: selection.selectionSource,
          }),
          createdAt: nowIso,
        });

        await tx
          .update(contributionRecords)
          .set({
            totalAllocatedPaise: sql`${contributionRecords.totalAllocatedPaise} + ${offeredAmountPaise}`,
            remainingPaise: newRemaining,
            status: newAvailStatus,
            updatedAt: nowIso,
          })
          .where(
            and(
              eq(contributionRecords.sourceType, 'REGULAR'),
              eq(contributionRecords.sourceId, lender.id),
            ),
          );

        await createNotification(tx, {
          userId: collector.userId,
          eventType: 'INVITATION_RECEIVED',
          title: 'Allowance invitation received',
          body: 'You have been matched for an allowance share. Respond before 8:00 AM IST.',
          deepLink: `/invitations/${invitationId}`,
          dedupeKey: `invite:${invitationId}`,
        });

        assignedCount += 1;
      }

      // If any lender slot went unassigned (Scenario 10), alert active admins
      if (unassignedLenderSlots > 0) {
        const admins = await tx
          .select({ userId: adminUsers.userId })
          .from(adminUsers)
          .where(eq(adminUsers.isActive, true));
        for (const admin of admins) {
          await createNotification(tx, {
            userId: admin.userId,
            eventType: 'ADMIN_UNASSIGNED_SLOTS',
            title: 'Draw completed with unassigned lender slots',
            body: `${unassignedLenderSlots} lender slot(s) on ${targetDate} had no eligible non-cooldown collectors.`,
            deepLink: `/admin/operations/${targetDate}`,
            dedupeKey: `admin-unassigned:${drawSessionId}:${admin.userId}`,
          });
        }
      }

      const finalAvails = await tx
        .select({ remainingAmountPaise: lenderAvailability.remainingAmountPaise })
        .from(lenderAvailability)
        .where(eq(lenderAvailability.participationDate, targetDate));
      const unallocatedLenderPaise = finalAvails.reduce(
        (s, r) => s + r.remainingAmountPaise,
        0,
      );

      const finalStatus =
        unassignedLenderSlots > 0 ? 'COMPLETED_WITH_WARNINGS' : 'COMPLETED';

      await tx
        .update(drawSessions)
        .set({
          completedAt: nowIso,
          status: finalStatus,
          totalLenders: activeLenders.length,
          totalLenderCapacityPaise,
          totalEligibleCollectors: scoredCollectors.filter((c) => !c.isInCooldown).length,
          assignedCount,
          unallocatedLenderPaise,
          notes:
            unassignedLenderSlots > 0
              ? `${unassignedLenderSlots} slot(s) unassigned due to cooldown/availability`
              : 'Draw completed cleanly',
        })
        .where(eq(drawSessions.id, drawSessionId));

      const updatedSession = (
        await tx
          .select()
          .from(drawSessions)
          .where(eq(drawSessions.id, drawSessionId))
          .limit(1)
      )[0]!;

      return {
        alreadyExecuted: false,
        drawSession: updatedSession,
      };
    });
  }

  async function getDrawSummaryForDate(targetDate: string) {
    const sessions = await dbCtx.db
      .select({
        id: drawSessions.id,
        drawDate: drawSessions.drawDate,
        status: drawSessions.status,
        totalLenders: drawSessions.totalLenders,
        totalLenderCapacityPaise: drawSessions.totalLenderCapacityPaise,
        totalEligibleCollectors: drawSessions.totalEligibleCollectors,
        assignedCount: drawSessions.assignedCount,
        unallocatedLenderPaise: drawSessions.unallocatedLenderPaise,
        algorithmVersion: drawSessions.algorithmVersion,
        seedCommitmentHash: drawSessions.seedCommitmentHash,
        startedAt: drawSessions.startedAt,
        completedAt: drawSessions.completedAt,
      })
      .from(drawSessions)
      .where(eq(drawSessions.drawDate, targetDate))
      .limit(1);

    return sessions[0] ?? null;
  }

  return {
    executeDailyDraw,
    getDrawSummaryForDate,
  };
}

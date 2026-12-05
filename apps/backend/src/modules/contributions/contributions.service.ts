import crypto from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  DEFAULT_REASSIGNMENT_TTL_MINUTES,
  ERROR_CODES,
  MIN_CONTRIBUTION_PAISE,
  isOperatingWeekday,
} from '@batchbridge/shared';
import {
  computeDynamicCooldown,
  evaluateCollectorCooldownAndFairness,
  generateDrawSeed,
  type ScoredCollector,
} from '../../algorithms/fairness.js';
import { withImmediateTransaction, type DbContext } from '../../database/client.js';
import {
  adHocContributions,
  allocationEvents,
  allocations,
  collectionRequests,
  contributionRecords,
  dailyCollectorLenderLocks,
  dailyParticipation,
  disputes,
  drawSessions,
  invitations,
  lenderPriority,
  users,
} from '../../database/schema.js';
import { AppError } from '../../middleware/error-handler.js';
import {
  checkIdempotency,
  saveIdempotencyResult,
} from '../../services/idempotency.service.js';
import { createNotification } from '../../services/notification.service.js';
import {
  getMaxDailyAllowancePaise,
  getNumericSetting,
  type Clock,
} from '../../services/settings.service.js';
import {
  loadCollectorFairnessStats,
  selectCollectorForLender,
} from '../draws/draw-engine.service.js';

export function createContributionsService(dbCtx: DbContext, clock: Clock) {
  async function listAdHoc(userId: string) {
    return dbCtx.db
      .select()
      .from(adHocContributions)
      .where(eq(adHocContributions.lenderUserId, userId))
      .orderBy(desc(adHocContributions.createdAt));
  }

  async function createAdHoc(
    userId: string,
    input: {
      contributionDate: string;
      amountPaise: number;
      idempotencyKey?: string;
    },
  ) {
    if (!isOperatingWeekday(input.contributionDate)) {
      throw new AppError(
        400,
        ERROR_CODES.NON_OPERATING_DAY,
        `Ad-hoc contributions are allowed on operating weekdays (Mon–Fri) only; ${input.contributionDate} is a weekend`,
      );
    }

    if (
      !Number.isInteger(input.amountPaise) ||
      input.amountPaise < MIN_CONTRIBUTION_PAISE
    ) {
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        `Amount must be >= ${MIN_CONTRIBUTION_PAISE} paise`,
      );
    }

    const maxAllowance = await getMaxDailyAllowancePaise(dbCtx);
    if (input.amountPaise > maxAllowance) {
      throw new AppError(
        400,
        ERROR_CODES.EXCEEDS_MAX_ALLOWANCE,
        `Ad-hoc amount exceeds max daily allowance (${maxAllowance} paise)`,
      );
    }

    const ttlMinutes = await getNumericSetting(
      dbCtx,
      'reassignment_ttl_minutes',
      DEFAULT_REASSIGNMENT_TTL_MINUTES,
    );
    const now = clock.now();
    const nowIso = now.toISOString();

    return withImmediateTransaction(dbCtx, async (tx) => {
      if (input.idempotencyKey) {
        const hit = await checkIdempotency(tx, {
          key: input.idempotencyKey,
          operation: `AD_HOC:${input.contributionDate}`,
          userId,
          requestPayload: {
            contributionDate: input.contributionDate,
            amountPaise: input.amountPaise,
          },
        });
        if (hit.hit) {
          return hit.body as Record<string, unknown>;
        }
      }

      // Avoid interfering with an active RUNNING regular draw
      const runningDraw = await tx
        .select({ id: drawSessions.id })
        .from(drawSessions)
        .where(
          and(
            eq(drawSessions.drawDate, input.contributionDate),
            eq(drawSessions.status, 'RUNNING'),
          ),
        )
        .limit(1);
      if (runningDraw.length > 0) {
        throw new AppError(
          409,
          ERROR_CODES.CONFLICT,
          'Cannot create ad-hoc contribution while regular draw is running',
        );
      }

      // Enforce one-role-per-day
      const partRows = await tx
        .select()
        .from(dailyParticipation)
        .where(
          and(
            eq(dailyParticipation.userId, userId),
            eq(dailyParticipation.participationDate, input.contributionDate),
          ),
        )
        .limit(1);

      let participationId: string;
      const existingPart = partRows[0];
      if (!existingPart) {
        participationId = crypto.randomUUID();
        await tx.insert(dailyParticipation).values({
          id: participationId,
          userId,
          participationDate: input.contributionDate,
          role: 'LENDER',
          status: 'ACTIVE',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      } else if (existingPart.role !== 'LENDER' && existingPart.status !== 'WITHDRAWN') {
        throw new AppError(
          409,
          ERROR_CODES.ROLE_CONFLICT_SAME_DAY,
          `User already holds ${existingPart.role} role on ${input.contributionDate}`,
        );
      } else {
        participationId = existingPart.id;
        await tx
          .update(dailyParticipation)
          .set({ role: 'LENDER', status: 'ACTIVE', updatedAt: nowIso })
          .where(eq(dailyParticipation.id, participationId));
      }

      const adHocId = crypto.randomUUID();
      await tx.insert(adHocContributions).values({
        id: adHocId,
        lenderUserId: userId,
        contributionDate: input.contributionDate,
        participationId,
        offeredAmountPaise: input.amountPaise,
        remainingAmountPaise: input.amountPaise,
        status: 'OPEN',
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      await tx.insert(contributionRecords).values({
        id: crypto.randomUUID(),
        lenderUserId: userId,
        contributionDate: input.contributionDate,
        sourceType: 'AD_HOC',
        sourceId: adHocId,
        totalOfferedPaise: input.amountPaise,
        totalAllocatedPaise: 0,
        totalConfirmedPaise: 0,
        remainingPaise: input.amountPaise,
        status: 'OPEN',
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      // Match eligible collector respecting priority, fairness, cooldown, and 1-lender-per-day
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
            eq(collectionRequests.participationDate, input.contributionDate),
            inArray(collectionRequests.status, ['OPEN', 'PARTIALLY_FULFILLED']),
          ),
        );

      const locks = await tx
        .select()
        .from(dailyCollectorLenderLocks)
        .where(eq(dailyCollectorLenderLocks.allocationDate, input.contributionDate));
      const lockedSet = new Set(locks.map((l) => l.collectorUserId));

      const openDisputes = await tx
        .select({ collectorUserId: allocations.collectorUserId })
        .from(disputes)
        .innerJoin(allocations, eq(disputes.allocationId, allocations.id))
        .where(inArray(disputes.status, ['OPEN', 'UNDER_REVIEW']));
      const disputedSet = new Set(openDisputes.map((d) => d.collectorUserId));

      const eligibleReqs = openReqs.filter(
        (r) =>
          r.collectorUserId !== userId &&
          r.userStatus === 'APPROVED' &&
          Boolean(r.emailVerifiedAt) &&
          r.requestedAmountPaise - r.allocatedAmountPaise > 0 &&
          !lockedSet.has(r.collectorUserId) &&
          !disputedSet.has(r.collectorUserId),
      );

      let matchedInvitationId: string | null = null;
      let matchedAllocationId: string | null = null;
      let matchedCollectorId: string | null = null;
      let offeredAmountPaise = 0;

      if (eligibleReqs.length > 0) {
        const cooldownCalc = computeDynamicCooldown(eligibleReqs.length, 1);
        const statsMap = await loadCollectorFairnessStats(
          tx,
          eligibleReqs.map((r) => r.collectorUserId),
        );
        const scored: ScoredCollector[] = eligibleReqs.map((r) =>
          evaluateCollectorCooldownAndFairness(
            statsMap.get(r.collectorUserId)!,
            input.contributionDate,
            cooldownCalc.cooldownDays,
          ),
        );

        const priorities = await tx
          .select({
            targetCollectorUserId: lenderPriority.targetCollectorUserId,
            rankOrder: lenderPriority.rankOrder,
          })
          .from(lenderPriority)
          .where(
            and(
              eq(lenderPriority.lenderUserId, userId),
              eq(lenderPriority.isActive, true),
            ),
          )
          .orderBy(asc(lenderPriority.rankOrder));

        const { seedHex } = generateDrawSeed();
        const selection = await selectCollectorForLender({
          lenderUserId: userId,
          prioritySnapshot: priorities,
          eligibleCollectors: scored,
          excludedCollectorIds: new Set(),
          seedHex,
          scopeKey: `adhoc:${adHocId}`,
        });

        if (selection.collector) {
          const collectorReq = eligibleReqs.find(
            (r) => r.collectorUserId === selection.collector!.userId,
          )!;
          const remainingNeed =
            collectorReq.requestedAmountPaise - collectorReq.allocatedAmountPaise;
          offeredAmountPaise = Math.min(input.amountPaise, remainingNeed);
          matchedCollectorId = collectorReq.collectorUserId;

          await tx.insert(dailyCollectorLenderLocks).values({
            collectorUserId: matchedCollectorId,
            allocationDate: input.contributionDate,
            lenderUserId: userId,
            activeAllocationCount: 1,
            createdAt: nowIso,
            updatedAt: nowIso,
          });

          const newRemaining = input.amountPaise - offeredAmountPaise;
          const newStatus =
            newRemaining === 0 ? 'FULLY_ALLOCATED' : 'PARTIALLY_ALLOCATED';

          await tx
            .update(adHocContributions)
            .set({
              remainingAmountPaise: newRemaining,
              status: newStatus,
              updatedAt: nowIso,
            })
            .where(eq(adHocContributions.id, adHocId));

          await tx
            .update(collectionRequests)
            .set({
              allocatedAmountPaise: sql`${collectionRequests.allocatedAmountPaise} + ${offeredAmountPaise}`,
              status: 'MATCHED',
              updatedAt: nowIso,
            })
            .where(eq(collectionRequests.id, collectorReq.requestId));

          matchedAllocationId = crypto.randomUUID();
          matchedInvitationId = crypto.randomUUID();
          const expiresAt = new Date(
            now.getTime() + ttlMinutes * 60 * 1000,
          ).toISOString();

          await tx.insert(allocations).values({
            id: matchedAllocationId,
            allocationDate: input.contributionDate,
            sourceType: 'AD_HOC',
            lenderUserId: userId,
            collectorUserId: matchedCollectorId,
            adHocContributionId: adHocId,
            collectionRequestId: collectorReq.requestId,
            offeredAmountPaise,
            acceptedAmountPaise: 0,
            status: 'INVITED',
            preferredTime: collectorReq.preferredTime,
            releaseWindow: 'IMMEDIATE',
            reassignmentCount: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          });

          await tx.insert(invitations).values({
            id: matchedInvitationId,
            allocationId: matchedAllocationId,
            invitationType: 'AD_HOC',
            lenderUserId: userId,
            collectorUserId: matchedCollectorId,
            allocationDate: input.contributionDate,
            offeredAmountPaise,
            expiresAt,
            status: 'PENDING',
            attemptNumber: 1,
            createdAt: nowIso,
          });

          await tx.insert(allocationEvents).values({
            id: crypto.randomUUID(),
            allocationId: matchedAllocationId,
            lenderUserId: userId,
            collectorUserId: matchedCollectorId,
            allocationDate: input.contributionDate,
            eventType: 'AD_HOC_INVITATION_ISSUED',
            amountPaise: offeredAmountPaise,
            currency: 'INR',
            previousBalancePaise: input.amountPaise,
            newBalancePaise: newRemaining,
            confirmationStatus: 'INVITED',
            initiatingUserId: userId,
            metadataJson: JSON.stringify({
              adHocContributionId: adHocId,
              selectionSource: selection.selectionSource,
            }),
            createdAt: nowIso,
          });

          await tx
            .update(contributionRecords)
            .set({
              totalAllocatedPaise: offeredAmountPaise,
              remainingPaise: newRemaining,
              status: newStatus,
              updatedAt: nowIso,
            })
            .where(
              and(
                eq(contributionRecords.sourceType, 'AD_HOC'),
                eq(contributionRecords.sourceId, adHocId),
              ),
            );

          await createNotification(tx, {
            userId: matchedCollectorId,
            eventType: 'INVITATION_RECEIVED',
            title: 'Ad-hoc allowance invitation received',
            body: `A batchmate offered an ad-hoc contribution for ${input.contributionDate}.`,
            deepLink: `/invitations/${matchedInvitationId}`,
            dedupeKey: `adhoc-invite:${matchedInvitationId}`,
          });
        }
      }

      const responseBody = {
        adHocContributionId: adHocId,
        contributionDate: input.contributionDate,
        offeredAmountPaise: input.amountPaise,
        matchedAllocationId,
        matchedInvitationId,
        matchedCollectorId,
        allocatedAmountPaise: offeredAmountPaise,
      };

      if (input.idempotencyKey) {
        const hash = crypto
          .createHash('sha256')
          .update(
            JSON.stringify({
              contributionDate: input.contributionDate,
              amountPaise: input.amountPaise,
            }),
          )
          .digest('hex');
        await saveIdempotencyResult(tx, {
          key: input.idempotencyKey,
          operation: `AD_HOC:${input.contributionDate}`,
          userId,
          requestHash: hash,
          statusCode: 201,
          body: responseBody,
        });
      }

      return responseBody;
    });
  }

  return {
    listAdHoc,
    createAdHoc,
  };
}

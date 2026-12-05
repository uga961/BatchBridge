import crypto from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  DEFAULT_CONFIRMATION_TIMEOUT_HOURS,
  ERROR_CODES,
  type PartyRole,
} from '@batchbridge/shared';
import { withImmediateTransaction, type DbContext } from '../../database/client.js';
import {
  adminUsers,
  allocationEvents,
  allocations,
  collectionRequests,
  contributionRecords,
  transferConfirmations,
} from '../../database/schema.js';
import { AppError } from '../../middleware/error-handler.js';
import {
  checkIdempotency,
  saveIdempotencyResult,
} from '../../services/idempotency.service.js';
import { createNotification } from '../../services/notification.service.js';
import { getNumericSetting, type Clock } from '../../services/settings.service.js';

export function createConfirmationsService(dbCtx: DbContext, clock: Clock) {
  async function confirmTransfer(
    userId: string,
    allocationId: string,
    partyRole: PartyRole,
    input: { note?: string; idempotencyKey?: string },
  ) {
    const now = clock.now();
    const nowIso = now.toISOString();

    return withImmediateTransaction(dbCtx, async (tx) => {
      if (input.idempotencyKey) {
        const hit = await checkIdempotency(tx, {
          key: input.idempotencyKey,
          operation: `CONFIRM_TRANSFER:${allocationId}:${partyRole}`,
          userId,
          requestPayload: { note: input.note ?? null },
        });
        if (hit.hit) {
          return hit.body as Record<string, unknown>;
        }
      }

      const allocRows = await tx
        .select()
        .from(allocations)
        .where(eq(allocations.id, allocationId))
        .limit(1);
      const alloc = allocRows[0];
      if (!alloc) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Allocation not found');
      }

      const expectedUserId =
        partyRole === 'LENDER' ? alloc.lenderUserId : alloc.collectorUserId;
      if (expectedUserId !== userId) {
        throw new AppError(
          403,
          ERROR_CODES.FORBIDDEN,
          `Only the assigned ${partyRole.toLowerCase()} can confirm this side of the transfer`,
        );
      }

      if (
        alloc.status !== 'TRANSFER_PENDING' &&
        alloc.status !== 'LENDER_CONFIRMED' &&
        alloc.status !== 'COLLECTOR_CONFIRMED'
      ) {
        throw new AppError(
          409,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          `Cannot confirm transfer in ${alloc.status} status`,
        );
      }

      const existingSameRole = await tx
        .select()
        .from(transferConfirmations)
        .where(
          and(
            eq(transferConfirmations.allocationId, allocationId),
            eq(transferConfirmations.partyRole, partyRole),
          ),
        )
        .limit(1);

      if (existingSameRole.length > 0) {
        throw new AppError(
          409,
          ERROR_CODES.CONFLICT,
          `${partyRole} confirmation already recorded`,
        );
      }

      const confirmedAmountPaise =
        alloc.acceptedAmountPaise > 0
          ? alloc.acceptedAmountPaise
          : alloc.offeredAmountPaise;

      await tx.insert(transferConfirmations).values({
        id: crypto.randomUUID(),
        allocationId,
        confirmingUserId: userId,
        partyRole,
        confirmedAmountPaise,
        confirmationMethod: 'IN_APP',
        note: input.note ?? null,
        confirmedAt: nowIso,
        createdAt: nowIso,
      });

      const allConfs = await tx
        .select()
        .from(transferConfirmations)
        .where(eq(transferConfirmations.allocationId, allocationId));

      const hasLender = allConfs.some((c) => c.partyRole === 'LENDER');
      const hasCollector = allConfs.some((c) => c.partyRole === 'COLLECTOR');
      const distinctConfirmers = new Set(allConfs.map((c) => c.confirmingUserId));

      const bothConfirmed =
        hasLender && hasCollector && distinctConfirmers.size >= 2;

      const nextStatus = bothConfirmed
        ? 'COMPLETED'
        : partyRole === 'LENDER'
          ? 'LENDER_CONFIRMED'
          : 'COLLECTOR_CONFIRMED';

      await tx
        .update(allocations)
        .set({ status: nextStatus, updatedAt: nowIso })
        .where(eq(allocations.id, allocationId));

      await tx.insert(allocationEvents).values({
        id: crypto.randomUUID(),
        allocationId: alloc.id,
        drawSessionId: alloc.drawSessionId,
        lenderUserId: alloc.lenderUserId,
        collectorUserId: alloc.collectorUserId,
        allocationDate: alloc.allocationDate,
        eventType: bothConfirmed
          ? 'TRANSFER_COMPLETED'
          : partyRole === 'LENDER'
            ? 'LENDER_CONFIRMED'
            : 'COLLECTOR_CONFIRMED',
        amountPaise: confirmedAmountPaise,
        currency: 'INR',
        previousBalancePaise: confirmedAmountPaise,
        newBalancePaise: confirmedAmountPaise,
        confirmationStatus: nextStatus,
        initiatingUserId: userId,
        metadataJson: JSON.stringify({ partyRole, note: input.note ?? null }),
        createdAt: nowIso,
      });

      if (bothConfirmed) {
        const sourceType = alloc.sourceType === 'AD_HOC' ? 'AD_HOC' : 'REGULAR';
        const sourceId =
          alloc.sourceType === 'AD_HOC'
            ? alloc.adHocContributionId
            : alloc.lenderAvailabilityId;
        if (sourceId) {
          await tx
            .update(contributionRecords)
            .set({
              totalConfirmedPaise: sql`${contributionRecords.totalConfirmedPaise} + ${confirmedAmountPaise}`,
              updatedAt: nowIso,
            })
            .where(
              and(
                eq(contributionRecords.sourceType, sourceType),
                eq(contributionRecords.sourceId, sourceId),
              ),
            );
        }

        if (alloc.collectionRequestId) {
          const reqRows = await tx
            .select()
            .from(collectionRequests)
            .where(eq(collectionRequests.id, alloc.collectionRequestId))
            .limit(1);
          const req = reqRows[0];
          if (req && req.allocatedAmountPaise >= req.requestedAmountPaise) {
            await tx
              .update(collectionRequests)
              .set({ status: 'FULFILLED', updatedAt: nowIso })
              .where(eq(collectionRequests.id, req.id));
          }
        }

        await createNotification(tx, {
          userId: alloc.lenderUserId,
          eventType: 'TRANSFER_COMPLETED',
          title: 'Transfer completed',
          body: 'Both parties confirmed the allowance transfer.',
          deepLink: `/allocations/${alloc.id}`,
          dedupeKey: `xfer-done:${alloc.id}:${alloc.lenderUserId}`,
        });
        await createNotification(tx, {
          userId: alloc.collectorUserId,
          eventType: 'TRANSFER_COMPLETED',
          title: 'Collection completed',
          body: 'Both parties confirmed receipt of your allowance share.',
          deepLink: `/allocations/${alloc.id}`,
          dedupeKey: `xfer-done:${alloc.id}:${alloc.collectorUserId}`,
        });
      } else {
        const counterpartyId =
          partyRole === 'LENDER' ? alloc.collectorUserId : alloc.lenderUserId;
        await createNotification(tx, {
          userId: counterpartyId,
          eventType:
            partyRole === 'LENDER' ? 'LENDER_CONFIRMED' : 'COLLECTOR_CONFIRMED',
          title: 'Transfer confirmation awaiting you',
          body: 'The other party confirmed the transfer. Please confirm your side.',
          deepLink: `/allocations/${alloc.id}`,
          dedupeKey: `xfer-part:${alloc.id}:${partyRole}`,
        });
      }

      const responseBody = {
        allocationId,
        partyRole,
        status: nextStatus,
        completed: bothConfirmed,
        confirmationsCount: allConfs.length,
      };

      if (input.idempotencyKey) {
        const hash = crypto
          .createHash('sha256')
          .update(JSON.stringify({ note: input.note ?? null }))
          .digest('hex');
        await saveIdempotencyResult(tx, {
          key: input.idempotencyKey,
          operation: `CONFIRM_TRANSFER:${allocationId}:${partyRole}`,
          userId,
          requestHash: hash,
          statusCode: 200,
          body: responseBody,
        });
      }

      return responseBody;
    });
  }

  async function reconcileOverdueConfirmations() {
    const timeoutHours = await getNumericSetting(
      dbCtx,
      'confirmation_timeout_hours',
      DEFAULT_CONFIRMATION_TIMEOUT_HOURS,
    );
    const now = clock.now();
    const cutoffIso = new Date(
      now.getTime() - timeoutHours * 60 * 60 * 1000,
    ).toISOString();

    const pending = await dbCtx.db
      .select()
      .from(allocations)
      .where(
        inArray(allocations.status, [
          'TRANSFER_PENDING',
          'LENDER_CONFIRMED',
          'COLLECTOR_CONFIRMED',
        ]),
      );

    const overdue = pending.filter((a) => a.updatedAt <= cutoffIso);
    if (overdue.length === 0) {
      return { overdueCount: 0 };
    }

    const admins = await dbCtx.db
      .select({ userId: adminUsers.userId })
      .from(adminUsers)
      .where(eq(adminUsers.isActive, true));

    for (const alloc of overdue) {
      for (const admin of admins) {
        await createNotification(dbCtx.db, {
          userId: admin.userId,
          eventType: 'ADMIN_CONFIRMATION_OVERDUE',
          title: 'Overdue transfer confirmation',
          body: `Allocation ${alloc.id} (${alloc.allocationDate}) remains in ${alloc.status} beyond ${timeoutHours}h.`,
          deepLink: `/admin/operations/${alloc.allocationDate}`,
          dedupeKey: `overdue-conf:${alloc.id}:${admin.userId}`,
        });
      }
    }

    return { overdueCount: overdue.length };
  }

  return {
    confirmTransfer,
    reconcileOverdueConfirmations,
  };
}

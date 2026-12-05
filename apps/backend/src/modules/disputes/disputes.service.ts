import crypto from 'node:crypto';
import { desc, eq, sql } from 'drizzle-orm';
import {
  DISPUTE_TYPES,
  ERROR_CODES,
  type DisputeType,
} from '@batchbridge/shared';
import { withImmediateTransaction, type DbContext } from '../../database/client.js';
import {
  adminUsers,
  allocationEvents,
  allocations,
  disputes,
} from '../../database/schema.js';
import { AppError } from '../../middleware/error-handler.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { createNotification } from '../../services/notification.service.js';
import type { Clock } from '../../services/settings.service.js';

export function createDisputesService(dbCtx: DbContext, clock: Clock) {
  async function raiseDispute(
    userId: string,
    input: { allocationId: string; disputeType: DisputeType; description: string },
  ) {
    const nowIso = clock.now().toISOString();
    return withImmediateTransaction(dbCtx, async (tx) => {
      const rows = await tx
        .select()
        .from(allocations)
        .where(eq(allocations.id, input.allocationId))
        .limit(1);
      const alloc = rows[0];
      if (!alloc) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Allocation not found');
      }
      if (alloc.lenderUserId !== userId && alloc.collectorUserId !== userId) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Not a party to this allocation');
      }

      const disputeId = crypto.randomUUID();
      await tx.insert(disputes).values({
        id: disputeId,
        allocationId: alloc.id,
        raisedByUserId: userId,
        disputeType: input.disputeType,
        description: input.description,
        status: 'OPEN',
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      await tx
        .update(allocations)
        .set({ status: 'DISPUTED', updatedAt: nowIso })
        .where(eq(allocations.id, alloc.id));

      await tx.insert(allocationEvents).values({
        id: crypto.randomUUID(),
        allocationId: alloc.id,
        drawSessionId: alloc.drawSessionId,
        lenderUserId: alloc.lenderUserId,
        collectorUserId: alloc.collectorUserId,
        allocationDate: alloc.allocationDate,
        eventType: 'DISPUTE_RAISED',
        amountPaise: alloc.acceptedAmountPaise || alloc.offeredAmountPaise,
        currency: 'INR',
        previousBalancePaise: alloc.acceptedAmountPaise || alloc.offeredAmountPaise,
        newBalancePaise: alloc.acceptedAmountPaise || alloc.offeredAmountPaise,
        confirmationStatus: 'DISPUTED',
        initiatingUserId: userId,
        metadataJson: JSON.stringify({ disputeId, disputeType: input.disputeType }),
        createdAt: nowIso,
      });

      const admins = await tx
        .select({ userId: adminUsers.userId })
        .from(adminUsers)
        .where(eq(adminUsers.isActive, true));
      for (const a of admins) {
        await createNotification(tx, {
          userId: a.userId,
          eventType: 'DISPUTE_RAISED',
          title: 'Transfer dispute raised',
          body: `Dispute (${input.disputeType}) opened for allocation ${alloc.id}.`,
          deepLink: `/admin/disputes/${disputeId}`,
          dedupeKey: `dispute-raised:${disputeId}:${a.userId}`,
        });
      }

      return { id: disputeId, allocationId: alloc.id, status: 'OPEN' };
    });
  }

  async function listForUser(userId: string) {
    return dbCtx.db
      .select()
      .from(disputes)
      .where(eq(disputes.raisedByUserId, userId))
      .orderBy(desc(disputes.createdAt));
  }

  async function adminListAll() {
    return dbCtx.db.select().from(disputes).orderBy(desc(disputes.createdAt));
  }

  async function adminResolveDispute(
    adminId: string,
    adminRole: string,
    disputeId: string,
    input: {
      outcome: 'RESOLVED_COMPLETED' | 'RESOLVED_CANCELLED';
      resolutionNotes: string;
      requestId?: string;
      ipAddress?: string;
    },
  ) {
    const nowIso = clock.now().toISOString();
    return withImmediateTransaction(dbCtx, async (tx) => {
      const rows = await tx
        .select()
        .from(disputes)
        .where(eq(disputes.id, disputeId))
        .limit(1);
      const disp = rows[0];
      if (!disp) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Dispute not found');
      }
      if (disp.status !== 'OPEN' && disp.status !== 'UNDER_REVIEW') {
        throw new AppError(
          409,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          `Dispute already in ${disp.status} status`,
        );
      }

      const alloc = (
        await tx
          .select()
          .from(allocations)
          .where(eq(allocations.id, disp.allocationId))
          .limit(1)
      )[0]!;

      const nextAllocStatus =
        input.outcome === 'RESOLVED_COMPLETED' ? 'COMPLETED' : 'CANCELLED';

      await tx
        .update(disputes)
        .set({
          status: input.outcome,
          resolutionNotes: input.resolutionNotes,
          resolvedByAdminId: adminId,
          resolvedAt: nowIso,
          updatedAt: nowIso,
        })
        .where(eq(disputes.id, disputeId));

      await tx
        .update(allocations)
        .set({ status: nextAllocStatus, updatedAt: nowIso })
        .where(eq(allocations.id, alloc.id));

      await tx.insert(allocationEvents).values({
        id: crypto.randomUUID(),
        allocationId: alloc.id,
        drawSessionId: alloc.drawSessionId,
        lenderUserId: alloc.lenderUserId,
        collectorUserId: alloc.collectorUserId,
        allocationDate: alloc.allocationDate,
        eventType: `DISPUTE_${input.outcome}`,
        amountPaise: alloc.acceptedAmountPaise || alloc.offeredAmountPaise,
        currency: 'INR',
        previousBalancePaise: 0,
        newBalancePaise: 0,
        confirmationStatus: nextAllocStatus,
        initiatingUserId: adminId,
        metadataJson: JSON.stringify({
          disputeId,
          resolutionNotes: input.resolutionNotes,
        }),
        createdAt: nowIso,
      });

      await recordAuditLog(tx, {
        actorUserId: adminId,
        actorRole: adminRole,
        action: 'DISPUTE_RESOLVED',
        entityType: 'dispute',
        entityId: disputeId,
        reason: input.resolutionNotes,
        before: { status: disp.status, allocationStatus: alloc.status },
        after: { status: input.outcome, allocationStatus: nextAllocStatus },
        requestId: input.requestId,
        ipAddress: input.ipAddress,
      });

      return { disputeId, status: input.outcome, allocationStatus: nextAllocStatus };
    });
  }

  return {
    raiseDispute,
    listForUser,
    adminListAll,
    adminResolveDispute,
    DISPUTE_TYPES,
    sql,
  };
}

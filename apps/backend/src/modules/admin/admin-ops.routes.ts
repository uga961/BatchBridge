import crypto from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ERROR_CODES } from '@batchbridge/shared';
import { withImmediateTransaction, type DbContext } from '../../database/client.js';
import {
  allocationEvents,
  allocations,
  backgroundJobs,
  collectionRequests,
  dailyCollectorLenderLocks,
  drawResults,
  drawSessions,
  invitations,
  lenderAvailability,
  systemSettings,
} from '../../database/schema.js';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { AppError, okResponse } from '../../middleware/error-handler.js';
import { recordAuditLog } from '../../services/audit.service.js';
import type { Clock } from '../../services/settings.service.js';

const dateParamSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD'),
});

export function registerAdminOpsRoutes(
  app: FastifyInstance,
  dbCtx: DbContext,
  guards: AuthGuards,
  clock: Clock,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/admin/operations/:date',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'Daily operations dashboard for an operating weekday',
        security: [{ bearerAuth: [] }],
        params: dateParamSchema,
      },
    },
    async (request) => {
      const targetDate = request.params.date;

      const lenders = await dbCtx.db
        .select()
        .from(lenderAvailability)
        .where(eq(lenderAvailability.participationDate, targetDate));
      const collectors = await dbCtx.db
        .select()
        .from(collectionRequests)
        .where(eq(collectionRequests.participationDate, targetDate));
      const draw = await dbCtx.db
        .select()
        .from(drawSessions)
        .where(eq(drawSessions.drawDate, targetDate))
        .limit(1);
      const results = draw[0]
        ? await dbCtx.db
            .select()
            .from(drawResults)
            .where(eq(drawResults.drawSessionId, draw[0].id))
        : [];
      const dayInvitations = await dbCtx.db
        .select()
        .from(invitations)
        .where(eq(invitations.allocationDate, targetDate));
      const dayAllocations = await dbCtx.db
        .select()
        .from(allocations)
        .where(eq(allocations.allocationDate, targetDate));

      const unallocatedPaise = lenders.reduce(
        (sum, l) => sum + l.remainingAmountPaise,
        0,
      );

      return okResponse(request, {
        date: targetDate,
        activeLenders: lenders,
        collectorRequests: collectors,
        drawSession: draw[0] ?? null,
        drawResults: results,
        invitations: dayInvitations,
        expiredInvitations: dayInvitations.filter((i) => i.status === 'EXPIRED'),
        allocations: dayAllocations,
        unallocatedPaise,
      });
    },
  );

  r.post(
    '/admin/allocations/:id/cancel',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'Cancel an invalid allocation with mandatory reason and audit log',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
        body: z.object({ reason: z.string().trim().min(5).max(500) }),
      },
    },
    async (request) => {
      const actor = request.authUser!;
      const allocId = request.params.id;
      const nowIso = clock.now().toISOString();

      await withImmediateTransaction(dbCtx, async (tx) => {
        const rows = await tx
          .select()
          .from(allocations)
          .where(eq(allocations.id, allocId))
          .limit(1);
        const alloc = rows[0];
        if (!alloc) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Allocation not found');
        }
        if (alloc.status === 'COMPLETED' || alloc.status === 'CANCELLED') {
          throw new AppError(
            409,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            `Cannot cancel allocation in ${alloc.status} status`,
          );
        }

        const restorePaise =
          alloc.acceptedAmountPaise > 0
            ? alloc.acceptedAmountPaise
            : alloc.offeredAmountPaise;

        await tx
          .update(allocations)
          .set({ status: 'CANCELLED', updatedAt: nowIso })
          .where(eq(allocations.id, allocId));

        await tx
          .update(invitations)
          .set({ status: 'CANCELLED', respondedAt: nowIso })
          .where(
            and(
              eq(invitations.allocationId, allocId),
              eq(invitations.status, 'PENDING'),
            ),
          );

        if (alloc.lenderAvailabilityId) {
          await tx
            .update(lenderAvailability)
            .set({
              remainingAmountPaise: sql`${lenderAvailability.remainingAmountPaise} + ${restorePaise}`,
              status: 'PARTIALLY_ALLOCATED',
              updatedAt: nowIso,
            })
            .where(eq(lenderAvailability.id, alloc.lenderAvailabilityId));
        }

        if (alloc.collectionRequestId) {
          await tx
            .update(collectionRequests)
            .set({
              allocatedAmountPaise: sql`MAX(0, ${collectionRequests.allocatedAmountPaise} - ${restorePaise})`,
              status: 'OPEN',
              updatedAt: nowIso,
            })
            .where(eq(collectionRequests.id, alloc.collectionRequestId));
        }

        await tx
          .delete(dailyCollectorLenderLocks)
          .where(
            and(
              eq(dailyCollectorLenderLocks.collectorUserId, alloc.collectorUserId),
              eq(dailyCollectorLenderLocks.allocationDate, alloc.allocationDate),
            ),
          );

        await tx.insert(allocationEvents).values({
          id: crypto.randomUUID(),
          allocationId: alloc.id,
          drawSessionId: alloc.drawSessionId,
          lenderUserId: alloc.lenderUserId,
          collectorUserId: alloc.collectorUserId,
          allocationDate: alloc.allocationDate,
          eventType: 'ADMIN_CANCELLED',
          amountPaise: restorePaise,
          currency: 'INR',
          previousBalancePaise: 0,
          newBalancePaise: restorePaise,
          confirmationStatus: 'CANCELLED',
          initiatingUserId: actor.userId,
          metadataJson: JSON.stringify({ reason: request.body.reason }),
          createdAt: nowIso,
        });

        await recordAuditLog(tx, {
          actorUserId: actor.userId,
          actorRole: actor.adminTier ?? 'ADMIN',
          action: 'ALLOCATION_CANCELLED',
          entityType: 'allocation',
          entityId: allocId,
          reason: request.body.reason,
          before: { status: alloc.status },
          after: { status: 'CANCELLED', restoredPaise: restorePaise },
          requestId: request.id,
          ipAddress: request.ip,
        });
      });

      return okResponse(request, { allocationId: allocId, status: 'CANCELLED' });
    },
  );

  r.get(
    '/admin/reconciliation/:date',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'Verify financial balance reconciliation for a date',
        security: [{ bearerAuth: [] }],
        params: dateParamSchema,
      },
    },
    async (request) => {
      const targetDate = request.params.date;
      const lenders = await dbCtx.db
        .select()
        .from(lenderAvailability)
        .where(eq(lenderAvailability.participationDate, targetDate));
      const dayAllocs = await dbCtx.db
        .select()
        .from(allocations)
        .where(eq(allocations.allocationDate, targetDate));

      const totalDeclaredPaise = lenders.reduce(
        (s, l) => s + l.declaredAmountPaise,
        0,
      );
      const totalRemainingPaise = lenders.reduce(
        (s, l) => s + l.remainingAmountPaise,
        0,
      );
      const totalActiveAllocatedPaise = dayAllocs
        .filter(
          (a) =>
            a.status !== 'DECLINED' &&
            a.status !== 'EXPIRED' &&
            a.status !== 'CANCELLED',
        )
        .reduce(
          (s, a) =>
            s + (a.acceptedAmountPaise > 0 ? a.acceptedAmountPaise : a.offeredAmountPaise),
          0,
        );
      const totalCompletedPaise = dayAllocs
        .filter((a) => a.status === 'COMPLETED')
        .reduce((s, a) => s + a.acceptedAmountPaise, 0);

      const discrepancyPaise =
        totalDeclaredPaise - (totalRemainingPaise + totalActiveAllocatedPaise);

      return okResponse(request, {
        date: targetDate,
        totalDeclaredPaise,
        totalRemainingPaise,
        totalActiveAllocatedPaise,
        totalCompletedPaise,
        discrepancyPaise,
        balanced: discrepancyPaise === 0,
      });
    },
  );

  r.get(
    '/admin/settings',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'List all configurable system settings',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const rows = await dbCtx.db.select().from(systemSettings);
      return okResponse(request, { settings: rows });
    },
  );

  r.put(
    '/admin/settings/:key',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'Update a system setting with mandatory audit reason',
        security: [{ bearerAuth: [] }],
        params: z.object({ key: z.string().min(2).max(100) }),
        body: z.object({
          value: z.unknown(),
          reason: z.string().trim().min(3).max(300),
        }),
      },
    },
    async (request) => {
      const actor = request.authUser!;
      const key = request.params.key;
      const nowIso = clock.now().toISOString();

      await withImmediateTransaction(dbCtx, async (tx) => {
        const existing = await tx
          .select()
          .from(systemSettings)
          .where(eq(systemSettings.key, key))
          .limit(1);
        if (!existing[0]) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, `Setting ${key} not found`);
        }

        const newJson = JSON.stringify(request.body.value);
        await tx
          .update(systemSettings)
          .set({
            valueJson: newJson,
            updatedBy: actor.userId,
            updatedAt: nowIso,
          })
          .where(eq(systemSettings.key, key));

        await recordAuditLog(tx, {
          actorUserId: actor.userId,
          actorRole: actor.adminTier ?? 'ADMIN',
          action: 'SYSTEM_SETTING_UPDATED',
          entityType: 'system_setting',
          entityId: key,
          reason: request.body.reason,
          before: existing[0].valueJson,
          after: newJson,
          requestId: request.id,
          ipAddress: request.ip,
        });
      });

      return okResponse(request, { key, updated: true });
    },
  );

  r.get(
    '/admin/jobs',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'Monitor durable background jobs',
        security: [{ bearerAuth: [] }],
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(200).default(50),
        }),
      },
    },
    async (request) => {
      const jobs = await dbCtx.db
        .select()
        .from(backgroundJobs)
        .orderBy(desc(backgroundJobs.scheduledAt))
        .limit(request.query.limit);
      return okResponse(request, { jobs });
    },
  );

  r.post(
    '/admin/jobs/:id/retry',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'Manually retry a failed background job',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
      },
    },
    async (request) => {
      const nowIso = clock.now().toISOString();
      await dbCtx.db
        .update(backgroundJobs)
        .set({
          status: 'PENDING',
          scheduledAt: nowIso,
          lockedBy: null,
          lockedUntil: null,
          updatedAt: nowIso,
        })
        .where(eq(backgroundJobs.id, request.params.id));

      return okResponse(request, { jobId: request.params.id, status: 'PENDING' });
    },
  );
}

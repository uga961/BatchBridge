import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { DbContext } from '../../database/client.js';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { okResponse } from '../../middleware/error-handler.js';
import { recordAuditLog } from '../../services/audit.service.js';
import type { createDrawEngineService } from './draw-engine.service.js';

const dateParamSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD'),
});

export function registerDrawsRoutes(
  app: FastifyInstance,
  drawService: ReturnType<typeof createDrawEngineService>,
  dbCtx: DbContext,
  guards: AuthGuards,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/draws/:date',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Draws'],
        summary: 'Get user-safe draw summary for an operating weekday',
        security: [{ bearerAuth: [] }],
        params: dateParamSchema,
      },
    },
    async (request) => {
      const draw = await drawService.getDrawSummaryForDate(request.params.date);
      return okResponse(request, { draw });
    },
  );

  r.post(
    '/admin/draws/:date/trigger',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'Manually trigger or idempotently inspect daily draw for date',
        security: [{ bearerAuth: [] }],
        params: dateParamSchema,
        body: z.object({ reason: z.string().trim().min(3).max(300) }),
      },
    },
    async (request) => {
      const result = await drawService.executeDailyDraw(request.params.date);
      await recordAuditLog(dbCtx.db, {
        actorUserId: request.authUser!.userId,
        actorRole: request.authUser!.adminTier ?? 'ADMIN',
        action: 'DRAW_TRIGGERED_MANUAL',
        entityType: 'draw_session',
        entityId: result.drawSession.id,
        reason: request.body.reason,
        after: { drawDate: request.params.date, alreadyExecuted: result.alreadyExecuted },
        requestId: request.id,
        ipAddress: request.ip,
      });
      return okResponse(request, {
        alreadyExecuted: result.alreadyExecuted,
        drawSession: {
          id: result.drawSession.id,
          drawDate: result.drawSession.drawDate,
          status: result.drawSession.status,
          totalLenders: result.drawSession.totalLenders,
          totalEligibleCollectors: result.drawSession.totalEligibleCollectors,
          assignedCount: result.drawSession.assignedCount,
          unallocatedLenderPaise: result.drawSession.unallocatedLenderPaise,
        },
      });
    },
  );
}

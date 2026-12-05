import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { DISPUTE_TYPES } from '@batchbridge/shared';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { okResponse } from '../../middleware/error-handler.js';
import type { createDisputesService } from './disputes.service.js';

export function registerDisputesRoutes(
  app: FastifyInstance,
  service: ReturnType<typeof createDisputesService>,
  guards: AuthGuards,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.post(
    '/disputes',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Disputes'],
        summary: 'Raise a dispute on an allocation',
        security: [{ bearerAuth: [] }],
        body: z.object({
          allocationId: z.string().uuid(),
          disputeType: z.enum(DISPUTE_TYPES),
          description: z.string().trim().min(5).max(500),
        }),
      },
    },
    async (request, reply) => {
      const result = await service.raiseDispute(
        request.authUser!.userId,
        request.body,
      );
      return reply.status(201).send(okResponse(request, result));
    },
  );

  r.get(
    '/disputes',
    {
      preHandler: [guards.requireAuth],
      schema: {
        tags: ['Disputes'],
        summary: 'List disputes raised by current user',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const items = await service.listForUser(request.authUser!.userId);
      return okResponse(request, { disputes: items });
    },
  );

  r.get(
    '/admin/disputes',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'List all disputes for admin review',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const items = await service.adminListAll();
      return okResponse(request, { disputes: items });
    },
  );

  r.post(
    '/admin/disputes/:id/resolve',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'Resolve a dispute with mandatory audit reason',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
        body: z.object({
          outcome: z.enum(['RESOLVED_COMPLETED', 'RESOLVED_CANCELLED']),
          resolutionNotes: z.string().trim().min(3).max(500),
        }),
      },
    },
    async (request) => {
      const auth = request.authUser!;
      const result = await service.adminResolveDispute(
        auth.userId,
        auth.adminTier ?? 'ADMIN',
        request.params.id,
        {
          ...request.body,
          requestId: request.id,
          ipAddress: request.ip,
        },
      );
      return okResponse(request, result);
    },
  );
}

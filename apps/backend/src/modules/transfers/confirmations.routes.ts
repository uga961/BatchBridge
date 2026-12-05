import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { okResponse } from '../../middleware/error-handler.js';
import type { createConfirmationsService } from './confirmations.service.js';

export function registerConfirmationRoutes(
  app: FastifyInstance,
  service: ReturnType<typeof createConfirmationsService>,
  guards: AuthGuards,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.post(
    '/confirmations/:allocationId/lender',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Transfers'],
        summary: 'Lender confirms actual transfer sent',
        security: [{ bearerAuth: [] }],
        params: z.object({ allocationId: z.string().uuid() }),
        body: z.object({ note: z.string().trim().max(300).optional() }).nullish(),
      },
    },
    async (request) => {
      const idempotencyKey = request.headers['idempotency-key'];
      const result = await service.confirmTransfer(
        request.authUser!.userId,
        request.params.allocationId,
        'LENDER',
        {
          note: request.body?.note,
          idempotencyKey:
            typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
        },
      );
      return okResponse(request, result);
    },
  );

  r.post(
    '/confirmations/:allocationId/collector',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Transfers'],
        summary: 'Collector confirms actual transfer received',
        security: [{ bearerAuth: [] }],
        params: z.object({ allocationId: z.string().uuid() }),
        body: z.object({ note: z.string().trim().max(300).optional() }).nullish(),
      },
    },
    async (request) => {
      const idempotencyKey = request.headers['idempotency-key'];
      const result = await service.confirmTransfer(
        request.authUser!.userId,
        request.params.allocationId,
        'COLLECTOR',
        {
          note: request.body?.note,
          idempotencyKey:
            typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
        },
      );
      return okResponse(request, result);
    },
  );
}

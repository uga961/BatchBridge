import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { okResponse } from '../../middleware/error-handler.js';
import type { createPartialService } from './partial.service.js';

const dateParamSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD'),
});

export function registerAllocationRoutes(
  app: FastifyInstance,
  partialService: ReturnType<typeof createPartialService>,
  guards: AuthGuards,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/collectors/offers/:date',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Allocations'],
        summary: 'List released partial offers eligible for the collector on a weekday',
        security: [{ bearerAuth: [] }],
        params: dateParamSchema,
      },
    },
    async (request) => {
      const offers = await partialService.listAvailableOffers(
        request.authUser!.userId,
        request.params.date,
      );
      return okResponse(request, { offers });
    },
  );

  r.post(
    '/allocations/partial/:availabilityId/claim',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Allocations'],
        summary: 'Atomically claim released remaining partial balance',
        security: [{ bearerAuth: [] }],
        params: z.object({ availabilityId: z.string().uuid() }),
        body: z
          .object({
            claimAmountPaise: z.number().int().positive().optional(),
          })
          .nullish(),
      },
    },
    async (request) => {
      const idempotencyKey = request.headers['idempotency-key'];
      const result = await partialService.claimPartialOffer(
        request.authUser!.userId,
        request.params.availabilityId,
        {
          claimAmountPaise: request.body?.claimAmountPaise,
          idempotencyKey:
            typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
        },
      );
      return okResponse(request, result);
    },
  );

  r.get(
    '/allocations/:id',
    {
      preHandler: [guards.requireAuth],
      schema: {
        tags: ['Allocations'],
        summary: 'Get allocation details and immutable ledger events',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
      },
    },
    async (request) => {
      const auth = request.authUser!;
      const isAdmin =
        auth.roles.includes('ADMIN') || auth.roles.includes('SUPER_ADMIN');
      const data = await partialService.getAllocationDetails(
        auth.userId,
        isAdmin,
        request.params.id,
      );
      return okResponse(request, data);
    },
  );
}

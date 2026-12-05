import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { okResponse } from '../../middleware/error-handler.js';
import type { createContributionsService } from './contributions.service.js';

export function registerContributionsRoutes(
  app: FastifyInstance,
  service: ReturnType<typeof createContributionsService>,
  guards: AuthGuards,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/contributions/ad-hoc',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Contributions'],
        summary: 'List voluntary ad-hoc contributions by the lender',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const items = await service.listAdHoc(request.authUser!.userId);
      return okResponse(request, { contributions: items });
    },
  );

  r.post(
    '/contributions/ad-hoc',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Contributions'],
        summary: 'Create a voluntary ad-hoc contribution and match an eligible collector',
        security: [{ bearerAuth: [] }],
        body: z.object({
          contributionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          amountPaise: z.number().int().positive(),
        }),
      },
    },
    async (request, reply) => {
      const idempotencyKey = request.headers['idempotency-key'];
      const result = await service.createAdHoc(request.authUser!.userId, {
        ...request.body,
        idempotencyKey:
          typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
      });
      return reply.status(201).send(okResponse(request, result));
    },
  );
}

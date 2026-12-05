import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { PREFERRED_TIMES } from '@batchbridge/shared';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { okResponse } from '../../middleware/error-handler.js';
import type { createCollectorsService } from './collectors.service.js';

const dateParamSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD'),
});

export function registerCollectorsRoutes(
  app: FastifyInstance,
  service: ReturnType<typeof createCollectorsService>,
  guards: AuthGuards,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/collectors/requests/:date',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Collectors'],
        summary: 'Get collector request for a specific weekday',
        security: [{ bearerAuth: [] }],
        params: dateParamSchema,
      },
    },
    async (request) => {
      const req = await service.getRequestForDate(
        request.authUser!.userId,
        request.params.date,
      );
      return okResponse(request, { request: req });
    },
  );

  r.put(
    '/collectors/requests/:date',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Collectors'],
        summary: 'Submit or update collection request for an operating weekday',
        security: [{ bearerAuth: [] }],
        params: dateParamSchema,
        body: z.object({
          requestedAmountPaise: z.number().int().positive(),
          preferredTime: z.enum(PREFERRED_TIMES),
          notes: z.string().trim().max(300).optional().nullable(),
        }),
      },
    },
    async (request) => {
      const req = await service.upsertRequest(
        request.authUser!.userId,
        request.params.date,
        request.body,
      );
      return okResponse(request, { request: req });
    },
  );

  r.delete(
    '/collectors/requests/:date',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Collectors'],
        summary: 'Withdraw/reject own open collection request',
        security: [{ bearerAuth: [] }],
        params: dateParamSchema,
      },
    },
    async (request) => {
      const result = await service.withdrawRequest(
        request.authUser!.userId,
        request.params.date,
      );
      return okResponse(request, result);
    },
  );

  r.get(
    '/collectors/allocations',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Collectors'],
        summary: 'View collector allocation history and current assignments',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const allocations = await service.getAllocationsForCollector(
        request.authUser!.userId,
      );
      return okResponse(request, { allocations });
    },
  );
}

import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { okResponse } from '../../middleware/error-handler.js';
import type { createAvailabilityService } from './availability.service.js';

const dateParamSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD'),
});

export function registerAvailabilityRoutes(
  app: FastifyInstance,
  service: ReturnType<typeof createAvailabilityService>,
  guards: AuthGuards,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/availability/:date',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Availability'],
        summary: 'Get lender availability for a specific weekday',
        security: [{ bearerAuth: [] }],
        params: dateParamSchema,
      },
    },
    async (request) => {
      const data = await service.getForDate(
        request.authUser!.userId,
        request.params.date,
      );
      return okResponse(request, { availability: data });
    },
  );

  r.put(
    '/availability/:date',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Availability'],
        summary: 'Declare or update lender availability in integer paise before 17:00 IST cutoff',
        security: [{ bearerAuth: [] }],
        params: dateParamSchema,
        body: z.object({
          amountPaise: z.number().int().positive(),
        }),
      },
    },
    async (request) => {
      const data = await service.declareForDate(
        request.authUser!.userId,
        request.params.date,
        request.body.amountPaise,
      );
      return okResponse(request, { availability: data });
    },
  );

  r.post(
    '/availability/:date/withdraw',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Availability'],
        summary: 'Withdraw lender availability before 17:00 IST cutoff',
        security: [{ bearerAuth: [] }],
        params: dateParamSchema,
      },
    },
    async (request) => {
      const data = await service.withdrawForDate(
        request.authUser!.userId,
        request.params.date,
      );
      return okResponse(request, data);
    },
  );
}

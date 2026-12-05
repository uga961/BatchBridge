import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { PARTICIPATION_ROLES } from '@batchbridge/shared';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { okResponse } from '../../middleware/error-handler.js';
import type { createParticipationService } from './participation.service.js';

const dateParamSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD'),
});

export function registerParticipationRoutes(
  app: FastifyInstance,
  service: ReturnType<typeof createParticipationService>,
  guards: AuthGuards,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/participation/overview',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Participation'],
        summary: 'Get current IST date, deadlines, and upcoming weekday role reservations',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const data = await service.getOverview(request.authUser!.userId);
      return okResponse(request, data);
    },
  );

  r.put(
    '/participation/:date/role',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Participation'],
        summary: 'Reserve daily role (LENDER or COLLECTOR) for an operating weekday',
        security: [{ bearerAuth: [] }],
        params: dateParamSchema,
        body: z.object({ role: z.enum(PARTICIPATION_ROLES) }),
      },
    },
    async (request) => {
      const data = await service.setRole(
        request.authUser!.userId,
        request.params.date,
        request.body.role,
      );
      return okResponse(request, data);
    },
  );

  r.delete(
    '/participation/:date',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Participation'],
        summary: 'Withdraw daily role reservation before cutoff',
        security: [{ bearerAuth: [] }],
        params: dateParamSchema,
      },
    },
    async (request) => {
      const data = await service.withdrawParticipation(
        request.authUser!.userId,
        request.params.date,
      );
      return okResponse(request, data);
    },
  );
}

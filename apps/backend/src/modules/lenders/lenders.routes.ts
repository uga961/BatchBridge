import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { okResponse } from '../../middleware/error-handler.js';
import type { createLendersService } from './lenders.service.js';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export function registerLendersRoutes(
  app: FastifyInstance,
  service: ReturnType<typeof createLendersService>,
  guards: AuthGuards,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/lenders/schedules',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Lenders'],
        summary: 'List lender calendar range schedules',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const schedules = await service.listSchedules(request.authUser!.userId);
      return okResponse(request, { schedules });
    },
  );

  r.post(
    '/lenders/schedules',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Lenders'],
        summary: 'Set lending role and amount across a calendar date range (Mon–Fri only)',
        security: [{ bearerAuth: [] }],
        body: z.object({
          startDate: dateStr,
          endDate: dateStr,
          amountPaise: z.number().int().positive(),
        }),
      },
    },
    async (request, reply) => {
      const result = await service.createSchedule(
        request.authUser!.userId,
        request.body,
      );
      return reply.status(201).send(okResponse(request, result));
    },
  );

  r.delete(
    '/lenders/schedules/:id',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Lenders'],
        summary: 'Cancel future unfrozen dates in a lender calendar schedule',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
      },
    },
    async (request) => {
      const result = await service.cancelSchedule(
        request.authUser!.userId,
        request.params.id,
      );
      return okResponse(request, result);
    },
  );

  r.get(
    '/lenders/priorities',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Lenders'],
        summary: 'Get lender ordered collector priority list',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const priorities = await service.getPriorities(request.authUser!.userId);
      return okResponse(request, { priorities });
    },
  );

  r.put(
    '/lenders/priorities',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Lenders'],
        summary: 'Update lender preferred collector priority list for future draws',
        security: [{ bearerAuth: [] }],
        body: z.object({
          priorities: z
            .array(
              z.object({
                targetCollectorUserId: z.string().uuid(),
                rankOrder: z.number().int().positive(),
              }),
            )
            .max(100),
        }),
      },
    },
    async (request) => {
      const priorities = await service.replacePriorities(
        request.authUser!.userId,
        request.body.priorities,
      );
      return okResponse(request, { priorities });
    },
  );

  r.get(
    '/lenders/assignments',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Lenders'],
        summary: 'View allocations funded by this lender',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const assignments = await service.getAssignments(request.authUser!.userId);
      return okResponse(request, { assignments });
    },
  );
}

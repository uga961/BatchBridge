import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { okResponse } from '../../middleware/error-handler.js';
import type { createInvitationsService } from './invitations.service.js';

export function registerInvitationRoutes(
  app: FastifyInstance,
  service: ReturnType<typeof createInvitationsService>,
  guards: AuthGuards,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/invitations',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Invitations'],
        summary: 'List invitations received by the authenticated collector',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const items = await service.listForCollector(request.authUser!.userId);
      return okResponse(request, { invitations: items });
    },
  );

  r.post(
    '/invitations/:id/accept',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Invitations'],
        summary: 'Accept an invitation (supports full or partial amount)',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
        body: z
          .object({
            acceptedAmountPaise: z.number().int().positive().optional(),
          })
          .nullish(),
      },
    },
    async (request) => {
      const idempotencyKey = request.headers['idempotency-key'];
      const result = await service.acceptInvitation(
        request.authUser!.userId,
        request.params.id,
        {
          acceptedAmountPaise: request.body?.acceptedAmountPaise,
          idempotencyKey:
            typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
        },
      );
      return okResponse(request, result);
    },
  );

  r.post(
    '/invitations/:id/decline',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Invitations'],
        summary: 'Decline/reject an invitation (releases reservation and triggers reassignment)',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
        body: z
          .object({
            reason: z.string().trim().max(300).optional(),
          })
          .nullish(),
      },
    },
    async (request) => {
      const idempotencyKey = request.headers['idempotency-key'];
      const result = await service.declineInvitation(
        request.authUser!.userId,
        request.params.id,
        {
          reason: request.body?.reason,
          idempotencyKey:
            typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
        },
      );
      return okResponse(request, result);
    },
  );
}

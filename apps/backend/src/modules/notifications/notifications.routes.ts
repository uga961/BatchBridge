import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { DbContext } from '../../database/client.js';
import { notifications } from '../../database/schema.js';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { okResponse } from '../../middleware/error-handler.js';

export function registerNotificationRoutes(
  app: FastifyInstance,
  dbCtx: DbContext,
  guards: AuthGuards,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/notifications',
    {
      preHandler: [guards.requireAuth],
      schema: {
        tags: ['Notifications'],
        summary: 'List authenticated user notification inbox with unread count',
        security: [{ bearerAuth: [] }],
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(100).default(50),
        }),
      },
    },
    async (request) => {
      const userId = request.authUser!.userId;
      const items = await dbCtx.db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, userId))
        .orderBy(desc(notifications.createdAt))
        .limit(request.query.limit);

      const unreadCount = items.filter((n) => !n.isRead).length;
      return okResponse(request, { notifications: items, unreadCount });
    },
  );

  r.patch(
    '/notifications/:id/read',
    {
      preHandler: [guards.requireAuth],
      schema: {
        tags: ['Notifications'],
        summary: 'Mark a notification read',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
      },
    },
    async (request) => {
      const nowIso = new Date().toISOString();
      await dbCtx.db
        .update(notifications)
        .set({ isRead: true, readAt: nowIso })
        .where(
          and(
            eq(notifications.id, request.params.id),
            eq(notifications.userId, request.authUser!.userId),
          ),
        );
      return okResponse(request, { read: true });
    },
  );

  r.post(
    '/notifications/read-all',
    {
      preHandler: [guards.requireAuth],
      schema: {
        tags: ['Notifications'],
        summary: 'Mark all user notifications read',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const nowIso = new Date().toISOString();
      await dbCtx.db
        .update(notifications)
        .set({ isRead: true, readAt: nowIso })
        .where(
          and(
            eq(notifications.userId, request.authUser!.userId),
            eq(notifications.isRead, false),
          ),
        );
      return okResponse(request, { readAll: true });
    },
  );
}

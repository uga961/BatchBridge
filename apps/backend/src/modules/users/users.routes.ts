import crypto from 'node:crypto';
import { and, eq, like, ne, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { DbContext } from '../../database/client.js';
import { notificationDevices, users } from '../../database/schema.js';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { okResponse } from '../../middleware/error-handler.js';

export function registerUserRoutes(
  app: FastifyInstance,
  dbCtx: DbContext,
  guards: AuthGuards,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/users/me',
    {
      preHandler: [guards.requireAuth],
      schema: {
        tags: ['Users'],
        summary: 'Get authenticated user profile and status',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const auth = request.authUser!;
      return okResponse(request, {
        id: auth.userId,
        employeeId: auth.employeeId,
        email: auth.email,
        fullName: auth.fullName,
        status: auth.status,
        emailVerified: auth.emailVerified,
        roles: auth.roles,
        adminTier: auth.adminTier,
      });
    },
  );

  r.patch(
    '/users/me',
    {
      preHandler: [guards.requireAuth],
      schema: {
        tags: ['Users'],
        summary: 'Update current user display name',
        security: [{ bearerAuth: [] }],
        body: z.object({
          fullName: z.string().trim().min(2).max(120),
        }),
      },
    },
    async (request) => {
      const auth = request.authUser!;
      const nowIso = new Date().toISOString();
      await dbCtx.db
        .update(users)
        .set({ fullName: request.body.fullName, updatedAt: nowIso })
        .where(eq(users.id, auth.userId));

      return okResponse(request, {
        id: auth.userId,
        fullName: request.body.fullName,
      });
    },
  );

  r.get(
    '/users/approved',
    {
      preHandler: [guards.requireApprovedAndVerified],
      schema: {
        tags: ['Users'],
        summary: 'Search approved participants by name or employee ID (excluding self)',
        security: [{ bearerAuth: [] }],
        querystring: z.object({
          q: z.string().trim().max(80).optional(),
          limit: z.coerce.number().int().min(1).max(50).default(20),
        }),
      },
    },
    async (request) => {
      const auth = request.authUser!;
      const q = request.query.q?.trim();
      const baseCond = and(
        eq(users.status, 'APPROVED'),
        ne(users.id, auth.userId),
      );

      const whereClause = q
        ? and(
            baseCond,
            or(
              like(users.employeeId, `%${q.toUpperCase()}%`),
              like(users.fullName, `%${q}%`),
            ),
          )
        : baseCond;

      const rows = await dbCtx.db
        .select({
          id: users.id,
          employeeId: users.employeeId,
          fullName: users.fullName,
        })
        .from(users)
        .where(whereClause)
        .limit(request.query.limit);

      return okResponse(request, { users: rows });
    },
  );

  r.post(
    '/users/me/devices',
    {
      preHandler: [guards.requireAuth],
      schema: {
        tags: ['Users'],
        summary: 'Register or refresh Android FCM device token',
        security: [{ bearerAuth: [] }],
        body: z.object({
          fcmToken: z.string().min(10).max(512),
          deviceName: z.string().max(120).optional(),
          appVersion: z.string().max(40).optional(),
        }),
      },
    },
    async (request) => {
      const auth = request.authUser!;
      const nowIso = new Date().toISOString();
      const existing = await dbCtx.db
        .select({ id: notificationDevices.id })
        .from(notificationDevices)
        .where(eq(notificationDevices.fcmToken, request.body.fcmToken))
        .limit(1);

      if (existing[0]) {
        await dbCtx.db
          .update(notificationDevices)
          .set({
            userId: auth.userId,
            deviceName: request.body.deviceName ?? null,
            appVersion: request.body.appVersion ?? null,
            isActive: true,
            lastSeenAt: nowIso,
            updatedAt: nowIso,
          })
          .where(eq(notificationDevices.id, existing[0].id));
        return okResponse(request, { deviceId: existing[0].id, registered: true });
      }

      const deviceId = crypto.randomUUID();
      await dbCtx.db.insert(notificationDevices).values({
        id: deviceId,
        userId: auth.userId,
        fcmToken: request.body.fcmToken,
        platform: 'ANDROID',
        deviceName: request.body.deviceName ?? null,
        appVersion: request.body.appVersion ?? null,
        isActive: true,
        lastSeenAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      return okResponse(request, { deviceId, registered: true });
    },
  );
}

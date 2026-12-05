import crypto from 'node:crypto';
import { and, desc, eq, isNull, like, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ACCOUNT_STATUSES, ADMIN_TIERS, ERROR_CODES } from '@batchbridge/shared';
import { withImmediateTransaction, type DbContext } from '../../database/client.js';
import {
  adminUsers,
  auditLogs,
  registrationRequests,
  userRoles,
  userSessions,
  users,
} from '../../database/schema.js';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { AppError, okResponse } from '../../middleware/error-handler.js';
import { recordAuditLog } from '../../services/audit.service.js';
import { createNotification } from '../../services/notification.service.js';

export function registerAdminUserRoutes(
  app: FastifyInstance,
  dbCtx: DbContext,
  guards: AuthGuards,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/admin/users',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'List and search registered users by employee ID, email, or status',
        security: [{ bearerAuth: [] }],
        querystring: z.object({
          status: z.enum(ACCOUNT_STATUSES).optional(),
          q: z.string().trim().max(100).optional(),
          limit: z.coerce.number().int().min(1).max(100).default(50),
        }),
      },
    },
    async (request) => {
      const conditions = [];
      if (request.query.status) {
        conditions.push(eq(users.status, request.query.status));
      }
      if (request.query.q) {
        const q = request.query.q;
        conditions.push(
          or(
            like(users.employeeId, `%${q.toUpperCase()}%`),
            like(users.fullName, `%${q}%`),
            like(users.email, `%${q.toLowerCase()}%`),
          )!,
        );
      }

      const rows = await dbCtx.db
        .select({
          id: users.id,
          employeeId: users.employeeId,
          email: users.email,
          fullName: users.fullName,
          status: users.status,
          emailVerifiedAt: users.emailVerifiedAt,
          approvedBy: users.approvedBy,
          approvedAt: users.approvedAt,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(users.createdAt))
        .limit(request.query.limit);

      return okResponse(request, { users: rows });
    },
  );

  r.post(
    '/admin/users/:id/approve',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'Approve a pending user registration (self-approval forbidden)',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
        body: z.object({ notes: z.string().max(300).optional() }).nullish(),
      },
    },
    async (request) => {
      const actor = request.authUser!;
      const targetId = request.params.id;
      if (actor.userId === targetId) {
        throw new AppError(
          403,
          ERROR_CODES.SELF_APPROVAL_FORBIDDEN,
          'An account can never approve itself',
        );
      }

      const nowIso = new Date().toISOString();
      await withImmediateTransaction(dbCtx, async (tx) => {
        const rows = await tx
          .select()
          .from(users)
          .where(eq(users.id, targetId))
          .limit(1);
        const target = rows[0];
        if (!target) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'User not found');
        }
        if (target.status !== 'PENDING') {
          throw new AppError(
            409,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            `Cannot approve user in ${target.status} status`,
          );
        }

        await tx
          .update(users)
          .set({
            status: 'APPROVED',
            approvedBy: actor.userId,
            approvedAt: nowIso,
            updatedAt: nowIso,
          })
          .where(eq(users.id, targetId));

        await tx
          .update(registrationRequests)
          .set({
            reviewedBy: actor.userId,
            reviewedAt: nowIso,
            decision: 'APPROVED',
            notes: request.body?.notes ?? null,
          })
          .where(eq(registrationRequests.userId, targetId));

        await createNotification(tx, {
          userId: targetId,
          eventType: 'REGISTRATION_APPROVED',
          title: 'Account approved',
          body: 'Your BatchBridge account has been approved. You can now participate.',
          deepLink: '/dashboard',
          dedupeKey: `reg-approved:${targetId}:${nowIso}`,
        });

        await recordAuditLog(tx, {
          actorUserId: actor.userId,
          actorRole: actor.adminTier ?? 'ADMIN',
          action: 'USER_APPROVED',
          entityType: 'user',
          entityId: targetId,
          reason: request.body?.notes ?? 'Registration approved',
          before: { status: target.status },
          after: { status: 'APPROVED' },
          requestId: request.id,
          ipAddress: request.ip,
        });
      });

      return okResponse(request, { userId: targetId, status: 'APPROVED' });
    },
  );

  r.post(
    '/admin/users/:id/reject',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'Reject a pending user registration',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
        body: z.object({ reason: z.string().trim().min(3).max(300) }),
      },
    },
    async (request) => {
      const actor = request.authUser!;
      const targetId = request.params.id;
      if (actor.userId === targetId) {
        throw new AppError(
          403,
          ERROR_CODES.SELF_APPROVAL_FORBIDDEN,
          'An account cannot reject itself',
        );
      }

      const nowIso = new Date().toISOString();
      await withImmediateTransaction(dbCtx, async (tx) => {
        const rows = await tx
          .select()
          .from(users)
          .where(eq(users.id, targetId))
          .limit(1);
        const target = rows[0];
        if (!target) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'User not found');
        }
        if (target.status !== 'PENDING') {
          throw new AppError(
            409,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            `Cannot reject user in ${target.status} status`,
          );
        }

        await tx
          .update(users)
          .set({
            status: 'REJECTED',
            rejectionReason: request.body.reason,
            updatedAt: nowIso,
          })
          .where(eq(users.id, targetId));

        await tx
          .update(registrationRequests)
          .set({
            reviewedBy: actor.userId,
            reviewedAt: nowIso,
            decision: 'REJECTED',
            notes: request.body.reason,
          })
          .where(eq(registrationRequests.userId, targetId));

        await createNotification(tx, {
          userId: targetId,
          eventType: 'REGISTRATION_REJECTED',
          title: 'Registration rejected',
          body: 'Your registration request was declined by an administrator.',
          deepLink: '/auth/rejected',
          dedupeKey: `reg-rejected:${targetId}:${nowIso}`,
        });

        await recordAuditLog(tx, {
          actorUserId: actor.userId,
          actorRole: actor.adminTier ?? 'ADMIN',
          action: 'USER_REJECTED',
          entityType: 'user',
          entityId: targetId,
          reason: request.body.reason,
          before: { status: target.status },
          after: { status: 'REJECTED' },
          requestId: request.id,
          ipAddress: request.ip,
        });
      });

      return okResponse(request, { userId: targetId, status: 'REJECTED' });
    },
  );

  r.post(
    '/admin/users/:id/suspend',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'Suspend an active user account and revoke all active sessions',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
        body: z.object({ reason: z.string().trim().min(3).max(300) }),
      },
    },
    async (request) => {
      const actor = request.authUser!;
      const targetId = request.params.id;
      if (actor.userId === targetId) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Cannot suspend own account');
      }

      const nowIso = new Date().toISOString();
      await withImmediateTransaction(dbCtx, async (tx) => {
        const rows = await tx
          .select()
          .from(users)
          .where(eq(users.id, targetId))
          .limit(1);
        const target = rows[0];
        if (!target) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'User not found');
        }

        await tx
          .update(users)
          .set({ status: 'SUSPENDED', updatedAt: nowIso })
          .where(eq(users.id, targetId));

        await tx
          .update(userSessions)
          .set({ revokedAt: nowIso })
          .where(and(eq(userSessions.userId, targetId), isNull(userSessions.revokedAt)));

        await recordAuditLog(tx, {
          actorUserId: actor.userId,
          actorRole: actor.adminTier ?? 'ADMIN',
          action: 'USER_SUSPENDED',
          entityType: 'user',
          entityId: targetId,
          reason: request.body.reason,
          before: { status: target.status },
          after: { status: 'SUSPENDED' },
          requestId: request.id,
          ipAddress: request.ip,
        });
      });

      return okResponse(request, { userId: targetId, status: 'SUSPENDED' });
    },
  );

  r.post(
    '/admin/users/:id/reactivate',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'Reactivate a suspended or disabled user account',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
        body: z.object({ reason: z.string().trim().min(3).max(300) }),
      },
    },
    async (request) => {
      const actor = request.authUser!;
      const targetId = request.params.id;
      const nowIso = new Date().toISOString();

      await withImmediateTransaction(dbCtx, async (tx) => {
        const rows = await tx
          .select()
          .from(users)
          .where(eq(users.id, targetId))
          .limit(1);
        const target = rows[0];
        if (!target) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'User not found');
        }
        if (target.status !== 'SUSPENDED' && target.status !== 'DISABLED') {
          throw new AppError(
            409,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            `Cannot reactivate user in ${target.status} status`,
          );
        }

        await tx
          .update(users)
          .set({ status: 'APPROVED', updatedAt: nowIso })
          .where(eq(users.id, targetId));

        await recordAuditLog(tx, {
          actorUserId: actor.userId,
          actorRole: actor.adminTier ?? 'ADMIN',
          action: 'USER_REACTIVATED',
          entityType: 'user',
          entityId: targetId,
          reason: request.body.reason,
          before: { status: target.status },
          after: { status: 'APPROVED' },
          requestId: request.id,
          ipAddress: request.ip,
        });
      });

      return okResponse(request, { userId: targetId, status: 'APPROVED' });
    },
  );

  r.post(
    '/admin/users/:id/grant-admin',
    {
      preHandler: [guards.requireSuperAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'Grant role-based admin privileges (SUPER_ADMIN only)',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string().uuid() }),
        body: z.object({
          adminTier: z.enum(ADMIN_TIERS).default('OPS_ADMIN'),
          permissions: z.array(z.string()).default(['users:review', 'ops:view']),
          reason: z.string().trim().min(3).max(300),
        }),
      },
    },
    async (request) => {
      const actor = request.authUser!;
      const targetId = request.params.id;
      const nowIso = new Date().toISOString();

      await withImmediateTransaction(dbCtx, async (tx) => {
        const rows = await tx
          .select()
          .from(users)
          .where(eq(users.id, targetId))
          .limit(1);
        const target = rows[0];
        if (!target || target.status !== 'APPROVED') {
          throw new AppError(
            409,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            'Target user must be an approved user',
          );
        }

        await tx
          .insert(userRoles)
          .values({
            id: crypto.randomUUID(),
            userId: targetId,
            role: request.body.adminTier === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'ADMIN',
            grantedBy: actor.userId,
            grantedAt: nowIso,
          })
          .onConflictDoNothing();

        await tx
          .insert(adminUsers)
          .values({
            userId: targetId,
            adminTier: request.body.adminTier,
            permissionsJson: JSON.stringify(request.body.permissions),
            isActive: true,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .onConflictDoUpdate({
            target: adminUsers.userId,
            set: {
              adminTier: request.body.adminTier,
              permissionsJson: JSON.stringify(request.body.permissions),
              isActive: true,
              updatedAt: nowIso,
            },
          });

        await recordAuditLog(tx, {
          actorUserId: actor.userId,
          actorRole: 'SUPER_ADMIN',
          action: 'ADMIN_ROLE_GRANTED',
          entityType: 'user',
          entityId: targetId,
          reason: request.body.reason,
          after: { adminTier: request.body.adminTier },
          requestId: request.id,
          ipAddress: request.ip,
        });
      });

      return okResponse(request, {
        userId: targetId,
        adminTier: request.body.adminTier,
      });
    },
  );

  r.get(
    '/admin/audit-logs',
    {
      preHandler: [guards.requireAdmin],
      schema: {
        tags: ['Admin'],
        summary: 'View recent immutable audit logs',
        security: [{ bearerAuth: [] }],
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(200).default(50),
        }),
      },
    },
    async (request) => {
      const logs = await dbCtx.db
        .select()
        .from(auditLogs)
        .orderBy(desc(auditLogs.createdAt))
        .limit(request.query.limit);
      return okResponse(request, { logs });
    },
  );
}

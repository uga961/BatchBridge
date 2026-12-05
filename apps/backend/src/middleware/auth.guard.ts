import type { FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { jwtVerify } from 'jose';
import { ERROR_CODES, type AccountStatus, type UserRole } from '@batchbridge/shared';
import type { AppEnv } from '../config/env.js';
import type { DbContext } from '../database/client.js';
import { adminUsers, userRoles, users } from '../database/schema.js';
import { AppError } from './error-handler.js';

export interface AuthUserContext {
  userId: string;
  employeeId: string;
  email: string;
  fullName: string;
  status: AccountStatus;
  emailVerified: boolean;
  roles: UserRole[];
  adminTier: string | null;
  sessionId: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUserContext;
  }
}

export function getJwtSecretKey(env: AppEnv): Uint8Array {
  return new TextEncoder().encode(env.JWT_ACCESS_SECRET);
}

export function createAuthGuards(dbCtx: DbContext, env: AppEnv) {
  const secretKey = getJwtSecretKey(env);

  async function authenticate(request: FastifyRequest): Promise<AuthUserContext> {
    if (request.authUser) {
      return request.authUser;
    }

    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Missing bearer access token');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    let payload: { sub?: string; sid?: string };
    try {
      const verified = await jwtVerify(token, secretKey, {
        issuer: 'batchbridge',
        audience: 'batchbridge-api',
      });
      payload = verified.payload as { sub?: string; sid?: string };
    } catch {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Invalid or expired access token');
    }

    if (!payload.sub || !payload.sid) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Malformed access token');
    }

    const userRows = await dbCtx.db
      .select()
      .from(users)
      .where(eq(users.id, payload.sub))
      .limit(1);
    const user = userRows[0];
    if (!user) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Account no longer exists');
    }

    if (
      user.status === 'SUSPENDED' ||
      user.status === 'DISABLED' ||
      user.status === 'REJECTED'
    ) {
      throw new AppError(
        403,
        ERROR_CODES.FORBIDDEN,
        `Account is ${user.status.toLowerCase()}`,
      );
    }

    const roleRows = await dbCtx.db
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.userId, user.id));

    const adminRows = await dbCtx.db
      .select({ adminTier: adminUsers.adminTier, isActive: adminUsers.isActive })
      .from(adminUsers)
      .where(eq(adminUsers.userId, user.id))
      .limit(1);

    const ctx: AuthUserContext = {
      userId: user.id,
      employeeId: user.employeeId,
      email: user.email,
      fullName: user.fullName,
      status: user.status as AccountStatus,
      emailVerified: Boolean(user.emailVerifiedAt),
      roles: roleRows.map((r) => r.role as UserRole),
      adminTier: adminRows[0]?.isActive ? adminRows[0].adminTier : null,
      sessionId: payload.sid,
    };

    request.authUser = ctx;
    return ctx;
  }

  async function requireAuth(request: FastifyRequest): Promise<void> {
    await authenticate(request);
  }

  async function requireApprovedAndVerified(request: FastifyRequest): Promise<void> {
    const auth = await authenticate(request);
    if (!auth.emailVerified) {
      throw new AppError(
        403,
        ERROR_CODES.EMAIL_NOT_VERIFIED,
        'Email verification is required before participating',
      );
    }
    if (auth.status !== 'APPROVED') {
      throw new AppError(
        403,
        ERROR_CODES.ACCOUNT_NOT_APPROVED,
        'Account must be approved by an administrator before participating',
      );
    }
  }

  async function requireAdmin(request: FastifyRequest): Promise<void> {
    const auth = await authenticate(request);
    if (auth.status !== 'APPROVED') {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Admin account is not active');
    }
    const isAdmin =
      auth.roles.includes('ADMIN') || auth.roles.includes('SUPER_ADMIN');
    if (!isAdmin) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Administrator access required');
    }
  }

  async function requireSuperAdmin(request: FastifyRequest): Promise<void> {
    const auth = await authenticate(request);
    if (!auth.roles.includes('SUPER_ADMIN')) {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Super-admin access required');
    }
  }

  return {
    authenticate,
    requireAuth,
    requireApprovedAndVerified,
    requireAdmin,
    requireSuperAdmin,
  };
}

export type AuthGuards = ReturnType<typeof createAuthGuards>;

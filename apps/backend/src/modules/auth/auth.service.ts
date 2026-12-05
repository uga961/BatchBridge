import crypto from 'node:crypto';
import argon2 from 'argon2';
import { and, eq, isNull, or } from 'drizzle-orm';
import { SignJWT } from 'jose';
import { ERROR_CODES, type UserRole } from '@batchbridge/shared';
import type { AppEnv } from '../../config/env.js';
import { withImmediateTransaction, type DbContext } from '../../database/client.js';
import {
  registrationRequests,
  userRoles,
  userSessions,
  users,
  verificationTokens,
} from '../../database/schema.js';
import { getJwtSecretKey } from '../../middleware/auth.guard.js';
import { AppError } from '../../middleware/error-handler.js';
import { recordAuditLog } from '../../services/audit.service.js';
import type { EmailProvider } from '../../services/email.service.js';
import { createNotification } from '../../services/notification.service.js';

export function hashOpaqueToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(48).toString('base64url');
}

export interface AuthServiceDeps {
  dbCtx: DbContext;
  env: AppEnv;
  emailProvider: EmailProvider;
}

export function createAuthService(deps: AuthServiceDeps) {
  const { dbCtx, env, emailProvider } = deps;
  const jwtSecretKey = getJwtSecretKey(env);

  async function signAccessToken(userId: string, sessionId: string, roles: UserRole[]) {
    return new SignJWT({ sid: sessionId, roles })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuer('batchbridge')
      .setAudience('batchbridge-api')
      .setIssuedAt()
      .setExpirationTime(env.JWT_ACCESS_EXPIRES_IN)
      .sign(jwtSecretKey);
  }

  async function register(input: {
    fullName: string;
    email: string;
    employeeId: string;
    password: string;
    confirmPassword: string;
    ipAddress?: string;
    requestId?: string;
  }) {
    if (input.password !== input.confirmPassword) {
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        'Password and confirmPassword must match',
      );
    }

    const normalizedEmail = input.email.trim().toLowerCase();
    const normalizedEmpId = input.employeeId.trim().toUpperCase();
    const passwordHash = await argon2.hash(input.password, {
      type: argon2.argon2id,
    });

    const userId = crypto.randomUUID();
    const rawVerifyToken = generateOpaqueToken();
    const verifyTokenHash = hashOpaqueToken(rawVerifyToken);
    const now = new Date();
    const nowIso = now.toISOString();
    const verifyExpiresAt = new Date(
      now.getTime() + env.EMAIL_VERIFY_TTL_HOURS * 60 * 60 * 1000,
    ).toISOString();

    await withImmediateTransaction(dbCtx, async (tx) => {
      const existingEmp = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.employeeId, normalizedEmpId))
        .limit(1);
      if (existingEmp.length > 0) {
        throw new AppError(
          409,
          ERROR_CODES.DUPLICATE_EMPLOYEE_ID,
          'Employee ID is already registered',
        );
      }

      const existingEmail = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      if (existingEmail.length > 0) {
        throw new AppError(
          409,
          ERROR_CODES.DUPLICATE_EMAIL,
          'Email address is already registered',
        );
      }

      await tx.insert(users).values({
        id: userId,
        employeeId: normalizedEmpId,
        email: normalizedEmail,
        fullName: input.fullName.trim(),
        passwordHash,
        status: 'PENDING',
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      await tx.insert(userRoles).values({
        id: crypto.randomUUID(),
        userId,
        role: 'USER',
        grantedAt: nowIso,
      });

      await tx.insert(registrationRequests).values({
        id: crypto.randomUUID(),
        userId,
        submittedAt: nowIso,
        decision: 'PENDING',
      });

      await tx.insert(verificationTokens).values({
        id: crypto.randomUUID(),
        userId,
        tokenType: 'EMAIL_VERIFY',
        tokenHash: verifyTokenHash,
        expiresAt: verifyExpiresAt,
        createdAt: nowIso,
      });

      await createNotification(tx, {
        userId,
        eventType: 'REGISTRATION_SUBMITTED',
        title: 'Registration submitted',
        body: 'Verify your email and wait for administrator approval.',
        deepLink: '/auth/pending-approval',
        dedupeKey: `reg-submitted:${userId}`,
      });

      await recordAuditLog(tx, {
        actorUserId: userId,
        actorRole: 'USER',
        action: 'USER_REGISTERED',
        entityType: 'user',
        entityId: userId,
        after: { employeeId: normalizedEmpId, status: 'PENDING' },
        requestId: input.requestId,
        ipAddress: input.ipAddress,
      });
    });

    await emailProvider.send({
      to: normalizedEmail,
      subject: 'Verify your BatchBridge email',
      text: `Welcome to BatchBridge, ${input.fullName.trim()}! Use verification token: ${rawVerifyToken}`,
    });

    return {
      userId,
      employeeId: normalizedEmpId,
      email: normalizedEmail,
      status: 'PENDING' as const,
      emailVerified: false,
    };
  }

  async function verifyEmail(rawToken: string) {
    const tokenHash = hashOpaqueToken(rawToken.trim());
    const nowIso = new Date().toISOString();

    return withImmediateTransaction(dbCtx, async (tx) => {
      const rows = await tx
        .select()
        .from(verificationTokens)
        .where(
          and(
            eq(verificationTokens.tokenHash, tokenHash),
            eq(verificationTokens.tokenType, 'EMAIL_VERIFY'),
          ),
        )
        .limit(1);

      const record = rows[0];
      if (!record || record.consumedAt || record.expiresAt <= nowIso) {
        throw new AppError(
          400,
          ERROR_CODES.VALIDATION_ERROR,
          'Invalid or expired email verification token',
        );
      }

      await tx
        .update(verificationTokens)
        .set({ consumedAt: nowIso })
        .where(eq(verificationTokens.id, record.id));

      await tx
        .update(users)
        .set({ emailVerifiedAt: nowIso, updatedAt: nowIso })
        .where(eq(users.id, record.userId));

      return { userId: record.userId, emailVerified: true };
    });
  }

  async function resendVerification(emailInput: string) {
    const normalizedEmail = emailInput.trim().toLowerCase();
    const userRows = await dbCtx.db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    const user = userRows[0];
    if (!user || user.emailVerifiedAt) {
      return { sent: true };
    }

    const rawToken = generateOpaqueToken();
    const tokenHash = hashOpaqueToken(rawToken);
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + env.EMAIL_VERIFY_TTL_HOURS * 60 * 60 * 1000,
    ).toISOString();

    await dbCtx.db.insert(verificationTokens).values({
      id: crypto.randomUUID(),
      userId: user.id,
      tokenType: 'EMAIL_VERIFY',
      tokenHash,
      expiresAt,
      createdAt: now.toISOString(),
    });

    await emailProvider.send({
      to: normalizedEmail,
      subject: 'Verify your BatchBridge email',
      text: `Your BatchBridge verification token: ${rawToken}`,
    });

    return { sent: true };
  }

  async function login(input: {
    identifier: string;
    password: string;
    deviceInfo?: string;
    ipAddress?: string;
  }) {
    const rawId = input.identifier.trim();
    const userRows = await dbCtx.db
      .select()
      .from(users)
      .where(
        or(
          eq(users.email, rawId.toLowerCase()),
          eq(users.employeeId, rawId.toUpperCase()),
        ),
      )
      .limit(1);

    const user = userRows[0];
    if (!user) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Invalid credentials');
    }

    const validPassword = await argon2.verify(user.passwordHash, input.password);
    if (!validPassword) {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Invalid credentials');
    }

    if (
      user.status === 'REJECTED' ||
      user.status === 'SUSPENDED' ||
      user.status === 'DISABLED'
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
    const roles = roleRows.map((r) => r.role as UserRole);

    const sessionId = crypto.randomUUID();
    const tokenFamilyId = crypto.randomUUID();
    const rawRefreshToken = generateOpaqueToken();
    const refreshTokenHash = hashOpaqueToken(rawRefreshToken);
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString();

    await dbCtx.db.insert(userSessions).values({
      id: sessionId,
      userId: user.id,
      refreshTokenHash,
      tokenFamilyId,
      deviceInfo: input.deviceInfo ?? null,
      ipAddress: input.ipAddress ?? null,
      expiresAt,
      createdAt: now.toISOString(),
    });

    const accessToken = await signAccessToken(user.id, sessionId, roles);

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      user: {
        id: user.id,
        employeeId: user.employeeId,
        email: user.email,
        fullName: user.fullName,
        status: user.status,
        emailVerified: Boolean(user.emailVerifiedAt),
        roles,
      },
    };
  }

  async function refreshSession(input: {
    refreshToken: string;
    deviceInfo?: string;
    ipAddress?: string;
    requestId?: string;
  }) {
    const tokenHash = hashOpaqueToken(input.refreshToken.trim());
    const now = new Date();
    const nowIso = now.toISOString();

    const outcome = await withImmediateTransaction(dbCtx, async (tx) => {
      const sessionRows = await tx
        .select()
        .from(userSessions)
        .where(eq(userSessions.refreshTokenHash, tokenHash))
        .limit(1);

      const session = sessionRows[0];
      if (!session) {
        return { kind: 'invalid' as const };
      }

      // Reuse detection: if token was already rotated or revoked, commit family revocation!
      if (session.rotatedAt || session.revokedAt) {
        await tx
          .update(userSessions)
          .set({ revokedAt: nowIso })
          .where(
            and(
              eq(userSessions.tokenFamilyId, session.tokenFamilyId),
              isNull(userSessions.revokedAt),
            ),
          );

        await recordAuditLog(tx, {
          actorUserId: session.userId,
          actorRole: 'USER',
          action: 'REFRESH_TOKEN_REUSE_DETECTED',
          entityType: 'user_session',
          entityId: session.tokenFamilyId,
          reason: 'Rotated or revoked refresh token replayed',
          requestId: input.requestId,
          ipAddress: input.ipAddress,
        });

        return { kind: 'reused' as const };
      }

      if (session.expiresAt <= nowIso) {
        await tx
          .update(userSessions)
          .set({ revokedAt: nowIso })
          .where(eq(userSessions.id, session.id));
        return { kind: 'expired' as const };
      }

      const userRows = await tx
        .select()
        .from(users)
        .where(eq(users.id, session.userId))
        .limit(1);
      const user = userRows[0];
      if (
        !user ||
        user.status === 'REJECTED' ||
        user.status === 'SUSPENDED' ||
        user.status === 'DISABLED'
      ) {
        await tx
          .update(userSessions)
          .set({ revokedAt: nowIso })
          .where(eq(userSessions.tokenFamilyId, session.tokenFamilyId));
        return { kind: 'forbidden' as const };
      }

      const roleRows = await tx
        .select({ role: userRoles.role })
        .from(userRoles)
        .where(eq(userRoles.userId, user.id));
      const roles = roleRows.map((r) => r.role as UserRole);

      const newSessionId = crypto.randomUUID();
      const newRawRefresh = generateOpaqueToken();
      const newRefreshHash = hashOpaqueToken(newRawRefresh);
      const newExpiresAt = new Date(
        now.getTime() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString();

      await tx
        .update(userSessions)
        .set({ rotatedAt: nowIso })
        .where(eq(userSessions.id, session.id));

      await tx.insert(userSessions).values({
        id: newSessionId,
        userId: user.id,
        refreshTokenHash: newRefreshHash,
        tokenFamilyId: session.tokenFamilyId,
        deviceInfo: input.deviceInfo ?? session.deviceInfo,
        ipAddress: input.ipAddress ?? session.ipAddress,
        expiresAt: newExpiresAt,
        createdAt: nowIso,
      });

      const accessToken = await signAccessToken(user.id, newSessionId, roles);
      return {
        kind: 'ok' as const,
        accessToken,
        refreshToken: newRawRefresh,
      };
    });

    if (outcome.kind === 'invalid') {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Invalid refresh token');
    }
    if (outcome.kind === 'reused') {
      throw new AppError(
        401,
        ERROR_CODES.TOKEN_REUSE_DETECTED,
        'Refresh token reuse detected; session family revoked',
      );
    }
    if (outcome.kind === 'expired') {
      throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Refresh token expired');
    }
    if (outcome.kind === 'forbidden') {
      throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Account cannot refresh session');
    }

    return {
      accessToken: outcome.accessToken,
      refreshToken: outcome.refreshToken,
    };
  }

  async function logout(sessionId: string, userId: string) {
    const nowIso = new Date().toISOString();
    await dbCtx.db
      .update(userSessions)
      .set({ revokedAt: nowIso })
      .where(
        and(eq(userSessions.id, sessionId), eq(userSessions.userId, userId)),
      );
  }

  async function logoutAll(userId: string) {
    const nowIso = new Date().toISOString();
    await dbCtx.db
      .update(userSessions)
      .set({ revokedAt: nowIso })
      .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)));
  }

  async function forgotPassword(emailInput: string) {
    const normalizedEmail = emailInput.trim().toLowerCase();
    const userRows = await dbCtx.db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    const user = userRows[0];
    if (!user || user.status === 'DISABLED') {
      return { sent: true };
    }

    const rawToken = generateOpaqueToken();
    const tokenHash = hashOpaqueToken(rawToken);
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + env.PASSWORD_RESET_TTL_MINUTES * 60 * 1000,
    ).toISOString();

    await dbCtx.db.insert(verificationTokens).values({
      id: crypto.randomUUID(),
      userId: user.id,
      tokenType: 'PASSWORD_RESET',
      tokenHash,
      expiresAt,
      createdAt: now.toISOString(),
    });

    await emailProvider.send({
      to: normalizedEmail,
      subject: 'Reset your BatchBridge password',
      text: `Use this password reset token within ${env.PASSWORD_RESET_TTL_MINUTES} minutes: ${rawToken}`,
    });

    return { sent: true };
  }

  async function resetPassword(input: {
    token: string;
    newPassword: string;
    confirmPassword: string;
    ipAddress?: string;
    requestId?: string;
  }) {
    if (input.newPassword !== input.confirmPassword) {
      throw new AppError(
        400,
        ERROR_CODES.VALIDATION_ERROR,
        'Passwords do not match',
      );
    }

    const tokenHash = hashOpaqueToken(input.token.trim());
    const newHash = await argon2.hash(input.newPassword, {
      type: argon2.argon2id,
    });
    const nowIso = new Date().toISOString();

    await withImmediateTransaction(dbCtx, async (tx) => {
      const rows = await tx
        .select()
        .from(verificationTokens)
        .where(
          and(
            eq(verificationTokens.tokenHash, tokenHash),
            eq(verificationTokens.tokenType, 'PASSWORD_RESET'),
          ),
        )
        .limit(1);

      const record = rows[0];
      if (!record || record.consumedAt || record.expiresAt <= nowIso) {
        throw new AppError(
          400,
          ERROR_CODES.VALIDATION_ERROR,
          'Invalid or expired password reset token',
        );
      }

      await tx
        .update(verificationTokens)
        .set({ consumedAt: nowIso })
        .where(eq(verificationTokens.id, record.id));

      await tx
        .update(users)
        .set({ passwordHash: newHash, updatedAt: nowIso })
        .where(eq(users.id, record.userId));

      // Invalidate all existing sessions on password reset
      await tx
        .update(userSessions)
        .set({ revokedAt: nowIso })
        .where(
          and(
            eq(userSessions.userId, record.userId),
            isNull(userSessions.revokedAt),
          ),
        );

      await recordAuditLog(tx, {
        actorUserId: record.userId,
        actorRole: 'USER',
        action: 'PASSWORD_RESET_COMPLETED',
        entityType: 'user',
        entityId: record.userId,
        requestId: input.requestId,
        ipAddress: input.ipAddress,
      });
    });

    return { reset: true };
  }

  return {
    register,
    verifyEmail,
    resendVerification,
    login,
    refreshSession,
    logout,
    logoutAll,
    forgotPassword,
    resetPassword,
  };
}

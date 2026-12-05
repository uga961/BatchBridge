import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { okResponse } from '../../middleware/error-handler.js';
import type { createAuthService } from './auth.service.js';

export function registerAuthRoutes(
  app: FastifyInstance,
  authService: ReturnType<typeof createAuthService>,
  guards: AuthGuards,
  rateLimitMax = 20,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.post(
    '/auth/register',
    {
      config: { rateLimit: { max: rateLimitMax, timeWindow: '1 minute' } },
      schema: {
        tags: ['Auth'],
        summary: 'Register a new BatchBridge user account (starts PENDING)',
        body: z.object({
          fullName: z.string().trim().min(2).max(120),
          email: z.string().trim().email().max(255),
          employeeId: z.string().trim().min(2).max(40),
          password: z.string().min(8).max(128),
          confirmPassword: z.string().min(8).max(128),
        }),
      },
    },
    async (request, reply) => {
      const result = await authService.register({
        ...request.body,
        ipAddress: request.ip,
        requestId: request.id,
      });
      return reply.status(201).send(okResponse(request, result));
    },
  );

  r.post(
    '/auth/verify-email',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Verify user email with verification token',
        body: z.object({ token: z.string().min(10) }),
      },
    },
    async (request) => {
      const result = await authService.verifyEmail(request.body.token);
      return okResponse(request, result);
    },
  );

  r.post(
    '/auth/resend-verification',
    {
      config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
      schema: {
        tags: ['Auth'],
        summary: 'Resend email verification token',
        body: z.object({ email: z.string().trim().email() }),
      },
    },
    async (request) => {
      const result = await authService.resendVerification(request.body.email);
      return okResponse(request, result);
    },
  );

  r.post(
    '/auth/login',
    {
      config: { rateLimit: { max: rateLimitMax, timeWindow: '1 minute' } },
      schema: {
        tags: ['Auth'],
        summary: 'Login with email or employee ID and password',
        body: z.object({
          identifier: z.string().trim().min(2),
          password: z.string().min(1),
          deviceInfo: z.string().max(200).optional(),
        }),
      },
    },
    async (request) => {
      const result = await authService.login({
        ...request.body,
        ipAddress: request.ip,
      });
      return okResponse(request, result);
    },
  );

  r.post(
    '/auth/refresh',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Rotate refresh token and obtain a new access token',
        body: z.object({
          refreshToken: z.string().min(16),
          deviceInfo: z.string().max(200).optional(),
        }),
      },
    },
    async (request) => {
      const result = await authService.refreshSession({
        ...request.body,
        ipAddress: request.ip,
        requestId: request.id,
      });
      return okResponse(request, result);
    },
  );

  r.post(
    '/auth/logout',
    {
      preHandler: [guards.requireAuth],
      schema: {
        tags: ['Auth'],
        summary: 'Revoke current session',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      await authService.logout(request.authUser!.sessionId, request.authUser!.userId);
      return okResponse(request, { loggedOut: true });
    },
  );

  r.post(
    '/auth/logout-all',
    {
      preHandler: [guards.requireAuth],
      schema: {
        tags: ['Auth'],
        summary: 'Revoke all sessions for current user',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      await authService.logoutAll(request.authUser!.userId);
      return okResponse(request, { loggedOutAll: true });
    },
  );

  r.post(
    '/auth/forgot-password',
    {
      config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
      schema: {
        tags: ['Auth'],
        summary: 'Request a password reset email',
        body: z.object({ email: z.string().trim().email() }),
      },
    },
    async (request) => {
      const result = await authService.forgotPassword(request.body.email);
      return okResponse(request, result);
    },
  );

  r.post(
    '/auth/reset-password',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Reset password using reset token',
        body: z.object({
          token: z.string().min(10),
          newPassword: z.string().min(8).max(128),
          confirmPassword: z.string().min(8).max(128),
        }),
      },
    },
    async (request) => {
      const result = await authService.resetPassword({
        ...request.body,
        ipAddress: request.ip,
        requestId: request.id,
      });
      return okResponse(request, result);
    },
  );
}

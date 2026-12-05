import crypto from 'node:crypto';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import type { AppEnv } from './config/env.js';
import { createDatabase, type DbContext } from './database/client.js';
import { runMigrations } from './database/migrate.js';
import { seedDefaults } from './database/seed.js';
import { createSchedulerService } from './jobs/scheduler.service.js';
import { createAuthGuards } from './middleware/auth.guard.js';
import { fastifyErrorHandler } from './middleware/error-handler.js';
import { registerAdminOpsRoutes } from './modules/admin/admin-ops.routes.js';
import { registerAdminUserRoutes } from './modules/admin/admin-users.routes.js';
import { registerAllocationRoutes } from './modules/allocations/allocations.routes.js';
import { createPartialService } from './modules/allocations/partial.service.js';
import { registerAuthRoutes } from './modules/auth/auth.routes.js';
import { createAuthService } from './modules/auth/auth.service.js';
import { registerAvailabilityRoutes } from './modules/availability/availability.routes.js';
import { createAvailabilityService } from './modules/availability/availability.service.js';
import { registerCollectorsRoutes } from './modules/collectors/collectors.routes.js';
import { createCollectorsService } from './modules/collectors/collectors.service.js';
import { registerContributionsRoutes } from './modules/contributions/contributions.routes.js';
import { createContributionsService } from './modules/contributions/contributions.service.js';
import { registerDisputesRoutes } from './modules/disputes/disputes.routes.js';
import { createDisputesService } from './modules/disputes/disputes.service.js';
import { createDrawEngineService } from './modules/draws/draw-engine.service.js';
import { registerDrawsRoutes } from './modules/draws/draws.routes.js';
import { registerHealthRoutes } from './modules/health/health.routes.js';
import { registerHistoryRoutes } from './modules/history/history.routes.js';
import { registerInvitationRoutes } from './modules/invitations/invitations.routes.js';
import { createInvitationsService } from './modules/invitations/invitations.service.js';
import { registerLendersRoutes } from './modules/lenders/lenders.routes.js';
import { createLendersService } from './modules/lenders/lenders.service.js';
import { registerNotificationRoutes } from './modules/notifications/notifications.routes.js';
import { registerParticipationRoutes } from './modules/participation/participation.routes.js';
import { createParticipationService } from './modules/participation/participation.service.js';
import { registerSettingsRoutes } from './modules/settings/settings.routes.js';
import { registerConfirmationRoutes } from './modules/transfers/confirmations.routes.js';
import { createConfirmationsService } from './modules/transfers/confirmations.service.js';
import { registerUserRoutes } from './modules/users/users.routes.js';
import {
  createEmailProvider,
  type EmailProvider,
} from './services/email.service.js';
import { createFcmDispatcher } from './services/fcm.service.js';
import { SYSTEM_CLOCK, type Clock } from './services/settings.service.js';

export interface BuildAppOptions {
  env: AppEnv;
  dbCtx?: DbContext;
  emailProvider?: EmailProvider;
  clock?: Clock;
  autoMigrate?: boolean;
  autoSeed?: boolean;
}

export interface BuiltApp {
  app: FastifyInstance;
  dbCtx: DbContext;
  emailProvider: EmailProvider;
  clock: Clock;
}

export async function buildApp(options: BuildAppOptions): Promise<BuiltApp> {
  const { env } = options;
  const dbCtx =
    options.dbCtx ??
    (await createDatabase(env.TURSO_DATABASE_URL, env.TURSO_AUTH_TOKEN));

  if (options.autoMigrate) {
    await runMigrations(dbCtx);
  }
  if (options.autoSeed) {
    await seedDefaults(dbCtx, env);
  }

  const app = Fastify({
    logger:
      env.NODE_ENV === 'test'
        ? false
        : {
            level: env.LOG_LEVEL,
          },
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      if (typeof incoming === 'string' && incoming.trim().length > 0) {
        return incoming.trim();
      }
      return crypto.randomUUID();
    },
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(fastifyErrorHandler);

  app.addHook('onSend', async (request, reply) => {
    reply.header('X-Request-Id', request.id);
  });

  await app.register(helmet, {
    contentSecurityPolicy: env.NODE_ENV === 'production',
  });

  const allowedOrigins = env.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  await app.register(cors, {
    origin: allowedOrigins.length > 0 ? allowedOrigins : false,
    credentials: true,
  });

  await app.register(rateLimit, {
    max: env.NODE_ENV === 'test' ? 1000 : 120,
    timeWindow: '1 minute',
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'BatchBridge API',
        description:
          'BatchBridge coordination API — A little from you. A lot for someone.',
        version: env.APP_VERSION,
      },
      servers: [{ url: env.APP_PUBLIC_BASE_URL }],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
        },
      },
    },
    transform: jsonSchemaTransform,
  });

  await app.register(swaggerUi, {
    routePrefix: `${env.API_PREFIX}/docs`,
  });

  const clock = options.clock ?? SYSTEM_CLOCK;
  const emailProvider = options.emailProvider ?? createEmailProvider(env);
  const fcmDispatcher = createFcmDispatcher(dbCtx, env);
  const guards = createAuthGuards(dbCtx, env);
  const authService = createAuthService({ dbCtx, env, emailProvider });
  const participationService = createParticipationService(dbCtx, clock);
  const availabilityService = createAvailabilityService(dbCtx, clock);
  const lendersService = createLendersService(dbCtx, clock);
  const collectorsService = createCollectorsService(dbCtx, clock);
  const drawEngineService = createDrawEngineService(dbCtx, clock);
  const invitationsService = createInvitationsService(dbCtx, clock);
  const partialService = createPartialService(dbCtx, clock);
  const contributionsService = createContributionsService(dbCtx, clock);
  const confirmationsService = createConfirmationsService(dbCtx, clock);
  const disputesService = createDisputesService(dbCtx, clock);
  const schedulerService = createSchedulerService(
    dbCtx,
    clock,
    undefined,
    fcmDispatcher,
  );

  await app.register(
    async (api) => {
      registerHealthRoutes(api, dbCtx, env.APP_VERSION);
      registerSettingsRoutes(api, dbCtx);
      registerAuthRoutes(
        api,
        authService,
        guards,
        env.NODE_ENV === 'test' ? 500 : 20,
      );
      registerUserRoutes(api, dbCtx, guards);
      registerAdminUserRoutes(api, dbCtx, guards);
      registerAdminOpsRoutes(api, dbCtx, guards, clock);
      registerParticipationRoutes(api, participationService, guards);
      registerAvailabilityRoutes(api, availabilityService, guards);
      registerLendersRoutes(api, lendersService, guards);
      registerCollectorsRoutes(api, collectorsService, guards);
      registerDrawsRoutes(api, drawEngineService, dbCtx, guards);
      registerInvitationRoutes(api, invitationsService, guards);
      registerAllocationRoutes(api, partialService, guards);
      registerContributionsRoutes(api, contributionsService, guards);
      registerConfirmationRoutes(api, confirmationsService, guards);
      registerDisputesRoutes(api, disputesService, guards);
      registerNotificationRoutes(api, dbCtx, guards);
      registerHistoryRoutes(api, dbCtx, guards);
    },
    { prefix: env.API_PREFIX },
  );

  let schedulerTimer: NodeJS.Timeout | undefined;
  if (env.SCHEDULER_ENABLED) {
    schedulerTimer = setInterval(() => {
      void schedulerService.runTick().catch((err) => {
        app.log.error({ err }, 'Scheduler tick failed');
      });
    }, env.SCHEDULER_POLL_INTERVAL_MS);
    schedulerTimer.unref();
  }

  app.addHook('onClose', async () => {
    if (schedulerTimer) clearInterval(schedulerTimer);
    dbCtx.client.close();
  });

  return { app, dbCtx, emailProvider, clock };
}

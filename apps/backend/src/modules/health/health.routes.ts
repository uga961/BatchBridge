import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  BUSINESS_TIMEZONE,
  isOperatingWeekday,
  toIstDateString,
  toIstTimeString,
} from '@batchbridge/shared';
import type { DbContext } from '../../database/client.js';
import { okResponse } from '../../middleware/error-handler.js';

export function registerHealthRoutes(app: FastifyInstance, dbCtx: DbContext, version: string) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/health/live',
    {
      schema: {
        tags: ['Health'],
        summary: 'Process liveness probe',
        response: {
          200: z.object({
            success: z.literal(true),
            data: z.object({
              status: z.literal('ok'),
              version: z.string(),
            }),
            requestId: z.string(),
          }),
        },
      },
    },
    async (request) => {
      return okResponse(request, {
        status: 'ok' as const,
        version,
      });
    },
  );

  r.get(
    '/health/ready',
    {
      schema: {
        tags: ['Health'],
        summary: 'Readiness probe verifying database connectivity and IST clock',
        response: {
          200: z.object({
            success: z.literal(true),
            data: z.object({
              status: z.literal('ready'),
              database: z.literal('connected'),
              timezone: z.string(),
              istDate: z.string(),
              istTime: z.string(),
              isOperatingWeekday: z.boolean(),
            }),
            requestId: z.string(),
          }),
        },
      },
    },
    async (request) => {
      await dbCtx.client.execute('SELECT 1');
      const now = new Date();
      const istDate = toIstDateString(now);
      return okResponse(request, {
        status: 'ready' as const,
        database: 'connected' as const,
        timezone: BUSINESS_TIMEZONE,
        istDate,
        istTime: toIstTimeString(now),
        isOperatingWeekday: isOperatingWeekday(istDate),
      });
    },
  );
}

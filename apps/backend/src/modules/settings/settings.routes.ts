import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  BUSINESS_TIMEZONE,
  CURRENCY_CODE,
  DEFAULT_AVAILABILITY_FREEZE_TIME_IST,
  DEFAULT_COLLECTOR_CUTOFF_TIME_IST,
  DEFAULT_DAILY_ALLOWANCE_PAISE,
  DEFAULT_DAILY_DRAW_TIME_IST,
  DEFAULT_INVITATION_EXPIRY_TIME_IST,
  DEFAULT_PARTIAL_RELEASE_WINDOWS,
  OPERATING_WEEKDAYS,
} from '@batchbridge/shared';
import type { DbContext } from '../../database/client.js';
import { systemSettings } from '../../database/schema.js';
import { okResponse } from '../../middleware/error-handler.js';

export function registerSettingsRoutes(app: FastifyInstance, dbCtx: DbContext) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/settings/public',
    {
      schema: {
        tags: ['Settings'],
        summary: 'Retrieve public BatchBridge runtime configuration',
        response: {
          200: z.object({
            success: z.literal(true),
            data: z.object({
              timezone: z.string(),
              currency: z.string(),
              operatingWeekdays: z.array(z.number()),
              mondayCutoffMode: z.string(),
              maxDailyAllowancePaise: z.number(),
              availabilityFreezeTimeIst: z.string(),
              collectorCutoffTimeIst: z.string(),
              dailyDrawTimeIst: z.string(),
              invitationExpiryTimeIst: z.string(),
              partialReleaseWindowsIst: z.object({
                MORNING: z.string(),
                AFTERNOON: z.string(),
                EVENING: z.string(),
              }),
            }),
            requestId: z.string(),
          }),
        },
      },
    },
    async (request) => {
      const rows = await dbCtx.db.select().from(systemSettings);
      const map = new Map<string, unknown>();
      for (const row of rows) {
        try {
          map.set(row.key, JSON.parse(row.valueJson));
        } catch {
          map.set(row.key, row.valueJson);
        }
      }

      return okResponse(request, {
        timezone: BUSINESS_TIMEZONE,
        currency: CURRENCY_CODE,
        operatingWeekdays:
          (map.get('operating_weekdays') as number[] | undefined) ?? [
            ...OPERATING_WEEKDAYS,
          ],
        mondayCutoffMode:
          (map.get('monday_cutoff_mode') as string | undefined) ??
          'PREVIOUS_OPERATING_DAY',
        maxDailyAllowancePaise:
          (map.get('max_daily_allowance_paise') as number | undefined) ??
          DEFAULT_DAILY_ALLOWANCE_PAISE,
        availabilityFreezeTimeIst:
          (map.get('availability_freeze_time_ist') as string | undefined) ??
          DEFAULT_AVAILABILITY_FREEZE_TIME_IST,
        collectorCutoffTimeIst:
          (map.get('collector_cutoff_time_ist') as string | undefined) ??
          DEFAULT_COLLECTOR_CUTOFF_TIME_IST,
        dailyDrawTimeIst:
          (map.get('daily_draw_time_ist') as string | undefined) ??
          DEFAULT_DAILY_DRAW_TIME_IST,
        invitationExpiryTimeIst:
          (map.get('invitation_expiry_time_ist') as string | undefined) ??
          DEFAULT_INVITATION_EXPIRY_TIME_IST,
        partialReleaseWindowsIst:
          (map.get('partial_release_windows_ist') as
            | { MORNING: string; AFTERNOON: string; EVENING: string }
            | undefined) ?? DEFAULT_PARTIAL_RELEASE_WINDOWS,
      });
    },
  );
}

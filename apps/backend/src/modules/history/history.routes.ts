import { desc, eq, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { DbContext } from '../../database/client.js';
import {
  allocationEvents,
  allocations,
  contributionRecords,
} from '../../database/schema.js';
import type { AuthGuards } from '../../middleware/auth.guard.js';
import { okResponse } from '../../middleware/error-handler.js';

export function registerHistoryRoutes(
  app: FastifyInstance,
  dbCtx: DbContext,
  guards: AuthGuards,
) {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/history',
    {
      preHandler: [guards.requireAuth],
      schema: {
        tags: ['History'],
        summary: 'Get user contribution, collection, and immutable ledger history',
        security: [{ bearerAuth: [] }],
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(100).default(50),
        }),
      },
    },
    async (request) => {
      const userId = request.authUser!.userId;

      const userAllocations = await dbCtx.db
        .select()
        .from(allocations)
        .where(
          or(
            eq(allocations.lenderUserId, userId),
            eq(allocations.collectorUserId, userId),
          ),
        )
        .orderBy(desc(allocations.allocationDate), desc(allocations.createdAt))
        .limit(request.query.limit);

      const contributions = await dbCtx.db
        .select()
        .from(contributionRecords)
        .where(eq(contributionRecords.lenderUserId, userId))
        .orderBy(desc(contributionRecords.contributionDate))
        .limit(request.query.limit);

      const ledgerEvents = await dbCtx.db
        .select()
        .from(allocationEvents)
        .where(
          or(
            eq(allocationEvents.lenderUserId, userId),
            eq(allocationEvents.collectorUserId, userId),
          ),
        )
        .orderBy(desc(allocationEvents.createdAt))
        .limit(request.query.limit);

      return okResponse(request, {
        allocations: userAllocations,
        contributions,
        ledgerEvents,
      });
    },
  );
}

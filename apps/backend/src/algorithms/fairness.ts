import crypto from 'node:crypto';
import { addDaysToDateString, diffDays } from '@batchbridge/shared';

export interface CooldownCalculation {
  eligibleCollectorsCount: number;
  dailySlotsCount: number;
  rotationCycle: number;
  cooldownDays: number;
}

export interface CollectorFairnessStats {
  userId: string;
  employeeId: string;
  completedCollectionsCount: number;
  lastCompletedAllocationDate: string | null;
  unfulfilledParticipationsCount: number;
}

export interface ScoredCollector extends CollectorFairnessStats {
  daysSinceLastCompleted: number | null;
  cooldownUntilDate: string | null;
  isInCooldown: boolean;
  fairnessScore: number;
}

/**
 * Computes dynamic cooldown policy based on current collector demand & lender capacity.
 * Formula:
 *   rotationCycle = ceil(eligibleCollectors / dailySlots)
 *   cooldownDays = max(0, rotationCycle - 1)
 */
export function computeDynamicCooldown(
  eligibleCollectorsCount: number,
  dailySlotsCount: number,
): CooldownCalculation {
  if (eligibleCollectorsCount <= 0 || dailySlotsCount <= 0) {
    return {
      eligibleCollectorsCount,
      dailySlotsCount,
      rotationCycle: 0,
      cooldownDays: 0,
    };
  }
  const rotationCycle = Math.ceil(eligibleCollectorsCount / dailySlotsCount);
  const cooldownDays = Math.max(0, rotationCycle - 1);
  return {
    eligibleCollectorsCount,
    dailySlotsCount,
    rotationCycle,
    cooldownDays,
  };
}

export function evaluateCollectorCooldownAndFairness(
  stats: CollectorFairnessStats,
  targetDate: string,
  cooldownDays: number,
): ScoredCollector {
  let daysSinceLastCompleted: number | null = null;
  let cooldownUntilDate: string | null = null;
  let isInCooldown = false;

  if (stats.lastCompletedAllocationDate) {
    daysSinceLastCompleted = Math.max(
      0,
      diffDays(targetDate, stats.lastCompletedAllocationDate),
    );
    cooldownUntilDate = addDaysToDateString(
      stats.lastCompletedAllocationDate,
      cooldownDays + 1,
    );
    isInCooldown = daysSinceLastCompleted <= cooldownDays;
  }

  const recencyComponent = Math.min(daysSinceLastCompleted ?? 999, 999);
  const participationBoost = Math.min(stats.unfulfilledParticipationsCount, 99);
  const fairnessScore =
    1_000_000 -
    Math.min(stats.completedCollectionsCount, 999) * 1_000 +
    recencyComponent +
    participationBoost;

  return {
    ...stats,
    daysSinceLastCompleted,
    cooldownUntilDate,
    isInCooldown,
    fairnessScore,
  };
}

/**
 * Generates a deterministic HMAC-SHA256 digest from a CSPRNG seed and item key
 * for uniform tie-breaking within equal fairness tiers.
 */
function seededTieBreakDigest(seedHex: string, scope: string, itemId: string): string {
  return crypto
    .createHmac('sha256', Buffer.from(seedHex, 'hex'))
    .update(`${scope}:${itemId}`)
    .digest('hex');
}

/**
 * Orders collectors by fairness (fewest completed -> longest wait / never collected -> most unfulfilled participations),
 * breaking ties uniformly using CSPRNG-seeded HMAC digests.
 */
export function sortCollectorsByFairnessAndRandom(
  candidates: ScoredCollector[],
  seedHex: string,
  scope = 'general',
): ScoredCollector[] {
  return [...candidates].sort((a, b) => {
    if (a.completedCollectionsCount !== b.completedCollectionsCount) {
      return a.completedCollectionsCount - b.completedCollectionsCount;
    }

    const aWait = a.daysSinceLastCompleted ?? Number.POSITIVE_INFINITY;
    const bWait = b.daysSinceLastCompleted ?? Number.POSITIVE_INFINITY;
    if (aWait !== bWait) {
      return bWait - aWait;
    }

    if (a.unfulfilledParticipationsCount !== b.unfulfilledParticipationsCount) {
      return b.unfulfilledParticipationsCount - a.unfulfilledParticipationsCount;
    }

    const hashA = seededTieBreakDigest(seedHex, scope, a.userId);
    const hashB = seededTieBreakDigest(seedHex, scope, b.userId);
    return hashA.localeCompare(hashB);
  });
}

/**
 * Shuffles items uniformly using CSPRNG-seeded HMAC digests.
 */
export function seededShuffle<T extends { id: string }>(
  items: T[],
  seedHex: string,
  scope: string,
): T[] {
  return [...items].sort((a, b) => {
    const ha = seededTieBreakDigest(seedHex, scope, a.id);
    const hb = seededTieBreakDigest(seedHex, scope, b.id);
    return ha.localeCompare(hb);
  });
}

export function generateDrawSeed(): { seedHex: string; commitmentHash: string } {
  const seedHex = crypto.randomBytes(32).toString('hex');
  const commitmentHash = crypto.createHash('sha256').update(seedHex).digest('hex');
  return { seedHex, commitmentHash };
}

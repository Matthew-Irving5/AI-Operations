import { z } from 'zod';
import { travelResearchRevisionSchema } from './travel-research-revision.ts';

const identity = z.strictObject({
  userId: z.string().uuid(),
  tripId: z.string().uuid(),
  tripRevision: z.int().positive(),
});
const failureReason = z.enum(['unavailable', 'quota_exhausted', 'timeout']);
const providerResult = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('researched'), revision: travelResearchRevisionSchema }),
  z.strictObject({ status: z.literal('failed'), reason: failureReason }),
]);

/** Normalize one governed provider result without fabricating evidence or retrying. */
export function normalizeTravelResearchResult(expected: unknown, result: unknown) {
  const reference = identity.parse(expected);
  const parsed = providerResult.safeParse(result);
  if (!parsed.success)
    return { status: 'degraded' as const, reference, reason: 'invalid_result' as const };
  if (parsed.data.status === 'failed')
    return { status: 'degraded' as const, reference, reason: parsed.data.reason };
  const trip = parsed.data.revision.plan.trip;
  if (
    trip.userId !== reference.userId ||
    trip.tripId !== reference.tripId ||
    trip.revision !== reference.tripRevision
  )
    return { status: 'degraded' as const, reference, reason: 'revision_mismatch' as const };
  return { status: 'researched' as const, reference, revision: parsed.data.revision };
}

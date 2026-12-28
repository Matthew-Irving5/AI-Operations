import { z } from 'zod';
import { travelResearchRevisionSchema } from './travel-research-revision.ts';

const budget = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/),
  limitMinor: z.int().nonnegative(),
});
const handoffInput = z.discriminatedUnion('destination', [
  z.strictObject({ destination: z.literal('personal'), revision: travelResearchRevisionSchema }),
  z.strictObject({
    destination: z.literal('finance'),
    revision: travelResearchRevisionSchema,
    budget,
  }),
]);

/** Project only the context a specialist needs. This contract grants advice authority only. */
export function buildTravelSpecialistHandoff(input: unknown) {
  const parsed = handoffInput.parse(input);
  const { plan, options } = parsed.revision;
  const itinerary = plan.itineraries.find((item) => item.id === plan.trip.chosenItineraryId);
  if (!itinerary) throw new Error('travel_handoff_selection_missing');
  const option = options.find((item) => item.itineraryId === itinerary.id)!;
  const common = {
    authority: 'advice_only' as const,
    tripId: plan.trip.tripId,
    tripRevision: plan.trip.revision,
    itineraryId: itinerary.id,
    contextEvidenceIds: [...option.evidenceIds].sort(),
  };
  if (parsed.destination === 'finance') {
    return { ...common, destination: 'finance' as const, budget: parsed.budget };
  }
  const times = [
    ...plan.segments
      .filter((item) => itinerary.segmentIds.includes(item.id))
      .flatMap((item) => [item.departureAt, item.arrivalAt]),
    ...plan.activities
      .filter((item) => itinerary.activityIds.includes(item.id))
      .flatMap((item) => [item.startsAt, item.endsAt]),
  ].map((time) => Date.parse(time));
  if (!times.length) throw new Error('travel_handoff_schedule_missing');
  return {
    ...common,
    destination: 'personal' as const,
    schedule: {
      startsAt: new Date(Math.min(...times)).toISOString(),
      endsAt: new Date(Math.max(...times)).toISOString(),
    },
  };
}

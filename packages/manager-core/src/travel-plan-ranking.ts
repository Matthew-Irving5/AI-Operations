import { normalizeTravelResearchResult, travelPlanSchema } from '@ai-operations/contracts';
import { evaluateTravelTransfers } from './travel-optimizer';
import { evaluateTravelTimeConstraints } from './travel-time-constraints';
import { evaluateTravelLodging } from './travel-lodging-feasibility';
import { rankTravelOptions, type TravelRankingOption } from './travel-ranking';

export type TravelPlanPricing = {
  itineraryId: string;
  transferIds: readonly string[];
  vehicleCounts: Readonly<Record<string, number>>;
  quotes: TravelRankingOption['quotes'];
};

/** Validate a snapshot and evaluate every selected component before comparing its options. */
export function rankTravelPlan(
  currency: string,
  snapshot: unknown,
  pricing: readonly TravelPlanPricing[],
) {
  const plan = travelPlanSchema.parse(snapshot);
  const byId = new Map<string, TravelPlanPricing>();
  const itineraryIds = new Set(plan.itineraries.map((itinerary) => itinerary.id));
  for (const price of pricing) {
    if (!itineraryIds.has(price.itineraryId) || byId.has(price.itineraryId))
      throw new Error('travel_itinerary_pricing_invalid');
    byId.set(price.itineraryId, price);
  }
  const segmentsById = new Map(plan.segments.map((item) => [item.id, item]));
  const lodgingsById = new Map(plan.lodgings.map((item) => [item.id, item]));
  const activitiesById = new Map(plan.activities.map((item) => [item.id, item]));
  const constraintsById = new Map(plan.constraints.map((item) => [item.id, item]));
  const options: TravelRankingOption[] = plan.itineraries.map((itinerary) => {
    const price = byId.get(itinerary.id);
    if (!price) throw new Error('travel_itinerary_pricing_missing');
    const segments = itinerary.segmentIds.map((id) => segmentsById.get(id)!);
    const lodgings = itinerary.lodgingIds.map((id) => lodgingsById.get(id)!);
    const activities = itinerary.activityIds.map((id) => activitiesById.get(id)!);
    const constraints = itinerary.constraintIds.map((id) => constraintsById.get(id)!);
    return {
      id: itinerary.id,
      itinerary: {
        segments,
        lodgingIds: itinerary.lodgingIds,
        transferIds: price.transferIds,
        travellerCount: plan.group.travellers.length,
        vehicleCounts: price.vehicleCounts,
      },
      quotes: price.quotes,
      rejectionReasons: [
        ...evaluateTravelTransfers(segments, constraints),
        ...evaluateTravelTimeConstraints(segments, activities, constraints),
        ...lodgings.flatMap((lodging) => evaluateTravelLodging(plan.group, lodging)),
      ],
    };
  });
  return rankTravelOptions(currency, options);
}

/** Recommend only a feasible, fully priced option backed by verified source evidence. */
export function recommendTravelResearch(
  expected: unknown,
  result: unknown,
  currency: string,
  pricing: readonly TravelPlanPricing[],
) {
  const research = normalizeTravelResearchResult(expected, result);
  if (research.status === 'degraded') return research;
  const ranking = rankTravelPlan(currency, research.revision.plan, pricing);
  const candidate = ranking.find((option) => option.provenCheapest);
  if (!candidate)
    return {
      status: 'no_recommendation' as const,
      reason: 'no_proven_feasible_cost' as const,
      ranking,
    };
  const option = research.revision.options.find((item) => item.itineraryId === candidate.id)!;
  const evidence = new Map(research.revision.evidence.map((item) => [item.id, item]));
  const verifiedIds = option.evidenceIds.filter((id) => {
    const item = evidence.get(id);
    return (
      item &&
      item.retrievedAt !== null &&
      ['provider_verified', 'authoritative_url'].includes(item.verificationMethod) &&
      ['medium', 'high'].includes(item.confidence)
    );
  });
  if (!verifiedIds.length)
    return {
      status: 'no_recommendation' as const,
      reason: 'verified_source_missing' as const,
      ranking,
    };
  return {
    status: 'recommended' as const,
    itineraryId: candidate.id,
    totalMinor: candidate.totalMinor,
    currency,
    evidenceIds: [...verifiedIds].sort(),
    ranking,
  };
}

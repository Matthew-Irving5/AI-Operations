import { calculateItineraryTravelCost, requiredItineraryCostLines } from './travel-cost';

type Itinerary = Parameters<typeof requiredItineraryCostLines>[0];
type Quotes = Parameters<typeof calculateItineraryTravelCost>[2];

export type TravelRankingOption = {
  id: string;
  itinerary: Itinerary;
  quotes: Quotes;
  rejectionReasons: readonly string[];
};

/** Compare feasible options in one currency. Unknown totals cannot establish a cheapest option. */
export function rankTravelOptions(currency: string, options: readonly TravelRankingOption[]) {
  const ids = new Set<string>();
  const evaluated = options.map((option) => {
    if (!option.id || ids.has(option.id)) throw new Error('travel_option_id_invalid');
    ids.add(option.id);
    const cost = calculateItineraryTravelCost(currency, option.itinerary, option.quotes);
    return { id: option.id, rejectionReasons: [...option.rejectionReasons], ...cost };
  });
  const category = (option: (typeof evaluated)[number]) =>
    option.rejectionReasons.length ? 2 : option.totalMinor === null ? 1 : 0;
  evaluated.sort(
    (a, b) =>
      category(a) - category(b) ||
      (category(a) === 0 ? a.totalMinor! - b.totalMinor! : 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const cheapestKnown = evaluated.find((option) => category(option) === 0)?.totalMinor ?? null;
  const allFeasiblePriced = !evaluated.some((option) => category(option) === 1);
  return evaluated.map((option) => ({
    ...option,
    currency,
    differenceFromCheapestKnownMinor:
      category(option) === 0 && cheapestKnown !== null ? option.totalMinor! - cheapestKnown : null,
    provenCheapest:
      category(option) === 0 && allFeasiblePriced && option.totalMinor === cheapestKnown,
  }));
}

import { travelQuoteSchema, type TravelQuote, type TravelSegment } from '@ai-operations/contracts';

/** Derive required lines from selected components. Road vehicle counts must be supplied. */
export function requiredItineraryCostLines(
  input: Readonly<{
    segments: readonly TravelSegment[];
    lodgingIds: readonly string[];
    transferIds: readonly string[];
    travellerCount: number;
    vehicleCounts: Readonly<Record<string, number>>;
  }>,
): { id: string; quantity: number }[] {
  const positive = (value: number | undefined) => {
    if (value === undefined || !Number.isSafeInteger(value) || value < 1)
      throw new Error('travel_quantity_invalid');
    return value;
  };
  const travellers = positive(input.travellerCount);
  const lines: { id: string; quantity: number }[] = [];
  for (const segment of input.segments) {
    if (segment.mode === 'road') {
      const quantity = positive(input.vehicleCounts[segment.id]);
      for (const kind of ['rental', 'fuel', 'young_driver'])
        lines.push({ id: `${kind}:${segment.id}`, quantity });
    } else lines.push({ id: `fare:${segment.id}`, quantity: travellers });
  }
  for (const id of input.lodgingIds) lines.push({ id: `lodging:${id}`, quantity: 1 });
  for (const id of input.transferIds) lines.push({ id: `transfer:${id}`, quantity: 1 });
  return lines;
}

/** Match the itinerary's required cost lines to quotes before calculating a total. */
export function totalRequiredTravelCost(
  currency: string,
  required: readonly { id: string; quantity: number }[],
  quotes: readonly { id: string; quote: TravelQuote | null }[],
): { totalMinor: number | null; unknownCostIds: string[] } {
  const byId = new Map<string, TravelQuote | null>();
  for (const line of quotes) {
    if (byId.has(line.id)) throw new Error('travel_cost_id_invalid');
    byId.set(line.id, line.quote);
  }
  const requiredIds = new Set(required.map((line) => line.id));
  if (quotes.some((line) => !requiredIds.has(line.id)))
    throw new Error('travel_cost_id_unexpected');
  return totalVerifiedTravelCost(
    currency,
    required.map((line) => ({
      ...line,
      quote: byId.get(line.id) ?? null,
    })),
  );
}

/** Calculate only after deriving the required lines for the selected itinerary. */
export function calculateItineraryTravelCost(
  currency: string,
  itinerary: Parameters<typeof requiredItineraryCostLines>[0],
  quotes: readonly { id: string; quote: TravelQuote | null }[],
) {
  return totalRequiredTravelCost(currency, requiredItineraryCostLines(itinerary), quotes);
}

/** Each required line is priced per unit; null records a missing unavoidable cost. */
export function totalVerifiedTravelCost(
  currency: string,
  requiredCosts: readonly { id: string; quantity: number; quote: TravelQuote | null }[],
): { totalMinor: number | null; unknownCostIds: string[] } {
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('travel_currency_invalid');
  const ids = new Set<string>();
  const unknownCostIds: string[] = [];
  let total = 0n;
  for (const { id, quantity, quote } of requiredCosts) {
    if (!id || ids.has(id)) throw new Error('travel_cost_id_invalid');
    ids.add(id);
    if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error('travel_quantity_invalid');
    if (quote === null) {
      unknownCostIds.push(id);
      continue;
    }
    const parsed = travelQuoteSchema.parse(quote);
    if (parsed.currency !== currency) throw new Error('travel_currency_mismatch');
    if (
      parsed.status !== 'verified_live' ||
      parsed.priceMinor === null ||
      parsed.baggageMinor === null ||
      parsed.mandatoryFeesMinor === null
    ) {
      unknownCostIds.push(id);
      continue;
    }
    total +=
      (BigInt(parsed.priceMinor) +
        BigInt(parsed.baggageMinor) +
        BigInt(parsed.mandatoryFeesMinor)) *
      BigInt(quantity);
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('travel_cost_out_of_range');
  }
  return {
    totalMinor: requiredCosts.length && !unknownCostIds.length ? Number(total) : null,
    unknownCostIds,
  };
}

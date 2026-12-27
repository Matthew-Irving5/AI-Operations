import { travelQuoteSchema, type TravelQuote } from '@ai-operations/contracts';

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

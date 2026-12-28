import { decideFinanceOffer, evaluateFinanceOffer } from '@ai-operations/contracts';

type OfferCandidate = Readonly<{
  offer: unknown;
  accountConstraints: unknown;
  openingHistory: unknown[];
  historyComplete: boolean;
  openingKind: 'new_current' | 'new_credit' | 'donor_switch';
}>;

const riskOrder = { low: 0, medium: 1, high: 2, unknown: 3 };
const effortOrder = { low: 0, medium: 1, high: 2 };

/** Rank eligible offers by net expected value, retaining unresolved decisions. */
export function rankFinanceOffers(candidates: readonly OfferCandidate[], asOf: string) {
  const seen = new Set<string>();
  const ranked: {
    offerId: string;
    netExpectedMinor: number;
    risk: keyof typeof riskOrder;
    effort: keyof typeof effortOrder;
    deadline: string;
  }[] = [];
  const excluded: string[] = [];
  const unknown: string[] = [];
  for (const candidate of candidates) {
    const decision = decideFinanceOffer({ ...candidate, asOf });
    if (seen.has(decision.offerId)) throw new Error('duplicate_finance_offer');
    seen.add(decision.offerId);
    if (decision.state === 'excluded') excluded.push(decision.offerId);
    else if (decision.state === 'unknown') unknown.push(decision.offerId);
    else {
      const offer = evaluateFinanceOffer(candidate.offer, asOf);
      ranked.push({
        offerId: decision.offerId,
        netExpectedMinor: decision.netExpectedMinor,
        risk: offer.risk,
        effort: offer.effort,
        deadline: offer.deadline,
      });
    }
  }
  ranked.sort(
    (a, b) =>
      b.netExpectedMinor - a.netExpectedMinor ||
      riskOrder[a.risk] - riskOrder[b.risk] ||
      effortOrder[a.effort] - effortOrder[b.effort] ||
      (a.offerId < b.offerId ? -1 : a.offerId > b.offerId ? 1 : 0),
  );
  return Object.freeze({ ranked, excluded: excluded.sort(), unknown: unknown.sort() });
}

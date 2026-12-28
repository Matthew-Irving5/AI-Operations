import { z } from 'zod';
import { evaluateFinanceOffer } from './finance-offer.ts';

const sourceSchema = z.strictObject({
  offer: z.unknown(),
  promotionState: z.enum(['open', 'closed', 'unknown']),
  stateVerification: z.enum(['verified', 'unverified']),
  merchantTerms: z.array(
    z.strictObject({
      text: z.string().trim().min(1),
      verification: z.enum(['verified', 'unverified']),
    }),
  ),
});

/** Normalize supplied source terms before passing an offer to the eligibility gates. */
export function normalizeFinanceOfferSource(input: unknown, asOf: string) {
  const source = sourceSchema.parse(input);
  const evaluated = evaluateFinanceOffer(source.offer, asOf);
  const { grossExpectedMinor: _gross, netExpectedMinor: _net, eligibility, ...offer } = evaluated;
  const age = Date.parse(asOf) - Date.parse(offer.observedAt);
  const currentSource =
    age >= 0 &&
    age <= 24 * 60 * 60 * 1000 &&
    (offer.sourceAuthority === 'primary' || offer.sourceAuthority === 'authoritative');
  const state =
    currentSource && source.stateVerification === 'verified' && source.promotionState === 'closed'
      ? ('closed' as const)
      : eligibility === 'excluded'
        ? ('ineligible' as const)
        : source.stateVerification !== 'verified' ||
            source.promotionState !== 'open' ||
            source.merchantTerms.length === 0 ||
            source.merchantTerms.some((term) => term.verification !== 'verified') ||
            eligibility !== 'eligible'
          ? ('unknown' as const)
          : ('open' as const);
  const conditions = [
    ...new Set([
      ...offer.conditions,
      ...source.merchantTerms.map((term) => `Merchant terms: ${term.text}`),
    ]),
  ];
  return Object.freeze({
    state,
    offer: state === 'open' ? Object.freeze({ ...offer, conditions }) : null,
    merchantTerms: source.merchantTerms,
  });
}

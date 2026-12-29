import { z } from 'zod';
import { evaluateAccountOpeningWindow } from './finance-opportunities.ts';
import { evaluateFinanceOffer } from './finance-offer.ts';
import { evaluateAccountConstraints } from './finance-account-eligibility.ts';

const decisionInput = z.strictObject({
  offer: z.unknown(),
  accountConstraints: z.unknown(),
  openingHistory: z.array(z.unknown()),
  historyComplete: z.boolean(),
  openingKind: z.enum(['new_current', 'new_credit', 'donor_switch']),
  asOf: z.string().datetime({ offset: true }),
});

/** Combine hard eligibility gates before considering expected reward. */
export function decideFinanceOffer(input: unknown) {
  const parsed = decisionInput.parse(input);
  const offer = evaluateFinanceOffer(parsed.offer, parsed.asOf);
  const accounts = evaluateAccountConstraints(parsed.accountConstraints, parsed.asOf);
  const date = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(parsed.asOf));
  const window = evaluateAccountOpeningWindow(parsed.openingHistory, date, parsed.historyComplete);
  const openingState = parsed.openingKind === 'donor_switch' ? 'within_limit' : window.state;
  const excluded =
    offer.eligibility === 'excluded' ||
    accounts.state === 'excluded' ||
    openingState === 'limit_reached';
  const unknown =
    offer.eligibility === 'unknown' || accounts.state === 'unknown' || openingState === 'unknown';
  return Object.freeze({
    offerId: offer.id,
    state: excluded
      ? ('excluded' as const)
      : unknown
        ? ('unknown' as const)
        : ('eligible' as const),
    grossExpectedMinor: offer.grossExpectedMinor,
    netExpectedMinor: offer.netExpectedMinor,
    currency: offer.currency,
    openingState,
    evidenceIds: Object.freeze(
      [
        ...new Set([
          ...accounts.evidenceIds,
          ...window.evidenceIds,
          ...offer.requirements.flatMap((requirement) => requirement.evidenceIds),
        ]),
      ].sort(),
    ),
  });
}

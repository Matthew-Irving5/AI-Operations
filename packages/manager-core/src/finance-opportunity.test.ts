import { expect, it } from 'vitest';
import { evaluateFinanceOpportunityAttention } from './finance-opportunity';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const offer = {
  id: id(1),
  sourceUrl: 'https://example.com/offer',
  sourceAuthority: 'primary',
  observedAt: '2026-07-01T10:00:00Z',
  deadline: '2026-08-01T10:00:00Z',
  conditions: ['Keep account open', 'Meet minimum spend'],
  rewardMinor: 10000,
  costsMinor: 500,
  probabilityBps: 10000,
  currency: 'GBP',
  effort: 'low',
  risk: 'low',
  uncertainty: 'low',
  nextAction: 'review_terms',
  requirements: [{ key: 'terms', result: 'pass', verification: 'verified', evidenceIds: [id(2)] }],
};
const input = {
  offer,
  accountConstraints: {
    affectsMainAccount: false,
    requiresCreditCheck: false,
    mainAccountPreserved: null,
    creditEligibility: null,
    creditReportObservedAt: null,
    creditHistoryReconciled: false,
  },
  openingHistory: [],
  historyComplete: true,
  openingKind: 'new_current' as const,
  asOf: '2026-07-01T11:00:00Z',
};

it('suppresses repeat attention for equivalent terms and refreshed evidence', () => {
  const first = evaluateFinanceOpportunityAttention(input, null);
  expect(first.needsAttention).toBe(true);
  const repeat = evaluateFinanceOpportunityAttention(
    {
      ...input,
      offer: {
        ...offer,
        observedAt: '2026-07-01T11:00:00Z',
        conditions: ['Meet minimum spend', 'Keep  account open'],
        requirements: [{ ...offer.requirements[0], evidenceIds: [id(3)] }],
      },
    },
    first.fingerprint,
  );
  expect(repeat.fingerprint).toBe(first.fingerprint);
  expect(repeat.needsAttention).toBe(false);
});

it('notifies on revised source or conditions and suppresses ineligible offers', () => {
  const first = evaluateFinanceOpportunityAttention(input, null);
  expect(
    evaluateFinanceOpportunityAttention(
      {
        ...input,
        offer: { ...offer, conditions: ['Revised terms'] },
      },
      first.fingerprint,
    ).needsAttention,
  ).toBe(true);
  expect(
    evaluateFinanceOpportunityAttention(
      {
        ...input,
        offer: { ...offer, sourceUrl: 'https://example.com/new' },
      },
      first.fingerprint,
    ).needsAttention,
  ).toBe(true);
  expect(
    evaluateFinanceOpportunityAttention(
      {
        ...input,
        asOf: '2026-08-01T10:00:00Z',
      },
      null,
    ).needsAttention,
  ).toBe(false);
  expect(
    evaluateFinanceOpportunityAttention(
      {
        ...input,
        openingHistory: [],
        historyComplete: false,
      },
      null,
    ).needsAttention,
  ).toBe(false);
});

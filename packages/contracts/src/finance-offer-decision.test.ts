import { expect, it } from 'vitest';
import { decideFinanceOffer } from './finance-offer-decision';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const fact = { result: 'pass', verification: 'verified', evidenceIds: [id(1)] };
const accountFact = { ...fact, verification: 'user_verified' };
const input = {
  offer: {
    sourceAuthority: 'primary',
    conditions: ['Meet the published account terms.'],
    id: id(2),
    sourceUrl: 'https://example.com/offer',
    observedAt: '2026-07-01T10:00:00Z',
    deadline: '2026-08-01T10:00:00Z',
    rewardMinor: 10000,
    costsMinor: 500,
    probabilityBps: 10000,
    currency: 'GBP',
    effort: 'low',
    risk: 'unknown',
    uncertainty: 'unknown',
    nextAction: 'review_terms',
    requirements: [{ key: 'terms', ...fact }],
  },
  accountConstraints: {
    affectsMainAccount: true,
    requiresCreditCheck: true,
    creditReportObservedAt: '2026-07-01T10:00:00Z',
    creditHistoryReconciled: true,
    mainAccountPreserved: accountFact,
    creditEligibility: accountFact,
  },
  openingHistory: [3, 4].map((n) => ({
    id: id(n),
    date: '2026-06-01',
    kind: 'new_current',
    verification: 'user_verified',
  })),
  historyComplete: true,
  openingKind: 'new_current',
  asOf: '2026-07-02T10:00:00Z',
};

it('applies hard opening limits regardless of reward and distinguishes donor switches', () => {
  expect(decideFinanceOffer(input)).toMatchObject({
    state: 'excluded',
    openingState: 'limit_reached',
  });
  expect(decideFinanceOffer({ ...input, openingKind: 'donor_switch' })).toMatchObject({
    state: 'eligible',
    netExpectedMinor: 9500,
  });
});

it('preserves unknown credit and incomplete opening history', () => {
  expect(decideFinanceOffer({ ...input, openingHistory: [], historyComplete: false }).state).toBe(
    'unknown',
  );
  expect(
    decideFinanceOffer({
      ...input,
      openingKind: 'donor_switch',
      accountConstraints: { ...input.accountConstraints, creditEligibility: null },
    }).state,
  ).toBe('unknown');
});

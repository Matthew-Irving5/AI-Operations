import { expect, it } from 'vitest';
import { evaluateFinanceOffer } from './finance-offer';

const id = '00000000-0000-4000-8000-000000000122';
const offer = {
  sourceAuthority: 'primary',
  conditions: ['Keep the account open for the stated period.'],
  id,
  sourceUrl: 'https://example.com/offer',
  observedAt: '2026-07-01T10:00:00Z',
  deadline: '2026-07-10T10:00:00Z',
  rewardMinor: 12345,
  costsMinor: 200,
  probabilityBps: 7500,
  currency: 'GBP',
  effort: 'low',
  risk: 'unknown',
  uncertainty: 'medium',
  nextAction: 'review_terms',
  requirements: [
    { key: 'main_account', result: 'pass', verification: 'verified', evidenceIds: [id] },
  ],
};
const now = '2026-07-02T10:00:00Z';

it('calculates exact rounded integer expected values', () => {
  expect(evaluateFinanceOffer(offer, now)).toMatchObject({
    grossExpectedMinor: 9259,
    netExpectedMinor: 9059,
    eligibility: 'eligible',
  });
  expect(() => evaluateFinanceOffer({ ...offer, rewardMinor: 12.5 }, now)).toThrow();
});

it('excludes hard failures and expired offers and retains missing evidence as unknown', () => {
  expect(
    evaluateFinanceOffer(
      { ...offer, requirements: [{ ...offer.requirements[0], result: 'fail' }] },
      now,
    ).eligibility,
  ).toBe('excluded');
  expect(evaluateFinanceOffer(offer, offer.deadline).eligibility).toBe('excluded');
  expect(
    evaluateFinanceOffer(
      { ...offer, requirements: [{ ...offer.requirements[0], evidenceIds: [] }] },
      now,
    ).eligibility,
  ).toBe('unknown');
  expect(evaluateFinanceOffer(offer, '2026-06-01T10:00:00Z').eligibility).toBe('unknown');
  expect(evaluateFinanceOffer(offer, '2026-07-02T10:00:01Z').eligibility).toBe('unknown');
  expect(evaluateFinanceOffer({ ...offer, sourceAuthority: 'secondary' }, now).eligibility).toBe(
    'unknown',
  );
  expect(() => evaluateFinanceOffer({ ...offer, conditions: [] }, now)).toThrow();
});

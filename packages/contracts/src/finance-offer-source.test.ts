import { expect, it } from 'vitest';
import { normalizeFinanceOfferSource } from './finance-offer-source';
import { evaluateFinanceOffer } from './finance-offer';

const asOf = '2026-07-01T11:00:00Z';
const source = {
  promotionState: 'open',
  stateVerification: 'verified',
  merchantTerms: [{ text: ' UK purchases only ', verification: 'verified' }],
  offer: {
    id: '00000000-0000-4000-8000-000000000001',
    sourceUrl: 'https://example.com/offer',
    sourceAuthority: 'primary',
    observedAt: '2026-07-01T10:00:00Z',
    deadline: '2026-08-01T10:00:00Z',
    conditions: ['Meet minimum spend'],
    rewardMinor: 10000,
    costsMinor: 500,
    probabilityBps: 10000,
    currency: 'GBP',
    effort: 'low',
    risk: 'low',
    uncertainty: 'low',
    nextAction: 'review_terms',
    requirements: [
      {
        key: 'terms',
        result: 'pass',
        verification: 'verified',
        evidenceIds: ['00000000-0000-4000-8000-000000000002'],
      },
    ],
  },
};

it('passes verified merchant terms into the offer conditions', () => {
  const result = normalizeFinanceOfferSource(source, asOf);
  expect(result.state).toBe('open');
  expect(evaluateFinanceOffer(result.offer, asOf).conditions).toEqual([
    'Meet minimum spend',
    'Merchant terms: UK purchases only',
  ]);
});

it('excludes closed and expired offers and preserves indicative uncertainty', () => {
  expect(normalizeFinanceOfferSource({ ...source, promotionState: 'closed' }, asOf)).toMatchObject({
    state: 'closed',
    offer: null,
  });
  expect(
    normalizeFinanceOfferSource({ ...source, stateVerification: 'unverified' }, asOf),
  ).toMatchObject({ state: 'unknown', offer: null });
  expect(
    normalizeFinanceOfferSource(
      {
        ...source,
        promotionState: 'closed',
        offer: { ...source.offer, sourceAuthority: 'secondary' },
      },
      asOf,
    ).state,
  ).toBe('unknown');
  expect(normalizeFinanceOfferSource({ ...source, merchantTerms: [] }, asOf).state).toBe('unknown');
  expect(
    normalizeFinanceOfferSource(
      { ...source, merchantTerms: [{ text: 'UK purchases only', verification: 'unverified' }] },
      asOf,
    ).state,
  ).toBe('unknown');
  expect(normalizeFinanceOfferSource(source, source.offer.deadline).state).toBe('ineligible');
});

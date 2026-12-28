import { expect, it } from 'vitest';
import { rankFinanceOffers, rankFinanceOfferSources } from './finance-offer-ranking';
import { financeProviderFixture } from './fixtures/finance-offer-provider';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const asOf = '2026-07-01T11:00:00Z';
function candidate(n: number, rewardMinor: number) {
  return {
    offer: {
      id: id(n),
      sourceUrl: 'https://example.com/offer',
      sourceAuthority: 'primary',
      observedAt: '2026-07-01T10:00:00Z',
      deadline: '2026-08-01T10:00:00Z',
      conditions: ['Meet minimum spend'],
      rewardMinor,
      costsMinor: 500,
      probabilityBps: 10000,
      currency: 'GBP',
      effort: 'low',
      risk: 'low',
      uncertainty: 'low',
      nextAction: 'review_terms',
      requirements: [
        { key: 'terms', result: 'pass', verification: 'verified', evidenceIds: [id(9)] },
      ],
    },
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
  };
}

it('ranks eligible net values and keeps unknown and expired offers out', () => {
  const unknown = { ...candidate(3, 90000), historyComplete: false };
  const expired = candidate(4, 100000);
  expired.offer.deadline = asOf;
  const result = rankFinanceOffers(
    [candidate(1, 10000), unknown, expired, candidate(2, 15000)],
    asOf,
  );
  expect(result.ranked.map((entry) => [entry.offerId, entry.netExpectedMinor])).toEqual([
    [id(2), 14500],
    [id(1), 9500],
  ]);
  expect(result.unknown).toEqual([id(3)]);
  expect(result.excluded).toEqual([id(4)]);
});

it('uses risk, effort and stable IDs to break ties and rejects duplicate IDs', () => {
  const highRisk = candidate(1, 10000);
  highRisk.offer.risk = 'high';
  const highEffort = candidate(2, 10000);
  highEffort.offer.effort = 'high';
  const result = rankFinanceOffers(
    [highRisk, candidate(4, 10000), highEffort, candidate(3, 10000)],
    asOf,
  );
  expect(result.ranked.map((entry) => entry.offerId)).toEqual([id(3), id(4), id(2), id(1)]);
  expect(() => rankFinanceOffers([candidate(1, 10000), candidate(1, 20000)], asOf)).toThrow(
    'duplicate_finance_offer',
  );
});

it('normalizes source evidence before ranking and applies account policy', () => {
  const sourceCandidate = (n: number) => {
    const { offer, ...account } = candidate(n, 10000);
    return {
      ...account,
      source: {
        offer,
        promotionState: 'open' as 'open' | 'closed' | 'unknown',
        stateVerification: 'verified' as const,
        merchantTerms: [{ text: 'UK purchases only', verification: 'verified' as const }],
      },
    };
  };
  const open = sourceCandidate(1);
  const closed = sourceCandidate(2);
  closed.source.promotionState = 'closed';
  const expired = sourceCandidate(3);
  expired.source.offer.deadline = asOf;
  const indicative = sourceCandidate(4);
  indicative.source.promotionState = 'unknown';
  const accountUnknown = { ...sourceCandidate(5), historyComplete: false };
  const result = rankFinanceOfferSources([open, closed, expired, indicative, accountUnknown], asOf);
  expect(result.ranked.map((entry) => entry.offerId)).toEqual([id(1)]);
  expect(result.excluded).toEqual([id(2), id(3)]);
  expect(result.unknown).toEqual([id(4), id(5)]);
  expect(() =>
    rankFinanceOfferSources(
      [
        open,
        {
          ...closed,
          source: {
            ...closed.source,
            offer: open.source.offer,
          },
        },
      ],
      asOf,
    ),
  ).toThrow('duplicate_finance_offer');
});

it('validates synthetic provider responses through normalization and ranking', () => {
  const { offer: _offer, ...account } = candidate(1, 10000);
  const result = rankFinanceOfferSources(
    [{ ...account, source: financeProviderFixture.verified }],
    asOf,
  );
  expect(result.ranked).toMatchObject([
    {
      offerId: financeProviderFixture.verified.offer.id,
      netExpectedMinor: 9500,
    },
  ]);
  expect(() =>
    rankFinanceOfferSources([{ ...account, source: financeProviderFixture.invalid }], asOf),
  ).toThrow();
  const indicative = rankFinanceOfferSources(
    [{ ...account, source: financeProviderFixture.indicative }],
    asOf,
  );
  expect(indicative.ranked).toEqual([]);
  expect(indicative.unknown).toEqual([financeProviderFixture.verified.offer.id]);
});

import { expect, it } from 'vitest';
import {
  compareProcurementWatchObservation,
  procurementWatchSchema,
  validateProcurementWatchDecision,
} from './procurement-watch.ts';
const hard = { kind: 'hard', id: 'battery-life_1', label: 'Battery life' };
const preference = { ...hard, kind: 'preference' };

const url = 'https://example.org/product';
const time = '2026-12-21T10:00:00+01:00';
const request = {
  item: 'Headphones',
  purpose: 'Commute',
  market: 'UK',
  currency: 'GBP',
  maxTotalCostMinor: 5000,
  requiredBy: null,
  existingProducts: [],
  requirements: [hard, { ...preference, id: 'colour', weight: 10 }],
};
const offer = {
  currency: 'GBP',
  itemPriceMinor: 2000,
  deliveryMinor: 50,
  requiredAccessoriesMinor: 100,
  mandatoryFeesMinor: 0,
  priceType: 'current_offer',
  observedAt: time,
  sourceUrls: [url],
};
const candidate = {
  id: 'a',
  title: 'Headphones',
  productUrl: url,
  merchant: 'Store',
  offer,
  assessments: request.requirements.map((r) => ({
    requirementId: r.id,
    result: 'compatible',
    evidenceUrls: [url],
  })),
  reviews: [
    {
      sourceUrl: url,
      sourceKind: 'independent',
      retrievedAt: time,
      rating: 4,
      reviewCount: 2,
      summary: 'Good',
    },
  ],
  warrantySummary: 'One year',
  returnsSummary: '30 days',
  warrantyAndReturnsSourceUrls: [url],
  rationale: 'Fits',
};
const result = {
  candidateId: 'a',
  status: 'eligible',
  rank: 1,
  totalCostMinor: 2150,
  priceConfidence: 'current_verified',
  preferenceScore: 10,
  exclusionReasons: [],
};
const decision = {
  version: 1,
  request,
  candidates: [candidate],
  results: [result],
  selectedCandidateId: 'a',
  bestValueCandidateId: 'a',
  rankingReasons: ['Within budget'],
  rationale: 'Comparison',
};

const userId = '11c0d04b-9514-4ad8-983f-aaf4c21f32f2';
const decisionId = 'fd24dd6f-e6da-482a-81c9-dcc7c5279906';
const reference = { userId, decisionId, revision: 1, record: decision };
const watch = {
  userId,
  decisionId,
  decisionRevision: 1,
  candidateId: 'a',
  currency: 'GBP',
  threshold: { kind: 'at_or_below', amountMinor: 2000 },
  state: 'enabled',
  startsAt: '2026-12-21T10:00:00Z',
  expiresAt: '2026-12-21T11:00:00Z',
  maxDurationMinutes: 60,
};
const now = '2026-12-21T10:30:00Z';

it('binds a read-only watch to its decision and stops outside its lifecycle', () => {
  expect(validateProcurementWatchDecision(watch, reference, now)).toMatchObject({
    state: 'eligible',
    authority: 'observe_only',
  });
  for (const state of ['paused', 'cancelled']) {
    expect(validateProcurementWatchDecision({ ...watch, state }, reference, now).state).toBe(state);
  }
  expect(validateProcurementWatchDecision(watch, reference, watch.expiresAt).state).toBe('expired');
  expect(validateProcurementWatchDecision(watch, reference, '2026-12-21T09:59:59Z').state).toBe(
    'not_started',
  );
});

it('rejects mismatched decisions, currency, invalid thresholds and purchase instructions', () => {
  expect(() =>
    validateProcurementWatchDecision({ ...watch, currency: 'USD' }, reference, now),
  ).toThrow('procurement_watch_currency_mismatch');
  expect(() =>
    validateProcurementWatchDecision({ ...watch, decisionRevision: 2 }, reference, now),
  ).toThrow('procurement_watch_decision_mismatch');
  expect(
    procurementWatchSchema.safeParse({
      ...watch,
      threshold: { ...watch.threshold, amountMinor: 0 },
    }).success,
  ).toBe(false);
  expect(procurementWatchSchema.safeParse({ ...watch, maxDurationMinutes: 59 }).success).toBe(
    false,
  );
  expect(procurementWatchSchema.safeParse({ ...watch, action: 'purchase' }).success).toBe(false);
});

it('compares only fresh all-in offers against the inclusive threshold', () => {
  const source = { sourceUrl: url, observedAt: time };
  const observation = { status: 'available', candidateId: 'a', source, offer };
  expect(
    compareProcurementWatchObservation(
      { ...watch, threshold: { ...watch.threshold, amountMinor: 2150 } },
      reference,
      observation,
      now,
      7_200_000,
    ),
  ).toEqual({
    status: 'condition_met',
    totalMinor: 2150,
    currency: 'GBP',
    authority: 'observe_only',
  });
  expect(
    compareProcurementWatchObservation(watch, reference, observation, now, 7_200_000),
  ).toMatchObject({ status: 'condition_not_met', totalMinor: 2150 });
  expect(
    compareProcurementWatchObservation(
      { ...watch, state: 'paused' },
      reference,
      observation,
      now,
      7_200_000,
    ),
  ).toMatchObject({ status: 'inactive', state: 'paused' });
});

it('never alerts for unavailable, stale, unknown-cost or out-of-stock observations', () => {
  const source = { sourceUrl: url, observedAt: time };
  const observation = { status: 'available', candidateId: 'a', source, offer };
  expect(
    compareProcurementWatchObservation(watch, reference, { status: 'unavailable' }, now, 7_200_000),
  ).toMatchObject({ status: 'degraded', reason: 'source_unavailable' });
  expect(
    compareProcurementWatchObservation(
      watch,
      reference,
      { status: 'out_of_stock', candidateId: 'a', source },
      now,
      7_200_000,
    ),
  ).toMatchObject({ status: 'out_of_stock' });
  expect(compareProcurementWatchObservation(watch, reference, observation, now, 1)).toMatchObject({
    status: 'degraded',
    reason: 'source_not_current',
  });
  expect(
    compareProcurementWatchObservation(
      watch,
      reference,
      { ...observation, offer: { ...offer, deliveryMinor: null } },
      now,
      7_200_000,
    ),
  ).toMatchObject({ status: 'degraded', reason: 'all_in_cost_unknown' });
  expect(
    compareProcurementWatchObservation(
      watch,
      reference,
      { ...observation, offer: { ...offer, currency: 'USD' } },
      now,
      7_200_000,
    ),
  ).toMatchObject({ status: 'degraded', reason: 'currency_mismatch' });
});

import { expect, it } from 'vitest';
import type { TravelQuote } from '@ai-operations/contracts';
import { totalVerifiedTravelCost } from './travel-cost';

const time = '2026-12-01T12:00:00Z';
const quote: TravelQuote = {
  status: 'verified_live',
  currency: 'GBP',
  priceMinor: 100,
  baggageMinor: 20,
  mandatoryFeesMinor: 5,
  evidence: {
    contractVersion: 1,
    id: '6056f246-3a7d-4d81-9a7d-c7005c914967',
    userId: '11b56536-e2d1-42f0-bd8c-62bf4a90ae5e',
    sourceType: 'external_url',
    sourceObjectId: null,
    researchSourceId: null,
    sourceRecordTable: null,
    sourceRecordId: null,
    sourceUrl: 'https://example.test/quote',
    sourceKey: null,
    title: 'Synthetic quote',
    sha256: null,
    capturedAt: null,
    retrievedAt: time,
    verificationMethod: 'authoritative_url',
    confidence: 'high',
    expiresAt: null,
    workflowRunId: null,
    aiCallId: null,
    traceEventId: null,
    promptVersionId: null,
    modelId: null,
    provenance: {},
    createdAt: time,
  },
};

it('totals all verified per-unit components for the group', () => {
  expect(
    totalVerifiedTravelCost('GBP', [
      { id: 'fare', quantity: 3, quote },
      { id: 'transfer', quantity: 1, quote: { ...quote, priceMinor: 200, baggageMinor: 0 } },
    ]),
  ).toEqual({ totalMinor: 580, unknownCostIds: [] });
});

it('preserves unknown unavoidable costs and rejects mixed currency and overflow', () => {
  expect(
    totalVerifiedTravelCost('GBP', [
      { id: 'fare', quantity: 1, quote },
      { id: 'fuel', quantity: 1, quote: null },
      { id: 'fees', quantity: 1, quote: { ...quote, mandatoryFeesMinor: null } },
      { id: 'old', quantity: 1, quote: { ...quote, status: 'historical' } },
    ]),
  ).toEqual({ totalMinor: null, unknownCostIds: ['fuel', 'fees', 'old'] });
  expect(() => totalVerifiedTravelCost('EUR', [{ id: 'fare', quantity: 1, quote }])).toThrow(
    'travel_currency_mismatch',
  );
  expect(() =>
    totalVerifiedTravelCost('GBP', [{ id: 'fare', quantity: Number.MAX_SAFE_INTEGER, quote }]),
  ).toThrow('travel_cost_out_of_range');
});

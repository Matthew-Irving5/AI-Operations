import { expect, it } from 'vitest';
import type { TravelQuote } from '@ai-operations/contracts';
import {
  calculateItineraryTravelCost,
  requiredItineraryCostLines,
  totalRequiredTravelCost,
  totalVerifiedTravelCost,
} from './travel-cost';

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

it('requires a quote for every required cost line before declaring a total', () => {
  const required = [
    { id: 'fare', quantity: 2 },
    { id: 'fuel', quantity: 1 },
  ];
  expect(totalRequiredTravelCost('GBP', required, [{ id: 'fare', quote }])).toEqual({
    totalMinor: null,
    unknownCostIds: ['fuel'],
  });
  expect(
    totalRequiredTravelCost('GBP', required, [
      { id: 'fuel', quote },
      { id: 'fare', quote },
    ]),
  ).toEqual({ totalMinor: 375, unknownCostIds: [] });
  expect(() => totalRequiredTravelCost('GBP', required, [{ id: 'extra', quote }])).toThrow(
    'travel_cost_id_unexpected',
  );
  expect(() =>
    totalRequiredTravelCost('GBP', required, [
      { id: 'fare', quote },
      { id: 'fare', quote },
    ]),
  ).toThrow('travel_cost_id_invalid');
});

it('derives unavoidable lines for each transport and group component', () => {
  const segment = {
    id: 'flight',
    tripId: 'trip',
    tripRevision: 1,
    mode: 'flight' as const,
    origin: 'A',
    destination: 'B',
    departureAt: '2026-12-01T12:00:00Z',
    arrivalAt: '2026-12-01T13:00:00Z',
  };
  const required = requiredItineraryCostLines({
    segments: [segment, { ...segment, id: 'car', mode: 'road' }],
    lodgingIds: ['stay'],
    transferIds: ['airport'],
    travellerCount: 3,
    vehicleCounts: { car: 1 },
  });
  expect(required).toEqual([
    { id: 'fare:flight', quantity: 3 },
    { id: 'rental:car', quantity: 1 },
    { id: 'fuel:car', quantity: 1 },
    { id: 'young_driver:car', quantity: 1 },
    { id: 'lodging:stay', quantity: 1 },
    { id: 'transfer:airport', quantity: 1 },
  ]);
  expect(
    totalRequiredTravelCost('GBP', required, [{ id: 'fare:flight', quote }]).unknownCostIds,
  ).toEqual(['rental:car', 'fuel:car', 'young_driver:car', 'lodging:stay', 'transfer:airport']);
});

it('calculates only after checking selected itinerary components', () => {
  expect(
    calculateItineraryTravelCost(
      'GBP',
      {
        segments: [],
        lodgingIds: ['stay'],
        transferIds: ['airport'],
        travellerCount: 2,
        vehicleCounts: {},
      },
      [{ id: 'lodging:stay', quote }],
    ),
  ).toEqual({ totalMinor: null, unknownCostIds: ['transfer:airport'] });
});

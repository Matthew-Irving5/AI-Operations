import { expect, it } from 'vitest';
import type { TravelQuote } from '@ai-operations/contracts';
import { rankTravelOptions, type TravelRankingOption } from './travel-ranking';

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

function option(
  id: string,
  price: number | null,
  rejectionReasons: string[] = [],
): TravelRankingOption {
  return {
    id,
    rejectionReasons,
    itinerary: {
      segments: [],
      lodgingIds: ['stay'],
      transferIds: [],
      travellerCount: 1,
      vehicleCounts: {},
    },
    quotes: price === null ? [] : [{ id: 'lodging:stay', quote: { ...quote, priceMinor: price } }],
  };
}

it('orders feasible all-in costs, preserves unknowns and explains rejections', () => {
  const ranked = rankTravelOptions('GBP', [
    option('rejected', 0, ['transfer_too_short:t']),
    option('unknown', null),
    option('expensive', 200),
    option('cheap', 100),
  ]);
  expect(ranked.map(({ id }) => id)).toEqual(['cheap', 'expensive', 'unknown', 'rejected']);
  expect(ranked[1]).toMatchObject({ totalMinor: 225, differenceFromCheapestKnownMinor: 100 });
  expect(ranked[2]).toMatchObject({ totalMinor: null, unknownCostIds: ['lodging:stay'] });
  expect(ranked[3]).toMatchObject({
    rejectionReasons: ['transfer_too_short:t'],
    provenCheapest: false,
  });
  expect(ranked.every((item) => !item.provenCheapest)).toBe(true);
});

it('proves cheapest ties only among feasible priced options and rejects duplicate IDs', () => {
  const ranked = rankTravelOptions('GBP', [
    option('b', 100),
    option('a', 100),
    option('x', null, ['overlap']),
  ]);
  expect(ranked.map(({ id, provenCheapest }) => [id, provenCheapest])).toEqual([
    ['a', true],
    ['b', true],
    ['x', false],
  ]);
  expect(() => rankTravelOptions('GBP', [option('a', 1), option('a', 2)])).toThrow(
    'travel_option_id_invalid',
  );
});

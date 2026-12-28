import { expect, it } from 'vitest';
import { recommendTravelResearch } from './travel-plan-ranking';
const ids = [
  '11c0d04b-9514-4ad8-983f-aaf4c21f32f2',
  'fd24dd6f-e6da-482a-81c9-dcc7c5279906',
  '52f1a55e-67bc-44e2-8cfe-779343c17002',
  '0c9ed783-4273-4e38-9e57-8c1ce869d906',
  '97212a80-f17e-426f-a6ed-095e50d942ec',
  'da5289af-dffe-4b50-8d88-fc94178f7e1a',
  'cc32e836-bc4f-4f65-b35c-14be094189f4',
  '6056f246-3a7d-4d81-9a7d-c7005c914967',
] as const;
const [tripId, userId, groupId, personId, segmentId, lodgingId, itineraryId, bedId] = ids;
const reference = { tripId, tripRevision: 1 };
const plan = {
  trip: { tripId, userId, revision: 1, title: 'Example', chosenItineraryId: itineraryId },
  group: {
    id: groupId,
    userId,
    tripId,
    revision: 1,
    travellers: [
      {
        id: personId,
        category: 'adult',
        ageYears: null,
        separateBedRequired: true,
        checkedBaggageGrams: 20_000,
      },
    ],
  },
  segments: [
    {
      ...reference,
      id: segmentId,
      mode: 'rail',
      origin: 'A',
      destination: 'B',
      departureAt: '2026-12-01T08:00:00Z',
      arrivalAt: '2026-12-01T09:00:00Z',
    },
  ],
  lodgings: [
    {
      ...reference,
      id: lodgingId,
      location: 'B',
      rooms: [
        {
          id: lodgingId,
          permittedOccupancy: 2,
          beds: [{ id: bedId, capacity: 2, travellerIds: [personId] }],
        },
      ],
    },
  ],
  activities: [],
  constraints: [],
  itineraries: [
    {
      ...reference,
      id: itineraryId,
      groupId,
      segmentIds: [segmentId],
      lodgingIds: [lodgingId],
      activityIds: [],
      constraintIds: [],
    },
  ],
};

const timestamp = '2026-12-01T12:00:00Z';
const validEvidence = {
  contractVersion: 1,
  id: '6056f246-3a7d-4d81-9a7d-c7005c914967',
  userId,
  sourceType: 'external_url',
  sourceObjectId: null,
  researchSourceId: null,
  sourceRecordTable: null,
  sourceRecordId: null,
  sourceUrl: 'https://example.test/authoritative-source',
  sourceKey: null,
  title: 'Authoritative source',
  sha256: null,
  capturedAt: null,
  retrievedAt: timestamp,
  verificationMethod: 'authoritative_url',
  confidence: 'high',
  expiresAt: null,
  workflowRunId: null,
  aiCallId: null,
  traceEventId: null,
  promptVersionId: null,
  modelId: null,
  provenance: {},
  createdAt: timestamp,
} as const;

const snapshot = {
  plan,
  requirements: [{ id: bedId, text: 'Keep the original travel requirement' }],
  report: { id: bedId, userId, tripId, tripRevision: 1 },
  evidence: [{ ...validEvidence, userId }],
  options: [{ itineraryId, evidenceIds: [validEvidence.id] }],
};

const expected = { userId, tripId, tripRevision: 1 };
const quote = {
  status: 'verified_live' as const,
  currency: 'GBP',
  priceMinor: 100,
  baggageMinor: 20,
  mandatoryFeesMinor: 5,
  evidence: { ...validEvidence, userId },
};
const pricing = [
  {
    itineraryId,
    transferIds: [],
    vehicleCounts: {},
    quotes: [
      { id: `fare:${segmentId}`, quote },
      { id: `lodging:${lodgingId}`, quote },
    ],
  },
];

it('recommends a feasible priced itinerary with selected source evidence', () => {
  expect(
    recommendTravelResearch(expected, { status: 'researched', revision: snapshot }, 'GBP', pricing),
  ).toMatchObject({
    status: 'recommended',
    itineraryId,
    totalMinor: 250,
    evidenceIds: [validEvidence.id],
  });
});

it('never recommends degraded, infeasible, unpriced or unverified options', () => {
  expect(
    recommendTravelResearch(expected, { status: 'failed', reason: 'quota_exhausted' }, 'GBP', []),
  ).toEqual({ status: 'degraded', reference: expected, reason: 'quota_exhausted' });
  const constraint = {
    id: bedId,
    tripId,
    tripRevision: 1,
    type: 'latest_arrival',
    segmentId,
    at: '2026-12-01T08:30:00Z',
  };
  const infeasible = {
    ...snapshot,
    plan: {
      ...plan,
      constraints: [constraint],
      itineraries: [{ ...plan.itineraries[0], constraintIds: [bedId] }],
    },
  };
  const recommend = (revision: unknown, prices = pricing) =>
    recommendTravelResearch(expected, { status: 'researched', revision }, 'GBP', prices);
  expect(recommend(infeasible)).toMatchObject({
    status: 'no_recommendation',
    reason: 'no_proven_feasible_cost',
  });
  expect(recommend(snapshot, [{ ...pricing[0]!, quotes: [] }])).toMatchObject({
    status: 'no_recommendation',
    reason: 'no_proven_feasible_cost',
  });
  expect(recommend({ ...snapshot, options: [{ itineraryId, evidenceIds: [] }] })).toMatchObject({
    status: 'no_recommendation',
    reason: 'verified_source_missing',
  });
});

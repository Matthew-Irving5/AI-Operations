import { normalizeTravelResearchResult } from './travel-research-result.ts';
import { expect, it } from 'vitest';
import { travelResearchRevisionSchema } from './travel-research-revision.ts';
const ids = [
  '11c0d04b-9514-4ad8-983f-aaf4c21f32f2',
  'fd24dd6f-e6da-482a-81c9-dcc7c5279906',
  '52f1a55e-67bc-44e2-8cfe-779343c17002',
  '0c9ed783-4273-4e38-9e57-8c1ce869d906',
  '97212a80-f17e-426f-a6ed-095e50d942ec',
  'da5289af-dffe-4b50-8d88-fc94178f7e1a',
  'cc32e836-bc4f-4f65-b35c-14be094189f4',
  '6056f246-3a7d-4d81-9a7d-c7005c914967',
];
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

it('retains requirements, report and dated source for the selected revision', () => {
  const parsed = travelResearchRevisionSchema.parse(snapshot);
  expect(parsed).toEqual(snapshot);
  expect(parsed.plan.trip.chosenItineraryId).toBe(itineraryId);
  expect(parsed.evidence[0]?.retrievedAt).toBe(timestamp);
});

it('rejects cross-owner evidence, wrong report revisions and dangling option references', () => {
  for (const patch of [
    { report: { ...snapshot.report, tripRevision: 2 } },
    { evidence: [{ ...snapshot.evidence[0], userId: tripId }] },
    { options: [{ itineraryId, evidenceIds: [tripId] }] },
    { options: [] },
    { requirements: [...snapshot.requirements, ...snapshot.requirements] },
  ]) {
    expect(travelResearchRevisionSchema.safeParse({ ...snapshot, ...patch }).success).toBe(false);
  }
});

it('allows explicitly unresearched options without inventing evidence', () => {
  expect(
    travelResearchRevisionSchema.safeParse({
      ...snapshot,
      evidence: [],
      options: [{ itineraryId, evidenceIds: [] }],
    }).success,
  ).toBe(true);
});

it('accepts researched revisions only for the requested trip owner and revision', () => {
  const reference = { userId, tripId, tripRevision: 1 };
  const result = { status: 'researched', revision: snapshot };
  expect(normalizeTravelResearchResult(reference, result)).toMatchObject({
    status: 'researched',
    reference,
    revision: snapshot,
  });
  expect(normalizeTravelResearchResult({ ...reference, tripRevision: 2 }, result)).toEqual({
    status: 'degraded',
    reference: { ...reference, tripRevision: 2 },
    reason: 'revision_mismatch',
  });
  expect(normalizeTravelResearchResult({ ...reference, userId: tripId }, result)).toMatchObject({
    status: 'degraded',
    reason: 'revision_mismatch',
  });
});

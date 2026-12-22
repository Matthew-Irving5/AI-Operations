import { expect, it } from 'vitest';
import { travelQuoteSchema } from './travel.ts';
const timestamp = '2026-12-01T12:00:00Z';
const userId = '11b56536-e2d1-42f0-bd8c-62bf4a90ae5e';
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
const quote = {
  status: 'verified_live',
  currency: 'GBP',
  priceMinor: 12500,
  baggageMinor: 0,
  mandatoryFeesMinor: null,
  evidence: validEvidence,
};

it('retains live source and retrieval evidence, distinguishing unknown fees from included baggage', () => {
  expect(travelQuoteSchema.parse(quote)).toEqual(quote);
});

it.each(['historical', 'indicative', 'unknown'])(
  'keeps %s prices distinct from verified quotes',
  (status) => {
    const input = {
      ...quote,
      status,
      evidence: null,
      priceMinor: status === 'unknown' ? null : quote.priceMinor,
    };
    expect(travelQuoteSchema.parse(input)).toEqual(input);
  },
);

it.each([
  { status: 'bookable' },
  { currency: 'gbp' },
  { mandatoryFeesMinor: 0.1 },
  { priceMinor: null },
  { evidence: null },
  { evidence: { ...validEvidence, sourceUrl: null } },
  { evidence: { ...validEvidence, retrievedAt: null } },
  { evidence: { ...validEvidence, verificationMethod: 'model_inference' } },
  { evidence: { ...validEvidence, expiresAt: timestamp } },
])('rejects invalid quote or unsupported live claim %#', (patch) => {
  expect(travelQuoteSchema.safeParse({ ...quote, ...patch }).success).toBe(false);
});

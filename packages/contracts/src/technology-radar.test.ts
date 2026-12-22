import { describe, expect, it } from 'vitest';
import { technologyRadarObservationSchema as schema } from './technology-radar.ts';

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
const observation = {
  claim: 'The release adds offline evaluation',
  category: 'evaluation tooling',
  maturity: 'preview',
  overlap: 'Existing benchmark runner',
  publishedAt: '2026-12-01T12:30:00+01:00',
  retrievedAt: timestamp,
  evidence: validEvidence,
  rationale: 'The release notes describe the offline flag.',
  status: 'verified',
};

describe('technology radar observation', () => {
  it('preserves a sourced observation across time zones', () => {
    expect(schema.parse(observation)).toEqual(observation);
  });

  it.each([
    { publishedAt: 'not a date' },
    { retrievedAt: '2026-12-01T12:00:00' },
    { publishedAt: '2026-12-01T12:01:00Z' },
  ])('rejects invalid timestamps %j', (fields) => {
    expect(schema.safeParse({ ...observation, ...fields }).success).toBe(false);
  });

  it.each([
    null,
    { ...validEvidence, verificationMethod: 'model_inference' },
    { ...validEvidence, confidence: 'unknown' },
    { ...validEvidence, retrievedAt: '2026-11-30T12:00:00Z' },
  ])('keeps unsupported claims uncertain (%#)', (evidence) => {
    const input = { ...observation, evidence };
    expect(schema.safeParse(input).success).toBe(false);
    expect(schema.parse({ ...input, status: 'uncertain' }).status).toBe('uncertain');
  });
});

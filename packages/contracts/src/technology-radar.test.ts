import { describe, expect, it } from 'vitest';
import {
  compareTechnologyRadarObservations,
  technologyRadarFingerprint,
  technologyRadarObservationSchema as schema,
} from './technology-radar.ts';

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

describe('technology radar material comparison', () => {
  const parsed = schema.parse(observation);

  it('matches the database fingerprint fixture', async () => {
    const fixture = schema.parse({
      ...parsed,
      claim: 'Synthetic release',
      category: 'evaluation',
      maturity: 'preview',
      overlap: 'existing',
    });
    expect(await technologyRadarFingerprint(fixture)).toBe(
      '4d8f2c7504fb3cfaa2196caaab600d7fc97b1487719d21f9061032c3a16a2777',
    );
  });

  it('identifies a new observation with a stable SHA-256 fingerprint', async () => {
    const result = await compareTechnologyRadarObservations(null, parsed);
    expect(result.kind).toBe('new');
    expect(result.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(await technologyRadarFingerprint(parsed)).toBe(result.fingerprint);
  });

  it('suppresses repeated retrievals and changes to explanatory metadata', async () => {
    const retrievedAt = '2026-12-02T12:00:00Z';
    const repeated = schema.parse({
      ...parsed,
      claim: 'The release adds  offline evaluation',
      retrievedAt,
      evidence: { ...validEvidence, id: 'ca49be84-66fc-497b-9d1c-dcad2b2acb82', retrievedAt },
      rationale: 'The same release was retrieved again.',
    });
    const result = await compareTechnologyRadarObservations(parsed, repeated);
    expect(result.kind).toBe('unchanged');
    expect(result.changedFields).toEqual([]);
    expect(result.fingerprint).toBe(await technologyRadarFingerprint(parsed));
  });

  it('reports maturity changes and conflicting claims from another source', async () => {
    const changed = schema.parse({
      ...parsed,
      maturity: 'stable',
      claim: 'The release removes offline evaluation',
      evidence: { ...validEvidence, sourceUrl: 'https://example.test/other-source' },
    });
    const result = await compareTechnologyRadarObservations(parsed, changed);
    expect(result.kind).toBe('changed');
    expect(result.changedFields).toEqual(['claim', 'maturity']);
    expect(result.fingerprint).not.toBe(await technologyRadarFingerprint(parsed));
  });

  it('rejects unsupported verification and surfaces uncertainty changes', async () => {
    await expect(
      compareTechnologyRadarObservations(parsed, {
        ...parsed,
        evidence: null,
      }),
    ).rejects.toThrow();
    const uncertain = schema.parse({ ...parsed, evidence: null, status: 'uncertain' });
    const result = await compareTechnologyRadarObservations(parsed, uncertain);
    expect(result.changedFields).toEqual(['status']);
  });
});

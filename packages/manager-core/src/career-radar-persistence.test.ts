import { expect, it, vi } from 'vitest';
import {
  technologyRadarFingerprint,
  technologyRadarObservationSchema,
} from '@ai-operations/contracts';
import { createCareerRadarPersistence } from './career-radar-persistence.ts';

const observation = technologyRadarObservationSchema.parse({
  claim: 'Synthetic release',
  category: 'evaluation',
  maturity: 'preview',
  overlap: 'existing',
  rationale: 'Awaiting independent evidence',
  status: 'uncertain',
  publishedAt: '2026-12-01T10:00:00Z',
  retrievedAt: '2026-12-01T12:00:00Z',
  evidence: null,
});
const input = {
  userId: '00000000-0000-4000-8000-000000000131',
  requestId: '00000000-0000-4000-8000-000000000134',
  technologyKey: 'synthetic-tool',
  observation,
};

it('records validated observations through the scoped RPC and checks its fingerprint', async () => {
  const fingerprint = await technologyRadarFingerprint(observation);
  const response = { id: input.requestId, kind: 'new', fingerprint, replay: false };
  const rpc = vi.fn().mockResolvedValue({ data: response, error: null });
  await expect(createCareerRadarPersistence({ rpc }).record(input)).resolves.toEqual(response);
  expect(rpc).toHaveBeenCalledWith('record_career_radar_observation', {
    p_user_id: input.userId,
    p_technology_key: input.technologyKey,
    p_request_id: input.requestId,
    p_observation: observation,
  });
});

it('rejects invalid inputs before calling the RPC', async () => {
  const rpc = vi.fn();
  await expect(
    createCareerRadarPersistence({ rpc }).record({ ...input, userId: 'invalid' }),
  ).rejects.toThrow('career_radar_input_invalid');
  expect(rpc).not.toHaveBeenCalled();
});

it('redacts database errors and rejects mismatched fingerprints', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ data: null, error: { message: 'private detail' } })
    .mockResolvedValueOnce({
      data: { id: input.requestId, kind: 'new', fingerprint: 'a'.repeat(64), replay: false },
      error: null,
    });
  const persistence = createCareerRadarPersistence({ rpc });
  await expect(persistence.record(input)).rejects.toThrow('career_radar_persistence_failed');
  await expect(persistence.record(input)).rejects.toThrow(
    'career_radar_persistence_response_invalid',
  );
});

it('suppresses duplicate, unchanged and unverified attention', async () => {
  const verified = technologyRadarObservationSchema.parse({
    ...observation,
    status: 'verified',
    evidence: {
      contractVersion: 1,
      id: '00000000-0000-4000-8000-000000000133',
      userId: input.userId,
      sourceType: 'external_url',
      sourceObjectId: null,
      researchSourceId: null,
      sourceRecordTable: null,
      sourceRecordId: null,
      sourceUrl: 'https://example.test/release',
      sourceKey: null,
      title: 'Synthetic release',
      sha256: null,
      capturedAt: null,
      retrievedAt: observation.retrievedAt,
      verificationMethod: 'authoritative_url',
      confidence: 'high',
      expiresAt: null,
      workflowRunId: null,
      aiCallId: null,
      traceEventId: null,
      promptVersionId: null,
      modelId: null,
      provenance: {},
      createdAt: observation.retrievedAt,
    },
  });
  const fingerprint = await technologyRadarFingerprint(verified);
  const uncertainFingerprint = await technologyRadarFingerprint(observation);
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({
      data: { id: input.requestId, kind: 'new', fingerprint, replay: false },
    })
    .mockResolvedValueOnce({
      data: { id: input.requestId, kind: 'new', fingerprint, replay: true },
    })
    .mockResolvedValueOnce({
      data: { id: input.requestId, kind: 'unchanged', fingerprint, replay: false },
    })
    .mockResolvedValueOnce({
      data: {
        id: input.requestId,
        kind: 'changed',
        fingerprint: uncertainFingerprint,
        replay: false,
      },
    });
  const persistence = createCareerRadarPersistence({ rpc });
  const verifiedInput = { ...input, observation: verified };
  const policy = { asOf: '2026-12-01T12:00:00Z', maxAgeMs: 300_000 };
  expect((await persistence.recordForAttention(verifiedInput, policy)).attentionEligible).toBe(
    true,
  );
  expect((await persistence.recordForAttention(verifiedInput, policy)).attentionEligible).toBe(
    false,
  );
  expect((await persistence.recordForAttention(verifiedInput, policy)).attentionEligible).toBe(
    false,
  );
  const uncertain = await persistence.recordForAttention(input, policy);
  expect(uncertain.attentionEligible).toBe(false);
  expect(uncertain.recommendation.kind).toBe('watch');
});

it('suppresses stale and expired verified radar evidence even for changed records', async () => {
  const evidence = {
    contractVersion: 1,
    id: '00000000-0000-4000-8000-000000000133',
    userId: input.userId,
    sourceType: 'external_url',
    sourceObjectId: null,
    researchSourceId: null,
    sourceRecordTable: null,
    sourceRecordId: null,
    sourceUrl: 'https://example.test/release',
    sourceKey: null,
    title: 'Synthetic release',
    sha256: null,
    capturedAt: null,
    retrievedAt: observation.retrievedAt,
    verificationMethod: 'authoritative_url',
    confidence: 'high',
    expiresAt: null,
    workflowRunId: null,
    aiCallId: null,
    traceEventId: null,
    promptVersionId: null,
    modelId: null,
    provenance: {},
    createdAt: observation.retrievedAt,
  };
  for (const [expiry, asOf, maxAgeMs] of [
    [null, '2026-12-01T12:05:00Z', 299_999],
    ['2026-12-01T12:05:00Z', '2026-12-01T12:05:00Z', 600_000],
  ] as const) {
    const verified = technologyRadarObservationSchema.parse({
      ...observation,
      status: 'verified',
      evidence: { ...evidence, expiresAt: expiry },
    });
    const fingerprint = await technologyRadarFingerprint(verified);
    const rpc = vi.fn().mockResolvedValue({
      data: { id: input.requestId, kind: 'changed', fingerprint, replay: false },
    });
    const result = await createCareerRadarPersistence({ rpc }).recordForAttention(
      { ...input, observation: verified },
      { asOf, maxAgeMs },
    );
    expect(result.attentionEligible).toBe(false);
  }
});

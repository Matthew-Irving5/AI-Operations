import { expect, it, vi } from 'vitest';
import { technologyRadarFingerprint, technologyRadarObservationSchema } from '@ai-operations/contracts';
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
  await expect(createCareerRadarPersistence({ rpc }).record({ ...input, userId: 'invalid' }))
    .rejects.toThrow('career_radar_input_invalid');
  expect(rpc).not.toHaveBeenCalled();
});

it('redacts database errors and rejects mismatched fingerprints', async () => {
  const rpc = vi.fn()
    .mockResolvedValueOnce({ data: null, error: { message: 'private detail' } })
    .mockResolvedValueOnce({
      data: { id: input.requestId, kind: 'new', fingerprint: 'a'.repeat(64), replay: false },
      error: null,
    });
  const persistence = createCareerRadarPersistence({ rpc });
  await expect(persistence.record(input)).rejects.toThrow('career_radar_persistence_failed');
  await expect(persistence.record(input)).rejects.toThrow('career_radar_persistence_response_invalid');
});

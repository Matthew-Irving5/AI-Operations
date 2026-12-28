import { z } from 'zod';
import {
  assessTechnologyRadarRecommendation,
  technologyRadarFingerprint,
  technologyRadarRecordInputSchema,
  technologyRadarRecordResultSchema,
} from '@ai-operations/contracts';
import type { DelegationRpcClient } from './delegation-persistence.ts';

const attentionPolicy = z.strictObject({
  asOf: z.iso.datetime({ offset: true }),
  maxAgeMs: z.int().nonnegative(),
});

export function createCareerRadarPersistence(client: DelegationRpcClient) {
  async function record(input: unknown) {
    const parsed = technologyRadarRecordInputSchema.safeParse(input);
    if (!parsed.success) throw new Error('career_radar_input_invalid');
    const { userId, technologyKey, requestId, observation } = parsed.data;
    const fingerprint = await technologyRadarFingerprint(observation);
    const result = await client
      .rpc('record_career_radar_observation', {
        p_user_id: userId,
        p_technology_key: technologyKey,
        p_request_id: requestId,
        p_observation: observation,
      })
      .catch(() => {
        throw new Error('career_radar_persistence_failed');
      });
    if (result.error) throw new Error('career_radar_persistence_failed');
    const response = technologyRadarRecordResultSchema.safeParse(result.data);
    if (!response.success || response.data.fingerprint !== fingerprint) {
      throw new Error('career_radar_persistence_response_invalid');
    }
    return response.data;
  }
  return {
    record,
    async recordForAttention(input: unknown, policy: z.input<typeof attentionPolicy>) {
      const parsed = technologyRadarRecordInputSchema.safeParse(input);
      if (!parsed.success) throw new Error('career_radar_input_invalid');
      const { asOf, maxAgeMs } = attentionPolicy.parse(policy);
      const now = Date.parse(asOf);
      const evidence = parsed.data.observation.evidence;
      const retrieved = evidence?.retrievedAt ? Date.parse(evidence.retrievedAt) : NaN;
      const fresh =
        Number.isFinite(retrieved) &&
        retrieved <= now &&
        now - retrieved <= maxAgeMs &&
        (!evidence?.expiresAt || now < Date.parse(evidence.expiresAt));
      const recorded = await record(parsed.data);
      const recommendation = assessTechnologyRadarRecommendation({
        mode: 'recommendation',
        observation: parsed.data.observation,
      });
      return {
        recorded,
        recommendation,
        attentionEligible:
          !recorded.replay &&
          recorded.kind !== 'unchanged' &&
          recommendation.kind === 'recommendation' &&
          fresh,
      };
    },
  };
}

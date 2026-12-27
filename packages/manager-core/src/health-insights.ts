import { createHash } from 'node:crypto';
import { trainingSessionOutcomeSchema } from '@ai-operations/contracts';
import { calculateTrainingAdherence } from './health-adherence';

/** Repeated confirmed misses warrant review of the plan's practical assumptions. */
export function identifyRepeatedTrainingMisses(
  plan: unknown, outcomes: readonly unknown[], asOf: string, previousFingerprints: readonly string[],
) {
  const adherence = calculateTrainingAdherence(plan, outcomes, asOf);
  if (adherence.missed < 2) return null;
  const activeIds = new Set(adherence.evidenceIds);
  const evidenceIds = outcomes.map((entry) => trainingSessionOutcomeSchema.parse(entry))
    .filter((entry) => activeIds.has(entry.id) && entry.status === 'missed')
    .map((entry) => entry.id).sort();
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(['repeated_training_misses', adherence.planVersionId, evidenceIds]))
    .digest('hex');
  if (previousFingerprints.includes(fingerprint)) return null;
  return Object.freeze({
    kind: 'repeated_training_misses' as const,
    planVersionId: adherence.planVersionId,
    evidenceIds: Object.freeze(evidenceIds), fingerprint,
    suggestedReview: 'Review scheduling and workload assumptions with the user.' as const,
  });
}

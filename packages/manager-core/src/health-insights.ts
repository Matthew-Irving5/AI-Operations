import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { trainingPlanVersionSchema, trainingSessionOutcomeSchema } from '@ai-operations/contracts';
import { z } from 'zod';
import { calculateTrainingAdherence } from './health-adherence';

/** Repeated confirmed misses warrant review of the plan's practical assumptions. */
export function identifyRepeatedTrainingMisses(
  plan: unknown,
  outcomes: readonly unknown[],
  asOf: string,
  previousFingerprints: readonly string[],
) {
  const adherence = calculateTrainingAdherence(plan, outcomes, asOf);
  if (adherence.missed < 2) return null;
  const activeIds = new Set(adherence.evidenceIds);
  const evidenceIds = outcomes
    .map((entry) => trainingSessionOutcomeSchema.parse(entry))
    .filter((entry) => activeIds.has(entry.id) && entry.status === 'missed')
    .map((entry) => entry.id)
    .sort();
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(['repeated_training_misses', adherence.planVersionId, evidenceIds]))
    .digest('hex');
  if (previousFingerprints.includes(fingerprint)) return null;
  return Object.freeze({
    kind: 'repeated_training_misses' as const,
    planVersionId: adherence.planVersionId,
    evidenceIds: Object.freeze(evidenceIds),
    fingerprint,
    suggestedReview: 'Review scheduling and workload assumptions with the user.' as const,
  });
}

const narrativeSchema = z.strictObject({
  claims: z
    .array(
      z.strictObject({
        metric: z.enum(['planned', 'completed', 'missed', 'skipped', 'rescheduled']),
        value: z.number().int().nonnegative(),
        evidenceIds: z.array(z.uuid()).min(1),
      }),
    )
    .min(1),
});

/** Validate structured narrative claims against observed plan and outcome evidence. */
export function validateTrainingNarrative(
  plan: unknown,
  outcomes: readonly unknown[],
  asOf: string,
  candidate: unknown,
) {
  const adherence = calculateTrainingAdherence(plan, outcomes, asOf);
  const parsed = narrativeSchema.parse(candidate);
  const active = new Set(adherence.evidenceIds);
  const revisions = outcomes
    .map((entry) => trainingSessionOutcomeSchema.parse(entry))
    .filter((entry) => active.has(entry.id));
  const metrics = new Set<string>();
  const sentences = parsed.claims.map((claim) => {
    if (metrics.has(claim.metric)) throw new Error('duplicate_training_claim');
    metrics.add(claim.metric);
    const expectedIds =
      claim.metric === 'planned'
        ? [adherence.planVersionId]
        : revisions
            .filter((entry) => entry.status === claim.metric)
            .map((entry) => entry.id)
            .sort();
    const actualIds = [...claim.evidenceIds].sort();
    if (
      claim.value !== adherence[claim.metric] ||
      !expectedIds.length ||
      JSON.stringify(actualIds) !== JSON.stringify(expectedIds)
    ) {
      throw new Error('unsupported_training_claim');
    }
    return `${claim.metric}: ${claim.value}`;
  });
  return Object.freeze({
    planVersionId: adherence.planVersionId,
    summary: sentences.join('; '),
    uncertainty: adherence.unknown > 0 ? 'Some due sessions have unknown outcomes.' : null,
    claims: Object.freeze(parsed.claims),
  });
}

const reportSnapshotSchema = z.strictObject({
  id: z.uuid(),
  plan: z.unknown(),
  outcomes: z.array(z.unknown()),
  asOf: z.string().datetime({ offset: true }),
  narrative: z.unknown(),
});

/** Validate a chronological report history for one user's training plan. */
export function appendTrainingReportHistory(history: readonly unknown[], candidate: unknown) {
  const reports: {
    id: string;
    userId: string;
    planId: string;
    planVersionId: string;
    version: number;
    asOf: string;
    narrative: ReturnType<typeof validateTrainingNarrative>;
  }[] = [];
  const ids = new Set<string>();
  const planVersionIds = new Set<string>();
  let previousPlan: ReturnType<typeof trainingPlanVersionSchema.parse> | undefined;
  for (const input of [...history, candidate]) {
    const snapshot = reportSnapshotSchema.parse(input);
    const plan = trainingPlanVersionSchema.parse(snapshot.plan);
    const prior = reports.at(-1);
    if (
      ids.has(snapshot.id) ||
      (prior &&
        (prior.userId !== plan.userId ||
          prior.planId !== plan.planId ||
          plan.version < prior.version ||
          Date.parse(snapshot.asOf) <= Date.parse(prior.asOf)))
    )
      throw new Error('training_report_history_conflict');
    if (previousPlan) {
      const sameVersion = plan.version === previousPlan.version;
      if (
        sameVersion
          ? !isDeepStrictEqual(plan, previousPlan)
          : plan.version !== previousPlan.version + 1 ||
            plan.supersedesVersionId !== previousPlan.id ||
            planVersionIds.has(plan.id)
      ) {
        throw new Error('training_report_plan_version_conflict');
      }
    }
    const narrative = validateTrainingNarrative(
      plan,
      snapshot.outcomes,
      snapshot.asOf,
      snapshot.narrative,
    );
    reports.push(
      Object.freeze({
        id: snapshot.id,
        userId: plan.userId,
        planId: plan.planId,
        planVersionId: plan.id,
        version: plan.version,
        asOf: snapshot.asOf,
        narrative,
      }),
    );
    ids.add(snapshot.id);
    planVersionIds.add(plan.id);
    previousPlan = plan;
  }
  return Object.freeze(reports);
}

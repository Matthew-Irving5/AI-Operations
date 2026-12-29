import { z } from 'zod';

const id = z.string().uuid();
const date = z.iso.date();
const timestamp = z.string().datetime({ offset: true });
const minutes = z.number().int().min(1).max(1440);

export const trainingLoadSchema = z
  .strictObject({
    value: z.number().finite().nonnegative(),
    unit: z.enum(['rpe', 'km', 'kg', 'training_load']),
  })
  .refine((load) => load.unit !== 'rpe' || load.value <= 10, {
    message: 'rpe_must_be_between_zero_and_ten',
  })
  .readonly();

const manualSource = z.strictObject({ kind: z.literal('manual'), userId: id }).readonly();
const managerSource = z.strictObject({ kind: z.literal('manager'), workflowRunId: id }).readonly();
const sampleSource = z.strictObject({ kind: z.literal('health_sample'), sampleId: id }).readonly();

export const expectedTrainingSessionSchema = z
  .strictObject({
    id,
    scheduledOn: date,
    workoutType: z.enum(['run', 'strength', 'cross_training', 'mobility', 'recovery', 'other']),
    targetDurationMinutes: minutes,
    targetLoad: trainingLoadSchema.nullable(),
  })
  .readonly();

export const trainingPlanVersionSchema = z
  .strictObject({
    contractVersion: z.literal(1),
    id,
    planId: id,
    userId: id,
    version: z.number().int().positive(),
    supersedesVersionId: id.nullable(),
    kind: z.enum(['weekly', 'monthly', 'running_block', 'quarterly']),
    startsOn: date,
    endsOn: date,
    timezone: z.literal('Europe/London'),
    createdAt: timestamp,
    source: z.discriminatedUnion('kind', [manualSource, managerSource]),
    sessions: z.array(expectedTrainingSessionSchema).min(1).readonly(),
  })
  .superRefine((plan, ctx) => {
    const issue = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: 'custom', message, path });
    if (plan.endsOn < plan.startsOn) issue('training_plan_date_range_invalid', ['endsOn']);
    if (
      (plan.version === 1) !== (plan.supersedesVersionId === null) ||
      plan.id === plan.supersedesVersionId
    ) {
      issue('training_plan_version_link_invalid', ['supersedesVersionId']);
    }
    if (plan.source.kind === 'manual' && plan.source.userId !== plan.userId) {
      issue('training_plan_source_owner_mismatch', ['source']);
    }
    const seen = new Set<string>();
    plan.sessions.forEach((session, index) => {
      if (seen.has(session.id)) issue('duplicate_expected_session', ['sessions', index, 'id']);
      seen.add(session.id);
      if (session.scheduledOn < plan.startsOn || session.scheduledOn > plan.endsOn) {
        issue('training_session_outside_plan', ['sessions', index, 'scheduledOn']);
      }
    });
  })
  .readonly();

export const trainingSessionOutcomeSchema = z
  .strictObject({
    contractVersion: z.literal(1),
    id,
    userId: id,
    planVersionId: id,
    expectedSessionId: id,
    revision: z.number().int().positive(),
    supersedesOutcomeId: id.nullable(),
    status: z.enum(['completed', 'skipped', 'rescheduled', 'missed', 'unknown']),
    actual: z
      .strictObject({
        id,
        observedAt: timestamp,
        durationMinutes: minutes,
        load: trainingLoadSchema.nullable(),
      })
      .readonly()
      .nullable(),
    rescheduledTo: date.nullable(),
    source: z.discriminatedUnion('kind', [manualSource, sampleSource]),
    manualOverride: z.boolean(),
    recordedAt: timestamp,
  })
  .superRefine((outcome, ctx) => {
    const issue = (message: string, path: string[]) =>
      ctx.addIssue({ code: 'custom', message, path });
    if ((outcome.status === 'completed') !== (outcome.actual !== null)) {
      issue('training_actual_requires_completed', ['actual']);
    }
    if ((outcome.status === 'rescheduled') !== (outcome.rescheduledTo !== null)) {
      issue('training_reschedule_date_required', ['rescheduledTo']);
    }
    if (
      (outcome.revision === 1) !== (outcome.supersedesOutcomeId === null) ||
      outcome.id === outcome.supersedesOutcomeId
    ) {
      issue('training_outcome_revision_link_invalid', ['supersedesOutcomeId']);
    }
    if (
      outcome.manualOverride !== outcome.revision > 1 ||
      (outcome.manualOverride && outcome.source.kind !== 'manual')
    ) {
      issue('training_correction_requires_manual_override', ['manualOverride']);
    }
    if (outcome.actual && Date.parse(outcome.actual.observedAt) > Date.parse(outcome.recordedAt)) {
      issue('training_actual_after_recording', ['actual', 'observedAt']);
    }
    if (outcome.source.kind === 'health_sample' && outcome.status !== 'completed') {
      issue('health_sample_cannot_establish_absence', ['source']);
    }
    if (outcome.source.kind === 'manual' && outcome.source.userId !== outcome.userId) {
      issue('training_outcome_source_owner_mismatch', ['source']);
    }
  })
  .readonly();

export type TrainingPlanVersion = z.infer<typeof trainingPlanVersionSchema>;
export type TrainingSessionOutcome = z.infer<typeof trainingSessionOutcomeSchema>;

/** Append a version without changing any earlier expected sessions. */
export function appendTrainingPlanVersion(
  history: readonly TrainingPlanVersion[],
  candidate: unknown,
): readonly TrainingPlanVersion[] {
  const versions: TrainingPlanVersion[] = [];
  const versionIds = new Set<string>();
  const sessionIds = new Set<string>();
  for (const input of [...history, candidate]) {
    const next = trainingPlanVersionSchema.parse(input);
    const previous = versions.at(-1);
    if (
      (!previous && (next.version !== 1 || next.supersedesVersionId !== null)) ||
      (previous &&
        (next.planId !== previous.planId ||
          next.userId !== previous.userId ||
          next.version !== previous.version + 1 ||
          next.supersedesVersionId !== previous.id)) ||
      versionIds.has(next.id)
    ) {
      throw new Error('training_plan_history_conflict');
    }
    if (next.sessions.some((session) => sessionIds.has(session.id))) {
      throw new Error('training_expected_session_id_reused');
    }
    versionIds.add(next.id);
    next.sessions.forEach((session) => sessionIds.add(session.id));
    versions.push(next);
  }
  return Object.freeze(versions);
}

/** Append an outcome or a manual correction to one immutable expected session. */
export function appendTrainingSessionOutcome(
  plan: TrainingPlanVersion,
  history: readonly TrainingSessionOutcome[],
  candidate: unknown,
): readonly TrainingSessionOutcome[] {
  const version = trainingPlanVersionSchema.parse(plan);
  const outcomes: TrainingSessionOutcome[] = [];
  const ids = new Set<string>();
  for (const input of [...history, candidate]) {
    const next = trainingSessionOutcomeSchema.parse(input);
    const previous = outcomes.at(-1);
    if (
      next.userId !== version.userId ||
      next.planVersionId !== version.id ||
      !version.sessions.some((session) => session.id === next.expectedSessionId) ||
      ids.has(next.id) ||
      (!previous && next.revision !== 1) ||
      (previous &&
        (previous.expectedSessionId !== next.expectedSessionId ||
          next.revision !== previous.revision + 1 ||
          next.supersedesOutcomeId !== previous.id ||
          Date.parse(next.recordedAt) < Date.parse(previous.recordedAt)))
    ) {
      throw new Error('training_outcome_history_conflict');
    }
    ids.add(next.id);
    outcomes.push(next);
  }
  return Object.freeze(outcomes);
}

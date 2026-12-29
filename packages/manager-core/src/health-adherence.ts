import { z } from 'zod';
import {
  appendTrainingSessionOutcome,
  trainingPlanVersionSchema,
  type TrainingSessionOutcome,
} from '@ai-operations/contracts';

const observationSchema = z.strictObject({
  id: z.uuid(),
  source: z.string().trim().min(1),
  observedAt: z.string().datetime({ offset: true }),
  metric: z.enum(['workout_duration', 'running_distance', 'training_load']),
  value: z.number().finite().nonnegative(),
  unit: z.string(),
  confidence: z.enum(['low', 'medium', 'high', 'unknown']),
});

const units = {
  workout_duration: { minutes: 1, seconds: 1 / 60, hours: 60 },
  running_distance: { km: 1, m: 0.001, mi: 1.609344 },
  training_load: { training_load: 1 },
} as const;

/** Normalize supported observations while retaining their source and capture time. */
export function normalizeTrainingObservation(input: unknown) {
  const parsed = observationSchema.parse(input);
  const conversions: Readonly<Record<string, number>> = units[parsed.metric];
  const factor = Object.hasOwn(conversions, parsed.unit) ? conversions[parsed.unit] : undefined;
  if (factor === undefined || !Number.isFinite(parsed.value * factor)) {
    throw new Error('training_observation_unit_invalid');
  }
  return Object.freeze({
    ...parsed,
    observedAt: new Date(parsed.observedAt).toISOString(),
    value: parsed.value * factor,
    unit:
      parsed.metric === 'workout_duration'
        ? 'minutes'
        : parsed.metric === 'running_distance'
          ? 'km'
          : 'training_load',
  });
}

/** Count due sessions against the latest validated revision of each outcome. */
export function calculateTrainingAdherence(
  planInput: unknown,
  outcomeInputs: readonly unknown[],
  asOf: string,
) {
  const plan = trainingPlanVersionSchema.parse(planInput);
  const instant = z.string().datetime({ offset: true }).parse(asOf);
  const localDate = new Intl.DateTimeFormat('sv-SE', {
    timeZone: plan.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(instant));
  const histories = new Map<string, readonly TrainingSessionOutcome[]>();
  for (const input of outcomeInputs) {
    const sessionId = z.object({ expectedSessionId: z.uuid() }).parse(input).expectedSessionId;
    const history = appendTrainingSessionOutcome(plan, histories.get(sessionId) ?? [], input);
    histories.set(sessionId, history);
  }
  const counts = { planned: 0, completed: 0, skipped: 0, rescheduled: 0, missed: 0, unknown: 0 };
  const evidenceIds: string[] = [];
  for (const session of plan.sessions) {
    if (session.scheduledOn > localDate) continue;
    counts.planned++;
    const latest = histories
      .get(session.id)
      ?.filter((entry) => Date.parse(entry.recordedAt) <= Date.parse(instant))
      .at(-1);
    counts[latest?.status ?? 'unknown']++;
    if (latest) evidenceIds.push(latest.id);
  }
  return Object.freeze({
    planVersionId: plan.id,
    asOf: instant,
    ...counts,
    completionRate: counts.planned ? counts.completed / counts.planned : null,
    evidenceIds: Object.freeze(evidenceIds.sort()),
  });
}

/** Evaluate one source against an explicit age policy without inferring health changes. */
export function evaluateTrainingSourceFreshness(
  source: string,
  inputs: readonly unknown[],
  asOf: string,
  maxAgeMinutes: number,
) {
  const name = z.string().trim().min(1).parse(source);
  const instant = z.string().datetime({ offset: true }).parse(asOf);
  const limit = z.number().finite().positive().parse(maxAgeMinutes) * 60_000;
  const now = Date.parse(instant);
  const observations = inputs
    .map(normalizeTrainingObservation)
    .filter((entry) => entry.source === name && Date.parse(entry.observedAt) <= now)
    .sort(
      (a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt) || a.id.localeCompare(b.id),
    );
  const latest = observations[0];
  if (!latest)
    return Object.freeze({
      source: name,
      state: 'unavailable' as const,
      lastObservedAt: null,
      evidenceId: null,
    });
  const age = now - Date.parse(latest.observedAt);
  return Object.freeze({
    source: name,
    state: age <= limit ? ('fresh' as const) : ('stale' as const),
    lastObservedAt: latest.observedAt,
    evidenceId: latest.id,
  });
}

/** Compare adjacent seven-day windows for one source and one measurement. */
export function calculateWeeklyTrainingTrend(
  source: string,
  metric: 'training_load' | 'running_distance' | 'workout_duration',
  inputs: readonly unknown[],
  asOf: string,
) {
  const name = z.string().trim().min(1).parse(source);
  const end = Date.parse(z.string().datetime({ offset: true }).parse(asOf));
  const week = 7 * 24 * 60 * 60 * 1000;
  const seen = new Set<string>();
  let previous = 0;
  let current = 0;
  const previousIds: string[] = [];
  const currentIds: string[] = [];
  for (const input of inputs) {
    const entry = normalizeTrainingObservation(input);
    if (seen.has(entry.id)) throw new Error('duplicate_training_observation');
    seen.add(entry.id);
    if (entry.source !== name || entry.metric !== metric) continue;
    const time = Date.parse(entry.observedAt);
    if (time > end || time <= end - 2 * week) continue;
    if (time > end - week) {
      current += entry.value;
      currentIds.push(entry.id);
    } else {
      previous += entry.value;
      previousIds.push(entry.id);
    }
  }
  if (!Number.isFinite(current) || !Number.isFinite(previous))
    throw new Error('training_trend_overflow');
  const currentTotal = currentIds.length ? current : null;
  const previousTotal = previousIds.length ? previous : null;
  return Object.freeze({
    source: name,
    metric,
    currentTotal,
    previousTotal,
    change: currentTotal === null || previousTotal === null ? null : currentTotal - previousTotal,
    currentIds: Object.freeze(currentIds.sort()),
    previousIds: Object.freeze(previousIds.sort()),
  });
}

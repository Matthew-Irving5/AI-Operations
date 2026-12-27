import { z } from 'zod';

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
    unit: parsed.metric === 'workout_duration' ? 'minutes'
      : parsed.metric === 'running_distance' ? 'km' : 'training_load',
  });
}

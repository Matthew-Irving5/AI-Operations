import { describe, expect, it } from 'vitest';
import { normalizeTrainingObservation } from './health-adherence';

const sample = {
  id: '00000000-0000-4000-8000-000000000126',
  source: 'manual',
  observedAt: '2026-07-01T10:00:00+01:00',
  metric: 'workout_duration',
  value: 1800,
  unit: 'seconds',
  confidence: 'unknown',
};

describe('training observation normalization', () => {
  it('converts units and timestamps while retaining provenance and uncertainty', () => {
    expect(normalizeTrainingObservation(sample)).toEqual({
      ...sample, observedAt: '2026-07-01T09:00:00.000Z', value: 30, unit: 'minutes',
    });
    expect(normalizeTrainingObservation({
      ...sample, metric: 'running_distance', value: 1, unit: 'mi',
    })).toMatchObject({ value: 1.609344, unit: 'km' });
  });

  it('rejects incompatible units, invalid times and non-finite measurements', () => {
    for (const invalid of [
      { ...sample, unit: 'km' }, { ...sample, unit: 'toString' },
      { ...sample, observedAt: 'yesterday' }, { ...sample, value: Infinity },
      { ...sample, value: -1 },
    ]) expect(() => normalizeTrainingObservation(invalid)).toThrow();
  });
});

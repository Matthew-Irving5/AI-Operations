import { describe, expect, it } from 'vitest';
import {
  calculateTrainingAdherence,
  calculateWeeklyTrainingTrend,
  evaluateTrainingSourceFreshness,
  normalizeTrainingObservation,
} from './health-adherence';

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
      ...sample,
      observedAt: '2026-07-01T09:00:00.000Z',
      value: 30,
      unit: 'minutes',
    });
    expect(
      normalizeTrainingObservation({
        ...sample,
        metric: 'running_distance',
        value: 1,
        unit: 'mi',
      }),
    ).toMatchObject({ value: 1.609344, unit: 'km' });
  });

  it('rejects incompatible units, invalid times and non-finite measurements', () => {
    for (const invalid of [
      { ...sample, unit: 'km' },
      { ...sample, unit: 'toString' },
      { ...sample, observedAt: 'yesterday' },
      { ...sample, value: Infinity },
      { ...sample, value: -1 },
    ])
      expect(() => normalizeTrainingObservation(invalid)).toThrow();
  });
});

it('compares bounded weeks only when both have comparable observations', () => {
  const previous = {
    ...sample,
    id: '00000000-0000-4000-8000-000000000127',
    observedAt: '2026-06-24T09:00:00Z',
  };
  const now = '2026-07-02T09:00:00Z';
  expect(
    calculateWeeklyTrainingTrend('manual', 'workout_duration', [sample, previous], now),
  ).toMatchObject({
    currentTotal: 30,
    previousTotal: 30,
    change: 0,
    currentIds: [sample.id],
    previousIds: [previous.id],
  });
  expect(calculateWeeklyTrainingTrend('manual', 'workout_duration', [sample], now)).toMatchObject({
    previousTotal: null,
    change: null,
  });
  expect(
    calculateWeeklyTrainingTrend(
      'manual',
      'workout_duration',
      [
        sample,
        previous,
        {
          ...sample,
          id: '00000000-0000-4000-8000-000000000128',
          observedAt: '2026-07-03T09:00:00Z',
        },
      ],
      now,
    ),
  ).toMatchObject({ currentTotal: 30, previousTotal: 30, change: 0 });
  expect(() =>
    calculateWeeklyTrainingTrend('manual', 'workout_duration', [sample, sample], now),
  ).toThrow('duplicate_training_observation');
});

it('aggregates a large synthetic history into the two bounded weeks', () => {
  const observations = Array.from({ length: 1200 }, (_, index) => ({
    ...sample,
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    observedAt: index < 600 ? '2026-06-25T09:00:00Z' : '2026-07-01T09:00:00Z',
    value: 60,
  }));
  const trend = calculateWeeklyTrainingTrend(
    'manual',
    'workout_duration',
    [...observations].reverse(),
    '2026-07-02T09:00:00Z',
  );
  expect(trend).toMatchObject({ currentTotal: 600, previousTotal: 600, change: 0 });
  expect(trend.currentIds).toEqual(
    observations
      .slice(600)
      .map((entry) => entry.id)
      .sort(),
  );
  expect(trend.previousIds).toEqual(
    observations
      .slice(0, 600)
      .map((entry) => entry.id)
      .sort(),
  );
});

it('distinguishes stale, fresh and unavailable source observations', () => {
  const now = '2026-07-01T10:00:00Z';
  expect(evaluateTrainingSourceFreshness('manual', [sample], now, 59)).toMatchObject({
    state: 'stale',
    evidenceId: sample.id,
  });
  expect(evaluateTrainingSourceFreshness('manual', [sample], now, 60)).toMatchObject({
    state: 'fresh',
  });
  expect(evaluateTrainingSourceFreshness('device', [sample], now, 60)).toMatchObject({
    state: 'unavailable',
    evidenceId: null,
  });
  expect(
    evaluateTrainingSourceFreshness('manual', [sample], '2026-07-01T08:00:00Z', 60),
  ).toMatchObject({ state: 'unavailable' });
});

describe('training adherence', () => {
  it('uses the latest recorded correction and distinguishes missing and future sessions', () => {
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const plan = {
      contractVersion: 1,
      id: id(1),
      planId: id(2),
      userId: id(3),
      version: 1,
      supersedesVersionId: null,
      kind: 'weekly',
      startsOn: '2026-07-01',
      endsOn: '2026-07-07',
      timezone: 'Europe/London',
      createdAt: '2026-06-30T10:00:00Z',
      source: { kind: 'manual', userId: id(3) },
      sessions: [4, 5, 6].map((n) => ({
        id: id(n),
        scheduledOn: n === 6 ? '2026-07-04' : '2026-07-01',
        workoutType: 'run',
        targetDurationMinutes: 30,
        targetLoad: null,
      })),
    };
    const first = {
      contractVersion: 1,
      id: id(7),
      userId: id(3),
      planVersionId: id(1),
      expectedSessionId: id(4),
      revision: 1,
      supersedesOutcomeId: null,
      status: 'missed',
      actual: null,
      rescheduledTo: null,
      source: { kind: 'manual', userId: id(3) },
      manualOverride: false,
      recordedAt: '2026-07-01T10:00:00Z',
    };
    const correction = {
      ...first,
      id: id(8),
      revision: 2,
      supersedesOutcomeId: id(7),
      status: 'rescheduled',
      rescheduledTo: '2026-07-05',
      manualOverride: true,
      recordedAt: '2026-07-02T10:00:00Z',
    };
    expect(
      calculateTrainingAdherence(plan, [first, correction], '2026-07-02T12:00:00Z'),
    ).toMatchObject({
      planned: 2,
      missed: 0,
      rescheduled: 1,
      unknown: 1,
      completionRate: 0,
      evidenceIds: [id(8)],
    });
    expect(
      calculateTrainingAdherence(plan, [first, correction], '2026-07-01T12:00:00Z'),
    ).toMatchObject({ missed: 1, rescheduled: 0 });
    expect(
      calculateTrainingAdherence(plan, [first, correction], '2026-07-01T09:00:00Z'),
    ).toMatchObject({ planned: 2, unknown: 2, missed: 0, rescheduled: 0, evidenceIds: [] });
    expect(() =>
      calculateTrainingAdherence(plan, [{ ...first, userId: id(9) }], '2026-07-02T12:00:00Z'),
    ).toThrow();
  });
});

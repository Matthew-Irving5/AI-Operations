import { describe, expect, it } from 'vitest';
import {
  appendTrainingPlanVersion,
  appendTrainingSessionOutcome,
  trainingPlanVersionSchema,
  trainingSessionOutcomeSchema,
} from './health-plan.ts';

const ids = Array.from(
  { length: 12 },
  (_, index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
);
const [
  user,
  planId,
  versionId,
  sessionId,
  secondVersionId,
  secondSessionId,
  outcomeId,
  correctionId,
  other,
] = ids;
const session = {
  id: sessionId,
  scheduledOn: '2026-12-21',
  workoutType: 'run' as const,
  targetDurationMinutes: 45,
  targetLoad: { value: 5, unit: 'rpe' as const },
};
const plan = {
  contractVersion: 1 as const,
  id: versionId,
  planId,
  userId: user,
  version: 1,
  supersedesVersionId: null,
  kind: 'weekly' as const,
  startsOn: '2026-12-21',
  endsOn: '2026-12-27',
  timezone: 'Europe/London' as const,
  createdAt: '2026-12-20T10:00:00Z',
  source: { kind: 'manual' as const, userId: user },
  sessions: [session],
};
const outcome = {
  contractVersion: 1 as const,
  id: outcomeId,
  userId: user,
  planVersionId: versionId,
  expectedSessionId: sessionId,
  revision: 1,
  supersedesOutcomeId: null,
  status: 'skipped' as const,
  actual: null,
  rescheduledTo: null,
  source: { kind: 'manual' as const, userId: user },
  manualOverride: false,
  recordedAt: '2026-12-22T10:00:00Z',
};

describe('training plan history', () => {
  it('preserves prior expected sessions when a new version changes the target', () => {
    const first = trainingPlanVersionSchema.parse(plan);
    const versions = appendTrainingPlanVersion([first], {
      ...plan,
      id: secondVersionId,
      version: 2,
      supersedesVersionId: versionId,
      sessions: [{ ...session, id: secondSessionId, targetDurationMinutes: 60 }],
    });
    expect(versions[0]?.sessions[0]?.targetDurationMinutes).toBe(45);
    expect(versions[1]?.sessions[0]?.targetDurationMinutes).toBe(60);
    expect(Object.isFrozen(versions[0]?.sessions[0])).toBe(true);
    expect(() =>
      appendTrainingPlanVersion([first], {
        ...plan,
        id: secondVersionId,
        version: 2,
        supersedesVersionId: versionId,
      }),
    ).toThrow('training_expected_session_id_reused');
  });

  it('validates dates, ownership, units and version links', () => {
    for (const invalid of [
      { ...plan, endsOn: '2026-12-20' },
      { ...plan, source: { kind: 'manual', userId: other } },
      { ...plan, sessions: [{ ...session, scheduledOn: '2026-12-28' }] },
      { ...plan, sessions: [{ ...session, targetLoad: { value: 11, unit: 'rpe' } }] },
      { ...plan, version: 2 },
      { ...plan, sessions: [session, session] },
    ])
      expect(trainingPlanVersionSchema.safeParse(invalid).success).toBe(false);
  });

  it('keeps skipped, rescheduled and missed outcomes distinct and validates completion', () => {
    expect(trainingSessionOutcomeSchema.parse(outcome).status).toBe('skipped');
    expect(trainingSessionOutcomeSchema.parse({ ...outcome, status: 'missed' }).status).toBe(
      'missed',
    );
    expect(
      trainingSessionOutcomeSchema.safeParse({ ...outcome, status: 'rescheduled' }).success,
    ).toBe(false);
    expect(
      trainingSessionOutcomeSchema.parse({
        ...outcome,
        status: 'rescheduled',
        rescheduledTo: '2026-12-24',
      }).rescheduledTo,
    ).toBe('2026-12-24');
    expect(
      trainingSessionOutcomeSchema.safeParse({ ...outcome, status: 'completed' }).success,
    ).toBe(false);
    expect(
      trainingSessionOutcomeSchema.parse({
        ...outcome,
        status: 'completed',
        actual: { id: other, observedAt: '2026-12-21T12:00:00Z', durationMinutes: 42, load: null },
      }).actual?.durationMinutes,
    ).toBe(42);
  });

  it('appends manual corrections while rejecting foreign owners and broken chains', () => {
    const first = trainingSessionOutcomeSchema.parse(outcome);
    const correction = {
      ...outcome,
      id: correctionId,
      revision: 2,
      supersedesOutcomeId: outcomeId,
      status: 'missed',
      manualOverride: true,
      recordedAt: '2026-12-23T10:00:00Z',
    };
    const history = appendTrainingSessionOutcome(
      trainingPlanVersionSchema.parse(plan),
      [first],
      correction,
    );
    expect(history.map((entry) => entry.status)).toEqual(['skipped', 'missed']);
    expect(history[1]?.manualOverride).toBe(true);
    expect(() =>
      appendTrainingSessionOutcome(trainingPlanVersionSchema.parse(plan), [first], {
        ...correction,
        userId: other,
        source: { kind: 'manual', userId: other },
      }),
    ).toThrow('training_outcome_history_conflict');
    expect(() =>
      appendTrainingSessionOutcome(trainingPlanVersionSchema.parse(plan), [first], {
        ...correction,
        supersedesOutcomeId: other,
      }),
    ).toThrow('training_outcome_history_conflict');
    expect(
      trainingSessionOutcomeSchema.safeParse({
        ...correction,
        source: { kind: 'health_sample', sampleId: other },
      }).success,
    ).toBe(false);
  });
});

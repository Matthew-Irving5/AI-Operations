import { describe, expect, it } from 'vitest';
import { identifyRepeatedTrainingMisses } from './health-insights';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const plan = {
  contractVersion: 1, id: id(1), planId: id(2), userId: id(3), version: 1,
  supersedesVersionId: null, kind: 'weekly', startsOn: '2026-07-01', endsOn: '2026-07-07',
  timezone: 'Europe/London', createdAt: '2026-06-30T10:00:00Z',
  source: { kind: 'manual', userId: id(3) },
  sessions: [4, 5].map((n) => ({
    id: id(n), scheduledOn: '2026-07-01', workoutType: 'run',
    targetDurationMinutes: 30, targetLoad: null,
  })),
};
const outcome = (n: number) => ({
  contractVersion: 1, id: id(n + 10), userId: id(3), planVersionId: id(1),
  expectedSessionId: id(n), revision: 1, supersedesOutcomeId: null, status: 'missed',
  actual: null, rescheduledTo: null, source: { kind: 'manual', userId: id(3) },
  manualOverride: false, recordedAt: '2026-07-01T12:00:00Z',
});
const asOf = '2026-07-02T12:00:00Z';

describe('repeated training misses', () => {
  it('raises evidence-bound attention only for repeated confirmed misses', () => {
    expect(identifyRepeatedTrainingMisses(plan, [], asOf, [])).toBeNull();
    expect(identifyRepeatedTrainingMisses(plan, [outcome(4)], asOf, [])).toBeNull();
    expect(identifyRepeatedTrainingMisses(plan, [outcome(4), outcome(5)], asOf, []))
      .toMatchObject({ kind: 'repeated_training_misses', planVersionId: id(1), evidenceIds: [id(14), id(15)] });
  });
  it('suppresses repeat alerts regardless of input order', () => {
    const first = identifyRepeatedTrainingMisses(plan, [outcome(4), outcome(5)], asOf, []);
    expect(first).not.toBeNull();
    expect(identifyRepeatedTrainingMisses(plan, [outcome(5), outcome(4)], asOf, [first!.fingerprint])).toBeNull();
    expect(identifyRepeatedTrainingMisses(plan, [outcome(4), outcome(5)], '2026-07-01T11:00:00Z', [])).toBeNull();
  });
});

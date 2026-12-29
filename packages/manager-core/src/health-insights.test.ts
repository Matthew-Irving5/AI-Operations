import { describe, expect, it } from 'vitest';
import {
  appendTrainingReportHistory,
  identifyRepeatedTrainingMisses,
  validateTrainingNarrative,
} from './health-insights';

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
  sessions: [4, 5].map((n) => ({
    id: id(n),
    scheduledOn: '2026-07-01',
    workoutType: 'run',
    targetDurationMinutes: 30,
    targetLoad: null,
  })),
};
const outcome = (n: number) => ({
  contractVersion: 1,
  id: id(n + 10),
  userId: id(3),
  planVersionId: id(1),
  expectedSessionId: id(n),
  revision: 1,
  supersedesOutcomeId: null,
  status: 'missed',
  actual: null,
  rescheduledTo: null,
  source: { kind: 'manual', userId: id(3) },
  manualOverride: false,
  recordedAt: '2026-07-01T12:00:00Z',
});

it('retains chronological report evidence and rejects conflicting history', () => {
  const first = {
    id: id(20),
    plan,
    outcomes: [outcome(4), outcome(5)],
    asOf,
    narrative: { claims: [{ metric: 'missed', value: 2, evidenceIds: [id(14), id(15)] }] },
  };
  const next = { ...first, id: id(21), asOf: '2026-07-03T12:00:00Z' };
  const history = appendTrainingReportHistory([first], next);
  expect(history.map((report) => report.id)).toEqual([id(20), id(21)]);
  expect(history[0]?.planVersionId).toBe(id(1));
  expect(() => appendTrainingReportHistory([first], { ...next, id: first.id })).toThrow();
  expect(() => appendTrainingReportHistory([first], { ...next, asOf })).toThrow();
  expect(() =>
    appendTrainingReportHistory([first], {
      ...next,
      narrative: { claims: [{ metric: 'missed', value: 3, evidenceIds: [id(14), id(15)] }] },
    }),
  ).toThrow('unsupported_training_claim');
});

it('keeps plan snapshots immutable and requires linked successor versions', () => {
  const first = {
    id: id(20),
    plan,
    outcomes: [outcome(4), outcome(5)],
    asOf,
    narrative: { claims: [{ metric: 'missed', value: 2, evidenceIds: [id(14), id(15)] }] },
  };
  const next = { ...first, id: id(21), asOf: '2026-07-03T12:00:00Z' };
  expect(() =>
    appendTrainingReportHistory([first], {
      ...next,
      plan: {
        ...plan,
        sessions: plan.sessions.map((session) => ({
          ...session,
          targetDurationMinutes: 45,
        })),
      },
    }),
  ).toThrow('training_report_plan_version_conflict');
  const revisedPlan = {
    ...plan,
    id: id(30),
    version: 2,
    supersedesVersionId: plan.id,
    sessions: plan.sessions.map((session, index) => ({ ...session, id: id(40 + index) })),
  };
  const revised = {
    ...next,
    plan: revisedPlan,
    outcomes: [],
    narrative: { claims: [{ metric: 'planned', value: 2, evidenceIds: [revisedPlan.id] }] },
  };
  expect(appendTrainingReportHistory([first], revised)[1]?.planVersionId).toBe(id(30));
  expect(() =>
    appendTrainingReportHistory([first], {
      ...revised,
      plan: { ...revisedPlan, supersedesVersionId: id(99) },
    }),
  ).toThrow('training_report_plan_version_conflict');
  expect(() =>
    appendTrainingReportHistory([first], {
      ...revised,
      plan: { ...revisedPlan, version: 3 },
    }),
  ).toThrow('training_report_plan_version_conflict');
});

it('rejects unsupported measurements and medical claims in narratives', () => {
  const claim = { metric: 'missed', value: 2, evidenceIds: [id(14), id(15)] };
  expect(
    validateTrainingNarrative(plan, [outcome(4), outcome(5)], asOf, { claims: [claim] }),
  ).toMatchObject({ summary: 'missed: 2', planVersionId: id(1) });
  for (const candidate of [
    { claims: [{ ...claim, value: 3 }] },
    { claims: [{ ...claim, evidenceIds: [id(99)] }] },
    { claims: [claim], diagnosis: 'unsupported diagnosis' },
    { claims: [{ ...claim, metric: 'treatment' }] },
    { claims: [{ ...claim, explanation: 'unsupported treatment' }] },
  ])
    expect(() =>
      validateTrainingNarrative(plan, [outcome(4), outcome(5)], asOf, candidate),
    ).toThrow();
});
const asOf = '2026-07-02T12:00:00Z';

describe('repeated training misses', () => {
  it('raises evidence-bound attention only for repeated confirmed misses', () => {
    expect(identifyRepeatedTrainingMisses(plan, [], asOf, [])).toBeNull();
    expect(identifyRepeatedTrainingMisses(plan, [outcome(4)], asOf, [])).toBeNull();
    expect(identifyRepeatedTrainingMisses(plan, [outcome(4), outcome(5)], asOf, [])).toMatchObject({
      kind: 'repeated_training_misses',
      planVersionId: id(1),
      evidenceIds: [id(14), id(15)],
    });
  });
  it('suppresses repeat alerts regardless of input order', () => {
    const first = identifyRepeatedTrainingMisses(plan, [outcome(4), outcome(5)], asOf, []);
    expect(first).not.toBeNull();
    expect(
      identifyRepeatedTrainingMisses(plan, [outcome(5), outcome(4)], asOf, [first!.fingerprint]),
    ).toBeNull();
    expect(
      identifyRepeatedTrainingMisses(plan, [outcome(4), outcome(5)], '2026-07-01T11:00:00Z', []),
    ).toBeNull();
  });
});

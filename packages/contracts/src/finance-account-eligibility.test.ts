import { expect, it } from 'vitest';
import { evaluateAccountConstraints } from './finance-account-eligibility';

const fact = {
  result: 'pass',
  verification: 'user_verified',
  evidenceIds: ['00000000-0000-4000-8000-000000000122'],
};
const now = '2026-07-02T10:00:00Z';
const input = {
  creditReportObservedAt: '2026-07-01T10:00:00Z',
  creditHistoryReconciled: true,
  affectsMainAccount: true,
  requiresCreditCheck: true,
  mainAccountPreserved: fact,
  creditEligibility: fact,
};

it('requires evidence for main-account preservation and credit eligibility', () => {
  expect(evaluateAccountConstraints(input, now).state).toBe('satisfied');
  expect(evaluateAccountConstraints({ ...input, creditEligibility: null }, now).state).toBe(
    'unknown',
  );
  expect(
    evaluateAccountConstraints(
      {
        ...input,
        creditEligibility: { ...fact, verification: 'unverified' },
      },
      now,
    ).state,
  ).toBe('unknown');
  expect(
    evaluateAccountConstraints(
      {
        ...input,
        mainAccountPreserved: { ...fact, result: 'fail' },
        creditEligibility: null,
      },
      now,
    ).state,
  ).toBe('excluded');
});

it('does not require credit evidence for offers without a credit check', () => {
  expect(
    evaluateAccountConstraints(
      { ...input, requiresCreditCheck: false, creditEligibility: null },
      now,
    ).state,
  ).toBe('satisfied');
});

it('requires a recent credit report reconciled with known openings', () => {
  expect(
    evaluateAccountConstraints({ ...input, creditReportObservedAt: '2026-05-01T10:00:00Z' }, now)
      .state,
  ).toBe('unknown');
  expect(evaluateAccountConstraints({ ...input, creditHistoryReconciled: false }, now).state).toBe(
    'unknown',
  );
  expect(
    evaluateAccountConstraints({ ...input, creditReportObservedAt: '2026-07-03T10:00:00Z' }, now)
      .state,
  ).toBe('unknown');
});

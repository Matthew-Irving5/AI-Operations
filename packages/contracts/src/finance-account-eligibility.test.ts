import { expect, it } from 'vitest';
import { evaluateAccountConstraints } from './finance-account-eligibility';

const fact = {
  result: 'pass', verification: 'user_verified',
  evidenceIds: ['00000000-0000-4000-8000-000000000122'],
};
const input = {
  affectsMainAccount: true, requiresCreditCheck: true,
  mainAccountPreserved: fact, creditEligibility: fact,
};

it('requires evidence for main-account preservation and credit eligibility', () => {
  expect(evaluateAccountConstraints(input).state).toBe('satisfied');
  expect(evaluateAccountConstraints({ ...input, creditEligibility: null }).state).toBe('unknown');
  expect(evaluateAccountConstraints({
    ...input, creditEligibility: { ...fact, verification: 'unverified' },
  }).state).toBe('unknown');
  expect(evaluateAccountConstraints({
    ...input, mainAccountPreserved: { ...fact, result: 'fail' }, creditEligibility: null,
  }).state).toBe('excluded');
});

it('does not require credit evidence for offers without a credit check', () => {
  expect(evaluateAccountConstraints({ ...input, requiresCreditCheck: false, creditEligibility: null }).state)
    .toBe('satisfied');
});

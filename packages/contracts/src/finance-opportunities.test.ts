import { expect, it } from 'vitest';
import { evaluateAccountOpeningWindow } from './finance-opportunities';

const event = (n: number, date: string, kind = 'new_current', verification = 'user_verified') => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  date,
  kind,
  verification,
});

it('counts verified new accounts within the rolling calendar window only', () => {
  const history = [
    event(1, '2026-02-28'),
    event(2, '2026-03-01'),
    event(3, '2026-08-31', 'new_credit'),
    event(4, '2026-06-01', 'donor_switch'),
    event(5, '2026-09-01'),
  ];
  expect(evaluateAccountOpeningWindow(history, '2026-08-31', true)).toMatchObject({
    windowStartExclusive: '2026-02-28',
    verifiedCount: 2,
    state: 'limit_reached',
    evidenceIds: [history[1]?.id, history[2]?.id],
  });
});

it('keeps incomplete and unverified history uncertain and rejects duplicate events', () => {
  expect(evaluateAccountOpeningWindow([], '2026-08-31', false).state).toBe('unknown');
  expect(
    evaluateAccountOpeningWindow(
      [event(1, '2026-06-01', 'new_credit', 'unverified')],
      '2026-08-31',
      true,
    ),
  ).toMatchObject({ verifiedCount: 0, state: 'unknown' });
  expect(evaluateAccountOpeningWindow([], '2026-08-31', true).state).toBe('within_limit');
  const duplicate = event(1, '2026-06-01');
  expect(() => evaluateAccountOpeningWindow([duplicate, duplicate], '2026-08-31', true)).toThrow(
    'duplicate_account_opening',
  );
});

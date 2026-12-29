import { expect, it } from 'vitest';
import {
  deriveFinanceClose,
  minorUnitsToString,
} from '../../../supabase/functions/_shared/finance-contract';

const settled = {
  externalId: 'settled',
  transactionDate: '2026-12-01',
  description: 'Synthetic payment',
  amount: '-0.02',
  amountMinor: -2n,
};
const rows = [settled, { ...settled, externalId: 'pending', status: 'pending' as const }];

it('reconciles only settled entries beyond the safe integer range', () => {
  const close = deriveFinanceClose(rows, '90071992547410.01', '90071992547409.99');
  expect(close.closingDifferenceMinor).toBe(0n);
  expect(close.readiness).toBe('ready');
});

it.each([
  ['0.97', '-0.01'],
  ['0.99', '0.01'],
])('blocks a reported balance of %s', (reported, difference) => {
  const close = deriveFinanceClose(rows, '1.00', reported);
  expect(close.readiness).toBe('blocked');
  expect(close.blockers).toEqual(['closing_balance_mismatch']);
  expect(minorUnitsToString(close.closingDifferenceMinor!)).toBe(difference);
});

it('does not present absent statement evidence as a zero difference', () => {
  expect(deriveFinanceClose(rows, '1', undefined).closingDifferenceMinor).toBeNull();
  expect(deriveFinanceClose([], '1', '1').closingDifferenceMinor).toBeNull();
});

it.each([
  {
    side: 'opening',
    opening: '1.005',
    closing: '0.98',
    calculated: null,
    blockers: ['opening_balance_invalid', 'opening_balance_missing'],
  },
  {
    side: 'closing',
    opening: '1.00',
    closing: '0.985',
    calculated: 98n,
    blockers: ['closing_balance_invalid', 'closing_balance_missing'],
  },
])(
  'blocks an invalid $side balance without inventing a difference',
  ({ opening, closing, calculated, blockers }) => {
    const close = deriveFinanceClose(rows, opening, closing);
    expect(close).toMatchObject({
      readiness: 'blocked',
      reconciled: false,
      amountTotalMinor: -2n,
      calculatedClosingMinor: calculated,
      closingDifferenceMinor: null,
      blockers,
    });
  },
);

it('reconciles a large synthetic settled history exactly', () => {
  const history = Array.from({ length: 1200 }, (_, index) => ({
    externalId: `synthetic-${index}`,
    transactionDate: '2026-12-01',
    description: 'Synthetic ledger entry',
    amount: index % 2 === 0 ? '1.01' : '-1.00',
    amountMinor: index % 2 === 0 ? 101n : -100n,
    status: 'settled' as const,
  }));
  const entries = [...history, { ...settled, externalId: 'pending', status: 'pending' as const }];
  const close = deriveFinanceClose(entries, '90071992547410.01', '90071992547416.01');
  expect(close).toMatchObject({
    readiness: 'ready',
    amountTotalMinor: 600n,
    calculatedClosingMinor: 9007199254741601n,
    closingDifferenceMinor: 0n,
  });
  const mismatch = deriveFinanceClose(entries, '90071992547410.01', '90071992547416.00');
  expect(mismatch).toMatchObject({
    readiness: 'blocked',
    closingDifferenceMinor: -1n,
    blockers: ['closing_balance_mismatch'],
  });
});

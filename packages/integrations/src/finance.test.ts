import { expect, it } from 'vitest';
import { financeTransactionHash, parseFinanceCsv, settledStatementTotals } from './finance';

it('parses strict CSV finance fixtures using integer minor units', () => {
  const transactions = parseFinanceCsv(
    'id,date,description,amount\na,2026-08-01,Salary,1000.50\nb,2026-08-02,Rent,-750',
    'GBP',
  );
  expect(transactions.map((item) => item.amountMinor)).toEqual([100050, -75000]);
  expect(financeTransactionHash(transactions[0]!)).toMatch(/^[a-f0-9]{64}$/);
});

it('rejects malformed headers, decimals, and currencies', () => {
  expect(() => parseFinanceCsv('date,amount\n2026-08-01,1', 'GBP')).toThrow(
    'finance_csv_header_invalid',
  );
  expect(() => parseFinanceCsv('id,date,description,amount\na,2026-08-01,X,1.234', 'GBP')).toThrow(
    'finance_amount_invalid',
  );
  expect(() => parseFinanceCsv('id,date,description,amount\na,2026-08-01,X,1', 'gbp')).toThrow(
    'finance_currency_invalid',
  );
});

it('preserves pending debit and credit evidence without changing settled totals', () => {
  const rows = parseFinanceCsv(
    'id,date,description,amount\na,2026-08-01,Salary,1000.50\nb,2026-08-02,Rent,-750\nc,2026-08-03,Card,-12.34\nd,2026-08-04,Refund,6.78',
    'GBP',
  ).map((row, index) => ({
    ...row,
    status: index < 2 ? ('settled' as const) : ('pending' as const),
  }));
  const evidence = structuredClone(rows);
  const settled = settledStatementTotals(rows.slice(0, 2), 'GBP');
  expect(settled).toEqual({
    currency: 'GBP',
    inflowMinor: 100050,
    outflowMinor: -75000,
    netMinor: 25050,
  });
  expect(settledStatementTotals(rows, 'GBP')).toEqual(settled);
  expect(rows).toEqual(evidence);
});

it('rejects mixed currencies and inexact statement totals', () => {
  const row = {
    externalId: 'a',
    date: '2026-08-01',
    description: 'Credit',
    currency: 'GBP',
    amountMinor: 1,
    status: 'settled' as const,
  };
  expect(() => settledStatementTotals([row], 'USD')).toThrow('finance_currency_mismatch');
  expect(() =>
    settledStatementTotals([row, { ...row, amountMinor: Number.MAX_SAFE_INTEGER }], 'GBP'),
  ).toThrow('finance_amount_out_of_range');
});

it('rejects nonexistent calendar dates without rejecting leap days', () => {
  const csv = (date: string) => `id,date,description,amount\n1,${date},Synthetic,1`;
  expect(parseFinanceCsv(csv('2024-02-29'), 'GBP')[0]?.date).toBe('2024-02-29');
  for (const date of ['2025-02-29', '2026-04-31', '2026-13-01', '0000-01-01']) {
    expect(() => parseFinanceCsv(csv(date), 'GBP')).toThrow('finance_csv_row_invalid');
  }
});

it('parses settlement evidence and excludes pending CSV rows from settled totals', () => {
  const rows = parseFinanceCsv(
    'id,date,description,amount,balance_after,status\na,2026-08-01,Salary,1000.50,1000.50,settled\nb,2026-08-02,Rent,-750,,settled\nc,2026-08-03,Card,-12.34,,pending\nd,2026-08-04,Refund,6.78,,pending',
    'GBP',
  );
  expect(rows.map((row) => row.status)).toEqual(['settled', 'settled', 'pending', 'pending']);
  expect(rows[0]?.balanceAfter).toBe('1000.50');
  expect(settledStatementTotals(rows, 'GBP')).toEqual({
    currency: 'GBP',
    inflowMinor: 100050,
    outflowMinor: -75000,
    netMinor: 25050,
  });
});

it('keeps legacy settled identities and distinguishes pending observations', () => {
  const legacy = parseFinanceCsv('id,date,description,amount\na,2026-08-01,Card,-12.34', 'GBP')[0]!;
  const withStatus = (status: string) =>
    parseFinanceCsv(
      `id,date,description,amount,status\na,2026-08-01,Card,-12.34,${status}`,
      'GBP',
    )[0]!;
  expect(financeTransactionHash(withStatus('settled'))).toBe(financeTransactionHash(legacy));
  expect(financeTransactionHash(withStatus('pending'))).not.toBe(financeTransactionHash(legacy));
  expect(() => withStatus('unknown')).toThrow('finance_csv_row_invalid');
  expect(() => withStatus('')).toThrow('finance_csv_row_invalid');
});

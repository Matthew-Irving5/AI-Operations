import { createHash } from 'node:crypto';

export type ParsedFinanceTransaction = Readonly<{
  externalId: string;
  date: string;
  description: string;
  amountMinor: number;
  currency: string;
  status?: 'pending' | 'settled';
  balanceAfter?: string;
}>;

function moneyMinor(value: string): number {
  if (!/^-?\d+(\.\d{1,2})?$/.test(value.trim())) throw new Error('finance_amount_invalid');
  const negative = value.trim().startsWith('-');
  const [whole, decimal = ''] = value.trim().replace('-', '').split('.');
  const minor = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
  if (!Number.isSafeInteger(minor)) throw new Error('finance_amount_out_of_range');
  return negative ? -minor : minor;
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function parseFinanceCsv(
  csv: string,
  currency: string,
): readonly ParsedFinanceTransaction[] {
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('finance_currency_invalid');
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  const headerText = header?.trim().toLowerCase();
  const hasStatus =
    headerText === 'id,date,description,amount,status' ||
    headerText === 'id,date,description,amount,balance_after,status';
  const hasBalance =
    headerText === 'id,date,description,amount,balance_after' ||
    headerText === 'id,date,description,amount,balance_after,status';
  if (headerText !== 'id,date,description,amount' && !hasStatus && !hasBalance)
    throw new Error('finance_csv_header_invalid');
  return rows.filter(Boolean).map((line) => {
    const fields = line.split(',').map((value) => value.trim());
    const [externalId, date, description, amount] = fields;
    const balanceAfter = hasBalance ? fields[4] : undefined;
    const status = hasStatus ? fields[hasBalance ? 5 : 4] : undefined;
    if (
      !externalId ||
      !date ||
      !description ||
      amount === undefined ||
      (hasStatus && status !== 'pending' && status !== 'settled') ||
      fields.length !== 4 + Number(hasBalance) + Number(hasStatus) ||
      !isCalendarDate(date)
    ) {
      throw new Error('finance_csv_row_invalid');
    }
    if (balanceAfter) moneyMinor(balanceAfter);
    return {
      externalId,
      date,
      description,
      amountMinor: moneyMinor(amount),
      currency,
      ...(hasStatus ? { status: status as 'pending' | 'settled' } : {}),
      ...(balanceAfter ? { balanceAfter } : {}),
    };
  });
}

export function financeTransactionHash(transaction: ParsedFinanceTransaction): string {
  return createHash('sha256')
    .update(
      [
        transaction.externalId,
        transaction.date,
        transaction.description,
        transaction.amountMinor,
        transaction.currency,
        ...(transaction.status === 'pending' ? ['pending'] : []),
      ].join('\u0000'),
    )
    .digest('hex');
}

export function settledStatementTotals(
  rows: readonly ParsedFinanceTransaction[],
  currency: string,
) {
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('finance_currency_invalid');
  let inflowMinor = 0;
  let outflowMinor = 0;
  for (const row of rows) {
    if (row.currency !== currency) throw new Error('finance_currency_mismatch');
    if (row.status === 'pending') continue;
    if (!Number.isSafeInteger(row.amountMinor)) throw new Error('finance_amount_out_of_range');
    if (row.amountMinor > 0) inflowMinor += row.amountMinor;
    else outflowMinor += row.amountMinor;
    if (!Number.isSafeInteger(inflowMinor) || !Number.isSafeInteger(outflowMinor))
      throw new Error('finance_amount_out_of_range');
  }
  return { currency, inflowMinor, outflowMinor, netMinor: inflowMinor + outflowMinor };
}

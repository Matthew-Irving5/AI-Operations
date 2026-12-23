import { z } from 'zod';

const decimalCost = z.string().regex(/^(?:0|[1-9]\d{0,5})(?:\.\d{1,6})?$/);
const manager = z.object({
  code: z.enum([
    'finance',
    'career',
    'personal',
    'health',
    'systems',
    'digital_estate',
    'travel',
    'procurement',
  ]),
});
const rowSchema = z.object({
  id: z.string().uuid(),
  actual_cost_text: decimalCost.nullable(),
  estimated_cost_text: decimalCost,
  ai_model_catalog: z.object({ model_id: z.string().min(1) }).nullable(),
  workflow_runs: z
    .object({
      workflow_definitions: z.object({ managers: manager.nullable() }).nullable(),
    })
    .nullable(),
});

export type SpendBreakdownGroup = Readonly<{
  label: string;
  actual: string | null;
  estimated: string;
  unreconciled: number;
  calls: number;
}>;
export type SpendBreakdown = Readonly<{
  models: SpendBreakdownGroup[];
  managers: SpendBreakdownGroup[];
}>;

function microUnits(decimal: string): bigint {
  const [whole = '0', fraction = ''] = decimal.split('.');
  return BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0'));
}

function formatMicros(value: bigint): string {
  const whole = value / 1_000_000n;
  const fraction = (value % 1_000_000n)
    .toString()
    .padStart(6, '0')
    .replace(/0+$/, '')
    .padEnd(2, '0');
  return '$' + whole.toString() + '.' + fraction;
}

function groupCosts(
  rows: z.infer<typeof rowSchema>[],
  labelFor: (row: z.infer<typeof rowSchema>) => string,
): SpendBreakdownGroup[] {
  const groups = new Map<
    string,
    { actual: bigint; estimated: bigint; unreconciled: number; calls: number }
  >();
  for (const row of rows) {
    const label = labelFor(row);
    const group = groups.get(label) ?? { actual: 0n, estimated: 0n, unreconciled: 0, calls: 0 };
    if (row.actual_cost_text === null) group.unreconciled++;
    else group.actual += microUnits(row.actual_cost_text);
    group.estimated += microUnits(row.estimated_cost_text);
    group.calls++;
    groups.set(label, group);
  }
  return Array.from(groups, ([label, group]) => ({
    label,
    actual: group.unreconciled === group.calls ? null : formatMicros(group.actual),
    estimated: formatMicros(group.estimated),
    unreconciled: group.unreconciled,
    calls: group.calls,
  })).sort((a, b) => a.label.localeCompare(b.label));
}

export function buildSpendBreakdown(
  input: unknown,
  expectedIds: readonly string[],
): SpendBreakdown | null {
  const parsed = z.array(rowSchema).max(50).safeParse(input);
  if (!parsed.success) return null;
  const ids = new Set(parsed.data.map((row) => row.id));
  if (
    ids.size !== expectedIds.length ||
    parsed.data.length !== expectedIds.length ||
    expectedIds.some((id) => !ids.has(id))
  )
    return null;
  return {
    models: groupCosts(parsed.data, (row) => row.ai_model_catalog?.model_id ?? 'Model unavailable'),
    managers: groupCosts(
      parsed.data,
      (row) => row.workflow_runs?.workflow_definitions?.managers?.code ?? 'Run manager unavailable',
    ),
  };
}

import { describe, expect, it } from 'vitest';
import { buildSpendBreakdown } from './spend-breakdown';

const ids = [
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000003',
];
const rows = [
  {
    id: ids[0],
    actual_cost_text: '0.100001',
    estimated_cost_text: '0.200001',
    model_id: '00000000-0000-4000-8000-000000000010',
    workflow_runs: { workflow_definitions: { managers: { code: 'finance' } } },
  },
  {
    id: ids[1],
    actual_cost_text: '0.200002',
    estimated_cost_text: '0.300002',
    model_id: '00000000-0000-4000-8000-000000000010',
    workflow_runs: { workflow_definitions: { managers: { code: 'health' } } },
  },
  {
    id: ids[2],
    actual_cost_text: null,
    estimated_cost_text: '0.000001',
    model_id: null,
    workflow_runs: null,
  },
];

describe('recent spend breakdown', () => {
  it('sums decimal costs exactly and retains missing attribution and reconciliation', () => {
    const result = buildSpendBreakdown(rows, ids);
    expect(result?.models).toContainEqual({
      label: 'Model reference 00000000-0000-4000-8000-000000000010',
      actual: '$0.300003',
      estimated: '$0.500003',
      unreconciled: 0,
      calls: 2,
    });
    expect(result?.models).toContainEqual({
      label: 'Model unavailable',
      actual: null,
      estimated: '$0.000001',
      unreconciled: 1,
      calls: 1,
    });
    expect(result?.managers).toContainEqual({
      label: 'finance',
      actual: '$0.100001',
      estimated: '$0.200001',
      unreconciled: 0,
      calls: 1,
    });
    expect(result?.managers).toContainEqual({
      label: 'Run manager unavailable',
      actual: null,
      estimated: '$0.000001',
      unreconciled: 1,
      calls: 1,
    });
  });

  it('rejects incomplete, duplicate or malformed results', () => {
    expect(buildSpendBreakdown(rows.slice(1), ids)).toBeNull();
    expect(buildSpendBreakdown([rows[0], rows[0], rows[2]], ids)).toBeNull();
    expect(
      buildSpendBreakdown([{ ...rows[0], actual_cost_text: '0.0000001' }], [ids[0]!]),
    ).toBeNull();
  });

  it('distinguishes a known zero and partial actuals from entirely unreconciled costs', () => {
    const result = buildSpendBreakdown(
      [
        { ...rows[0], actual_cost_text: '0' },
        { ...rows[1], actual_cost_text: null, workflow_runs: rows[0]?.workflow_runs },
      ],
      ids.slice(0, 2),
    );
    expect(result?.models[0]).toMatchObject({ actual: '$0.00', unreconciled: 1, calls: 2 });
  });
});

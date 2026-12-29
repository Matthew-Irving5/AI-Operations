import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { spendData } from '../../../lib/platform-data';
import SpendForecastingPage from './page';

vi.mock('../../../lib/platform-data', () => ({ spendData: vi.fn() }));
vi.mock('./cost-chart', () => ({ CostChart: () => null }));

afterEach(() => vi.unstubAllGlobals());

it('shows unreconciled actual costs distinctly from a genuine zero', async () => {
  vi.stubGlobal('React', React);
  vi.mocked(spendData).mockResolvedValue({
    breakdown: { data: null, error: null },
    forecast: { data: null, error: null },
    recurringCap: { data: null, error: null },
    calls: {
      data: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          model_id: 'fixture-model',
          actual_cost: null,
          estimated_cost: 0.25,
          status: 'reserved',
          created_at: '2026-12-01T12:00:00Z',
        },
        {
          id: '00000000-0000-4000-8000-000000000002',
          model_id: 'fixture-model',
          actual_cost: 0,
          estimated_cost: 0,
          status: 'succeeded',
          created_at: '2026-12-01T11:00:00Z',
        },
        {
          id: '00000000-0000-4000-8000-000000000003',
          model_id: 'fixture-model',
          actual_cost: 0.000001,
          estimated_cost: 0.000002,
          status: 'succeeded',
          created_at: '2026-12-01T10:00:00Z',
        },
      ],
      error: null,
    },
  });
  const html = renderToStaticMarkup(await SpendForecastingPage());
  expect(html).toContain('Actual: Not reconciled');
  expect(html).toContain('Actual: $0.00');
  expect(html).toContain('Estimated: $0.25');
  expect(html).toContain('Actual: $0.000001');
  expect(html).toContain('Estimated: $0.000002');
  expect(html).toContain('class="spend-cost-values"');
});

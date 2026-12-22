import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spendData } from '../../../lib/platform-data';
import SpendForecastingPage from './page';

vi.mock('../../../lib/platform-data', () => ({ spendData: vi.fn() }));
vi.mock('./cost-chart', () => ({ CostChart: () => null }));

describe('Spend forecast availability', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('React', React);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows an empty state without inventing zero values', async () => {
    vi.mocked(spendData).mockResolvedValue({
      forecast: { data: null, error: null },
      calls: { data: [], error: null },
    });
    const html = renderToStaticMarkup(await SpendForecastingPage());
    expect(html).toContain('No spend forecast is available yet.');
    expect(html).not.toContain('$0.00');
  });

  it('shows the error without invented metrics', async () => {
    vi.mocked(spendData).mockResolvedValue({
      forecast: { data: null, error: 'Spend forecast could not be loaded.' },
      calls: { data: [], error: null },
    });
    const html = renderToStaticMarkup(await SpendForecastingPage());
    expect(html).toContain('role="alert"');
    expect(html).toContain('Spend forecast could not be loaded.');
    expect(html).not.toContain('$0.00');
  });

  it('renders a genuine zero forecast', async () => {
    vi.mocked(spendData).mockResolvedValue({
      forecast: {
        data: {
          actual_spend: 0,
          expected_completed: 0,
          original_month_end: 0,
          adjusted_month_end: 0,
          confidence: 'low',
        },
        error: null,
      },
      calls: { data: [], error: null },
    });
    const html = renderToStaticMarkup(await SpendForecastingPage());
    expect(html).toContain('Actual to date');
    expect(html).toContain('$0.00');
    expect(html).not.toContain('No spend forecast');
  });
});

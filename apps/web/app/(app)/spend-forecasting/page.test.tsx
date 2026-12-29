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
      breakdown: { data: null, error: null },
      forecast: { data: null, error: null },
      recurringCap: { data: null, error: null },
      calls: { data: [], error: null },
    });
    const html = renderToStaticMarkup(await SpendForecastingPage());
    expect(html).toContain('No spend forecast is available yet.');
    expect(html).not.toContain('$0.00');
  });

  it('shows the error without invented metrics', async () => {
    vi.mocked(spendData).mockResolvedValue({
      breakdown: { data: null, error: null },
      forecast: { data: null, error: 'Spend forecast could not be loaded.' },
      recurringCap: { data: null, error: null },
      calls: { data: [], error: null },
    });
    const html = renderToStaticMarkup(await SpendForecastingPage());
    expect(html).toContain('role="alert"');
    expect(html).toContain('Spend forecast could not be loaded.');
    expect(html).not.toContain('$0.00');
  });

  it('renders a genuine zero forecast', async () => {
    vi.mocked(spendData).mockResolvedValue({
      breakdown: { data: null, error: null },
      forecast: {
        data: {
          month: '2026-12-01',
          actual_spend: 0,
          expected_completed: 0,
          original_month_end: 0,
          adjusted_month_end: 0,
          confidence: 'low',
        },
        error: null,
      },
      recurringCap: { data: null, error: null },
      calls: { data: [], error: null },
    });
    const html = renderToStaticMarkup(await SpendForecastingPage());
    expect(html).toContain('Actual to date');
    expect(html).toContain('$0.00');
    expect(html).not.toContain('No spend forecast');
  });

  it('shows the exact cap and currency with their own month', async () => {
    const forecast = {
      data: {
        month: '2026-12-01',
        actual_spend: 1,
        expected_completed: 2,
        original_month_end: 3,
        adjusted_month_end: 4,
        confidence: 'low',
      },
      error: null,
    };
    const cap = { budget_month: '2026-12-01', hard_cap: '1234567890.10', currency: 'GBP' };
    vi.mocked(spendData).mockResolvedValue({
      breakdown: { data: null, error: null },
      forecast,
      recurringCap: { data: cap, error: null },
      calls: { data: [], error: null },
    });
    let html = renderToStaticMarkup(await SpendForecastingPage());
    expect(html).toContain('GBP');
    expect(html).toContain('1234567890.10');
    expect(html).toContain('Recurring hard cap');
    vi.mocked(spendData).mockResolvedValue({
      breakdown: { data: null, error: null },
      forecast,
      recurringCap: { data: { ...cap, budget_month: '2026-11-01' }, error: null },
      calls: { data: [], error: null },
    });
    html = renderToStaticMarkup(await SpendForecastingPage());
    expect(html).toContain('Forecast month · 2026-12');
    expect(html).toContain('Recurring hard cap · 2026-11');
    expect(html).toContain('1234567890.10');
    vi.mocked(spendData).mockResolvedValue({
      breakdown: { data: null, error: null },
      forecast,
      recurringCap: { data: null, error: 'Recurring hard cap could not be loaded.' },
      calls: { data: [], error: null },
    });
    html = renderToStaticMarkup(await SpendForecastingPage());
    expect(html).toContain('Recurring hard cap could not be loaded.');
    expect(html).not.toContain('GBP');
  });
});

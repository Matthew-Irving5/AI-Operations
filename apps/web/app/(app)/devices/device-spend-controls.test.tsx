import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ForecastMetrics } from '../spend-forecasting/forecast-metrics';

const cap = { budget_month: '2026-12-01', hard_cap: '1234567890.10', currency: 'GBP' };
const forecast = {
  month: '2026-11-01',
  actual_spend: 1,
  expected_completed: 2,
  original_month_end: 3,
  adjusted_month_end: 4,
  confidence: 'low',
};

describe('spend forecast and cap availability', () => {
  it('shows the exact cap and its own month without a forecast', () => {
    const html = renderToStaticMarkup(
      <ForecastMetrics
        forecast={{ data: null, error: null }}
        recurringCap={{ data: cap, error: null }}
      />,
    );
    expect(html).toContain('No spend forecast is available yet.');
    expect(html).toContain('Recurring hard cap · 2026-12');
    expect(html).toContain('GBP 1234567890.10');
  });

  it('labels a cap independently when forecast and cap months differ', () => {
    const html = renderToStaticMarkup(
      <ForecastMetrics
        forecast={{ data: forecast, error: null }}
        recurringCap={{ data: cap, error: null }}
      />,
    );
    expect(html).toContain('Adjusted forecast');
    expect(html).toContain('Recurring hard cap · 2026-12');
    expect(html).toContain('GBP 1234567890.10');
  });

  it('shows cap read failure even when forecast is unavailable', () => {
    const html = renderToStaticMarkup(
      <ForecastMetrics
        forecast={{ data: null, error: 'Forecast unavailable' }}
        recurringCap={{ data: null, error: 'Cap unavailable' }}
      />,
    );
    expect(html).toContain('Cap unavailable');
    expect(html).not.toContain('GBP');
  });
});

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requireAal2 } from '../../../lib/auth';
import { spendData } from '../../../lib/platform-data';
import SpendForecastingPage from './page';
import { forecastExample } from './forecast-qa';

vi.mock('../../../lib/auth', () => ({ requireAal2: vi.fn() }));
vi.mock('../../../lib/platform-data', () => ({ spendData: vi.fn() }));

describe('staging forecast example', () => {
  beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubEnv('APP_ENV', 'staging');
    vi.resetAllMocks();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('requires authentication before rendering synthetic values without reading live data', async () => {
    const html = renderToStaticMarkup(
      await SpendForecastingPage({ searchParams: Promise.resolve({ qa: 'forecast' }) }),
    );
    expect(requireAal2).toHaveBeenCalledOnce();
    expect(spendData).not.toHaveBeenCalled();
    expect(html).toContain('Synthetic staging example');
    expect(html).toContain('2026-12');
    expect(html).toContain('USD');
    expect(html).toContain('12.345678');
  });

  it.each([
    ['missing', 'No recurring hard cap is available yet.'],
    ['denied', 'Recurring hard cap could not be loaded.'],
    ['adjacent', 'Recurring hard cap · 2027-01'],
  ])('renders %s with truthful cap state and month', async (cap, message) => {
    const html = renderToStaticMarkup(
      await SpendForecastingPage({ searchParams: Promise.resolve({ qa: 'forecast', cap }) }),
    );
    expect(html).toContain(message);
    expect(html).not.toContain('12.345678');
    if (cap === 'adjacent') {
      expect(html).toContain('Forecast month · 2026-12');
      expect(html).toContain('USD 99.876543');
      expect(html).not.toContain('Recurring hard cap · 2026-12');
    } else {
      expect(html).not.toContain('99.876543');
    }
    expect(spendData).not.toHaveBeenCalled();
  });

  it('does not render the example when authentication fails', async () => {
    vi.mocked(requireAal2).mockRejectedValueOnce(new Error('Authentication required'));
    await expect(
      SpendForecastingPage({ searchParams: Promise.resolve({ qa: 'forecast' }) }),
    ).rejects.toThrow('Authentication required');
    expect(spendData).not.toHaveBeenCalled();
  });

  it('disables the example outside staging and rejects ambiguous or unknown queries', () => {
    expect(forecastExample('production', { qa: 'forecast' })).toBeNull();
    expect(forecastExample(undefined, { qa: 'forecast' })).toBeNull();
    expect(forecastExample('staging', { qa: ['forecast'] })).toBeNull();
    expect(forecastExample('staging', { qa: 'forecast', cap: ['matching'] })).toBeNull();
    expect(forecastExample('staging', { qa: 'forecast', cap: 'other' })).toBeNull();
  });
});

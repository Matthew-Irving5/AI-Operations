import type { ForecastMetrics } from './forecast-metrics';

type Metrics = Parameters<typeof ForecastMetrics>[0];
type Query = Readonly<Record<string, string | string[] | undefined>>;

/** Synthetic, read-only examples. Never enabled outside the staging deployment. */
export function forecastExample(environment: string | undefined, query: Query): Metrics | null {
  if (environment !== 'staging' || query.qa !== 'forecast') return null;
  const scenario = query.cap ?? 'matching';
  if (
    !['matching', 'missing', 'denied', 'adjacent'].includes(String(scenario)) ||
    Array.isArray(scenario)
  ) {
    return null;
  }
  const forecast = {
    data: {
      month: '2026-12-01',
      actual_spend: 2.13,
      expected_completed: 3.25,
      original_month_end: 4.5,
      adjusted_month_end: 4.75,
      confidence: 'low',
    },
    error: null,
  };
  const recurringCap =
    scenario === 'denied'
      ? { data: null, error: 'Recurring hard cap could not be loaded.' }
      : scenario === 'missing'
        ? { data: null, error: null }
        : {
            data: {
              budget_month: scenario === 'adjacent' ? '2027-01-01' : '2026-12-01',
              hard_cap: scenario === 'adjacent' ? '99.876543' : '12.345678',
              currency: 'USD',
            },
            error: null,
          };
  return { forecast, recurringCap };
}

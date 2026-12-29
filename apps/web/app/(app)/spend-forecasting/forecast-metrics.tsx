import React from 'react';
import type { spendData } from '../../../lib/platform-data';

type Forecast = Awaited<ReturnType<typeof spendData>>['forecast'];
type RecurringCap = Awaited<ReturnType<typeof spendData>>['recurringCap'];
const money = (value: number) => `$${value.toFixed(2)}`;

export function ForecastMetrics({
  forecast,
  recurringCap,
}: Readonly<{ forecast: Forecast; recurringCap: RecurringCap }>) {
  const metrics = forecast.data
    ? [
        ['Actual to date', money(forecast.data.actual_spend)],
        ['Expected to date', money(forecast.data.expected_completed)],
        ['Original month-end', money(forecast.data.original_month_end)],
        ['Adjusted forecast', money(forecast.data.adjusted_month_end)],
        ['Forecast confidence', forecast.data.confidence],
      ]
    : [];
  return (
    <section className="stack" aria-label="Forecast and recurring cap">
      {forecast.data ? (
        <p className="label">Forecast month · {forecast.data.month.slice(0, 7)}</p>
      ) : null}
      <div className="grid spend-metrics">
        {!forecast.data && !forecast.error ? (
          <p className="card">No spend forecast is available yet.</p>
        ) : null}
        {metrics.map(([label, value]) => (
          <article className="card stack" key={label}>
            <div className="label">{label}</div>
            <div className="value">{value}</div>
          </article>
        ))}
        {recurringCap.data ? (
          <article className="card stack">
            <div className="label">
              Recurring hard cap · {recurringCap.data.budget_month.slice(0, 7)}
            </div>
            <div className="value">
              {recurringCap.data.currency} {recurringCap.data.hard_cap}
            </div>
          </article>
        ) : (
          <article className="card stack">
            <div className="label">Recurring hard cap</div>
            <p>{recurringCap.error ?? 'No recurring hard cap is available yet.'}</p>
          </article>
        )}
      </div>
    </section>
  );
}

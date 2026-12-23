import type { spendData } from '../../../lib/platform-data';

type Forecast = Awaited<ReturnType<typeof spendData>>['forecast'];
const money = (value: number) => `$${value.toFixed(2)}`;

export function ForecastMetrics({ forecast }: { forecast: Forecast }) {
  if (!forecast.data) {
    return forecast.error ? null : <p className="card">No spend forecast is available yet.</p>;
  }
  const metrics = [
    ['Actual to date', money(forecast.data.actual_spend)],
    ['Expected to date', money(forecast.data.expected_completed)],
    ['Original month-end', money(forecast.data.original_month_end)],
    ['Adjusted forecast', money(forecast.data.adjusted_month_end)],
    ['Forecast confidence', forecast.data.confidence],
  ];
  return (
    <section className="grid">
      {metrics.map(([label, value]) => (
        <article className="card" key={label}>
          <div className="label">{label}</div>
          <div className="value">{value}</div>
        </article>
      ))}
    </section>
  );
}

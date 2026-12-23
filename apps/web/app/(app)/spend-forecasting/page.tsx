import { spendData } from '../../../lib/platform-data';
import { formatActualCost } from '../../../lib/spend-actual-cost';
import { CostChart } from './cost-chart';
import { ForecastMetrics } from './forecast-metrics';
import { SpendCostBreakdown } from './spend-cost-breakdown';

const money = (value: number) => `$${value.toFixed(2)}`;

export default async function SpendForecastingPage() {
  const { forecast, recurringCap, calls, breakdown } = await spendData();
  return (
    <>
      <h1>AI Spend &amp; Forecasting</h1>
      <p className="notice">
        Actual, expected, and forecast figures are computed from immutable call and reservation
        records.
      </p>
      {(forecast.error ?? calls.error) ? (
        <p className="notice" role="alert">
          {forecast.error ?? calls.error}
        </p>
      ) : null}
      <ForecastMetrics forecast={forecast} recurringCap={recurringCap} />
      <SpendCostBreakdown breakdown={breakdown} />
      <h2>Cost history</h2>
      <CostChart
        points={[...calls.data].reverse().map((call) => ({
          createdAt: call.created_at,
          actual: call.actual_cost,
          estimated: call.estimated_cost,
        }))}
      />
      {calls.data.length === 0 ? (
        <p className="card">No completed AI calls yet.</p>
      ) : (
        <section className="stack" aria-label="AI call cost history">
          {calls.data.map((call) => (
            <article className="card" key={call.id}>
              <div className="label">
                {call.status} ·{' '}
                {new Date(call.created_at).toLocaleString('en-GB', { timeZone: 'Europe/London' })}
              </div>
              <h3>{call.model_id ?? 'Model unavailable'}</h3>
              <p>
                Actual: {formatActualCost(call.actual_cost)} · estimated{' '}
                {money(call.estimated_cost)}
              </p>
            </article>
          ))}
        </section>
      )}
    </>
  );
}

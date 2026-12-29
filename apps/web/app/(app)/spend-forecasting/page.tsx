import { spendData } from '../../../lib/platform-data';
import { formatActualCost, formatCallCost } from '../../../lib/spend-actual-cost';
import { CostChart } from './cost-chart';
import { ForecastMetrics } from './forecast-metrics';
import { SpendCostBreakdown } from './spend-cost-breakdown';
import { requireAal2 } from '../../../lib/auth';
import { forecastExample } from './forecast-qa';

export default async function SpendForecastingPage({
  searchParams,
}: Readonly<{ searchParams?: Promise<Record<string, string | string[] | undefined>> }> = {}) {
  const example = forecastExample(process.env.APP_ENV, (await searchParams) ?? {});
  if (example) {
    await requireAal2();
    return (
      <div className="stack spend-forecasting">
        <h1>AI Spend &amp; Forecasting</h1>
        <p className="notice">Synthetic staging example. No live spending data is shown.</p>
        <ForecastMetrics {...example} />
      </div>
    );
  }
  const { forecast, recurringCap, calls, breakdown } = await spendData();
  return (
    <div className="stack spend-forecasting">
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
      <section className="stack" aria-label="Cost history">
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
              <article className="card stack" key={call.id}>
                <div className="label">
                  {call.status} ·{' '}
                  {new Date(call.created_at).toLocaleString('en-GB', { timeZone: 'Europe/London' })}
                </div>
                <h3>{call.model_id ?? 'Model unavailable'}</h3>
                <div className="spend-cost-values">
                  <span>Actual: {formatActualCost(call.actual_cost)}</span>
                  <span>Estimated: {formatCallCost(call.estimated_cost)}</span>
                </div>
              </article>
            ))}
          </section>
        )}
      </section>
    </div>
  );
}

import React from 'react';
import { tracesData } from '../../../lib/platform-data';

import { TraceDetails } from './trace-details';
export default async function TracesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filters = await searchParams;
  const { correlation } = filters;
  const field = (name: string) => (typeof filters[name] === 'string' ? filters[name] : '');
  const { data: traces, error } = await tracesData(correlation, filters);
  return (
    <>
      <h1>AI Traces &amp; Audit</h1>
      <p className="notice">
        Trace payloads are redacted by default. Full sensitive payloads require fresh MFA.
      </p>
      <form method="get">
        <label htmlFor="trace-correlation">Correlation ID</label>
        <input
          id="trace-correlation"
          name="correlation"
          maxLength={36}
          defaultValue={!error && typeof correlation === 'string' ? correlation : ''}
        />
        <label>
          Run ID
          <input name="run" maxLength={36} defaultValue={field('run')} />
        </label>
        <label>
          Severity
          <select name="severity" defaultValue={field('severity')}>
            <option value="">All severities</option>
            {['debug', 'info', 'warning', 'error'].map((level) => (
              <option key={level}>{level}</option>
            ))}
          </select>
        </label>
        <label>
          Recorded from (UTC)
          <input type="datetime-local" name="from" defaultValue={field('from')} />
        </label>
        <label>
          Through (UTC)
          <input type="datetime-local" name="to" defaultValue={field('to')} />
        </label>
        <button type="submit">Search traces</button> <a href="/ai-traces-audit">Clear search</a>
      </form>
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      {error ? null : traces.length === 0 ? (
        <p className="card">
          {correlation
            ? 'No traces match this correlation ID.'
            : Object.values(filters).some(Boolean)
              ? 'No traces match these filters.'
              : 'No workflow traces yet.'}
        </p>
      ) : (
        <section className="stack" aria-label="Workflow traces">
          {traces.map((trace) => (
            <article
              style={{ overflowWrap: 'anywhere' }}
              id={trace.id}
              className="card"
              key={trace.id}
            >
              <div className="label">
                {trace.severity} ·{' '}
                {new Date(trace.occurred_at ?? trace.created_at).toLocaleString('en-GB', {
                  timeZone: 'Europe/London',
                })}
              </div>
              <h2>{trace.event_type}</h2>
              <p>
                Event ID: <code>{trace.id}</code>
              </p>
              <TraceDetails value={trace.redacted_payload} />
              <p>
                Correlation: <code>{trace.correlation_id}</code>
              </p>
              {trace.run_id ? (
                <p>
                  Run: <code>{trace.run_id}</code>
                </p>
              ) : null}
              {trace.step_id ? (
                <p>
                  Step: <code>{trace.step_id}</code>
                </p>
              ) : null}
              {trace.ai_call_id ? (
                <p>
                  AI call: <code>{trace.ai_call_id}</code>
                </p>
              ) : null}
              {trace.parent_event_id ? (
                <p>
                  Parent event: <code>{trace.parent_event_id}</code>
                </p>
              ) : null}
              {trace.environment || trace.build_version ? (
                <p>
                  {trace.environment ?? 'Environment unknown'}
                  {trace.build_version ? ` · ${trace.build_version}` : ''}
                </p>
              ) : null}
              {trace.hasArchivedPayload ? <p>Archived payload metadata is available.</p> : null}
            </article>
          ))}
        </section>
      )}
    </>
  );
}

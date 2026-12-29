import Link from 'next/link';
import type { QueueJob } from '../../../lib/platform-data';
import { CancelRun } from './cancel-run';

const when = (value: string) =>
  value === 'infinity'
    ? 'Held away from workers'
    : new Date(value).toLocaleString('en-GB', { timeZone: 'Europe/London' });
export function cancellationReason(job: QueueJob) {
  const run = job.workflow_runs;
  if (job.held)
    return 'Retry held after an unconfirmed provider failure. Review the trace before any further action.';
  if (job.status === 'leased' || job.lease_expires_at)
    return 'A worker has claimed this job. Cancellation is unavailable.';
  if (job.status === 'queued' && run.status === 'running')
    return 'A retry is queued for a run that already started. It cannot be cancelled here.';
  if (
    job.status !== 'queued' ||
    run.status !== 'queued' ||
    !job.can_cancel ||
    job.job_type !== 'workflow_execute'
  )
    return 'This run is not eligible for cancellation.';
  return null;
}
export function RunDetail({ job, expanded = false }: { job: QueueJob; expanded?: boolean }) {
  const r = job.workflow_runs;
  const reason = cancellationReason(job);
  const elapsed = r.started_at
    ? Math.max(
        0,
        Math.floor(
          (Date.parse(r.completed_at ?? new Date().toISOString()) - Date.parse(r.started_at)) /
            1000,
        ),
      )
    : null;
  return (
    <article className="card stack" style={{ overflowWrap: 'anywhere' }}>
      <div className="label">
        Job {job.status} · Run {r.status} · Attempt {job.attempt_count} of {job.maximum_attempts}
      </div>
      <h3>
        <Link href={'/operations?run=' + job.run_id}>{r.workflow_definitions.code}</Link>
      </h3>
      <p>
        {r.manager ?? 'Unassigned'} · {r.trigger} · <code>{job.run_id}</code>
      </p>
      {job.status === 'queued' ? <p>Availability · {when(job.available_at)}</p> : null}
      {r.error_code ? <p role="status">Latest error · {r.error_code}</p> : null}
      {reason ? (
        <p>{reason}</p>
      ) : (
        <CancelRun workflow={r.workflow_definitions.code} runId={job.run_id} />
      )}
      <details open={expanded || undefined}>
        <summary>Run details and timeline</summary>
        <p>Objective · {r.objective}</p>
        <p>
          Requested {when(r.requested_at)} ·{' '}
          {elapsed === null ? 'Not started' : elapsed + ' seconds'} ·{' '}
          {r.completed_at ? 'Ended ' + when(r.completed_at) : 'No completion recorded'}
        </p>
        <p>
          <Link href={'/ai-traces-audit?correlation=' + r.correlation_id}>
            Trace {r.correlation_id}
          </Link>
        </p>
        {r.parent ? (
          <p>
            <Link href={'/operations?run=' + r.parent}>Parent run {r.parent}</Link>
          </p>
        ) : null}
        {r.children.map((id) => (
          <p key={id}>
            <Link href={'/operations?run=' + id}>Child run {id}</Link>
          </p>
        ))}
        {r.conversation ? (
          <p>
            <Link href={'/conversations?thread=' + r.conversation}>Source conversation</Link>
          </p>
        ) : null}
        {r.reports.map((id) => (
          <p key={id}>
            <Link href={'/reports?report=' + id}>Report {id}</Link>
          </p>
        ))}
        {r.steps.length ? (
          <ol>
            {r.steps.map((step) => (
              <li key={step.sequence}>
                {step.code} · {step.status} · Attempts {step.attempts}
                {step.started ? ' · ' + when(step.started) : ''}
                {step.completed ? ' → ' + when(step.completed) : ''}
              </li>
            ))}
          </ol>
        ) : (
          <p>No lifecycle stages recorded.</p>
        )}
        <h4>Provider activity and spend</h4>
        {r.calls.length ? (
          r.calls.map((call) => (
            <p key={JSON.stringify([call.model, call.currency, call.status])}>
              {call.model ?? 'Unknown model'} · {call.status} · {call.attempts} calls ·{' '}
              {call.cost !== null && call.currency
                ? call.currency + ' ' + call.cost
                : 'Cost unavailable'}
            </p>
          ))
        ) : (
          <p>No provider calls recorded.</p>
        )}
      </details>
    </article>
  );
}

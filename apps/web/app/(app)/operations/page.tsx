import { orderOperationsQueue } from '../../../lib/operations-view';
import { operationsData, queueJobsData } from '../../../lib/platform-data';
import { RunDetail } from './run-detail';
import Link from 'next/link';
import { FollowLive } from './follow-live';

export default async function OperationsPage({
  searchParams,
}: { searchParams?: Promise<{ run?: string | string[] }> } = {}) {
  const run = (await searchParams)?.run;
  const [{ data, error }, { data: jobs, error: jobsError }] = await Promise.all([
    operationsData(),
    queueJobsData(run),
  ]);
  const metrics = [
    ['Running now', data.running],
    ['Queued', data.queued],
    ['Failed', data.failed],
    ['Approvals waiting', data.approvals],
    ['Stale sources', data.stale],
  ];
  return (
    <>
      <h1>Operations Centre</h1>
      {error ? null : (
        <section className="grid">
          {metrics.map(([label, value]) => (
            <article className="card" key={label}>
              <div className="label">{label}</div>
              <div className="value">{value}</div>
            </article>
          ))}
        </section>
      )}
      {(error ?? jobsError) ? (
        <p className="notice" role="alert">
          {error ?? jobsError}
        </p>
      ) : null}
      <h2>{run ? 'Selected run' : 'Queue and recent history'}</h2>
      {run ? <Link href="/operations">All operations</Link> : null}
      <FollowLive />
      {jobsError ? (
        <Link href="/operations">Reload queue</Link>
      ) : jobs.length === 0 ? (
        <p className="card">{run ? 'Run not found or unavailable.' : 'No jobs are available.'}</p>
      ) : (
        <section className="stack" aria-label="Queue">
          {orderOperationsQueue(jobs).map((job) => (
            <RunDetail key={job.id} job={job} expanded={!!run} />
          ))}
        </section>
      )}
    </>
  );
}

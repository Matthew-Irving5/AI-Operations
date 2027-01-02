import type { Estate } from './scan-preview';
import Link from 'next/link';
import { titleCase, workerDisplayState } from '../../../lib/worker-state';
import { DigitalScanForm } from './scan-form';

function displayScanStatus(status: string): string {
  return status === 'waiting_for_device' ? 'queued' : status;
}

function stamp(value: string) {
  return new Date(value).toLocaleString('en-GB', {
    timeZone: 'Europe/London',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}
export function DigitalEstateWorkspace({
  data,
  preview = false,
}: {
  data: Estate;
  preview?: boolean;
}) {
  const { scans, devices, summary, generatedAt, evidence } = data;
  const visibleDevices = devices.data.filter((device) => device.state !== 'revoked');
  const cutoff = generatedAt - 30 * 24 * 60 * 60_000;
  const visibleScans = scans.data.filter((scan) => {
    if (scan.status === 'cancelled') return false;
    if (scan.status === 'complete' && scan.completed_at && Date.parse(scan.completed_at) < cutoff)
      return false;
    return !(scan.status !== 'complete' && Date.parse(scan.created_at) < cutoff);
  });
  return (
    <>
      <h1>Digital Estate</h1>
      {preview ? (
        <p className="notice">
          Read-only synthetic preview. No worker is connected to these records.
        </p>
      ) : null}
      <p className="notice">
        Start the outbound-only Windows worker from Devices before queueing a scan. Paused workers
        remain online for control but do not poll.
      </p>
      {(scans.error ?? devices.error) ? (
        <p className="notice" role="alert">
          {scans.error ?? devices.error}
        </p>
      ) : null}
      {!scans.error && !devices.error ? (
        <section className="grid" aria-label="Digital Estate status">
          <article className="card">
            <div className="label">Paired Devices</div>
            <div className="value">{summary.pairedDevices}</div>
          </article>
          <article className="card">
            <div className="label">Total Scans</div>
            <div className="value">{summary.totalScans}</div>
          </article>
          <article className="card">
            <div className="label">Scans in 30 days</div>
            <div className="value">{summary.last30DaysScans}</div>
          </article>
          <article className="card">
            <div className="label">Pending Scans</div>
            <div className="value">{summary.pendingScans}</div>
          </article>
        </section>
      ) : null}
      <h2>Worker Devices</h2>
      {devices.error ? null : visibleDevices.length ? (
        <section className="stack">
          {visibleDevices.map((device) => (
            <article className="card" key={device.id}>
              <h3>{device.label}</h3>
              <p>
                Worker {device.health?.worker_version ?? 'version unknown'} / Protocol{' '}
                {device.health?.status.compatibility
                  ? device.health.status.compatibility.compatible
                    ? 'compatible'
                    : 'upgrade required'
                  : 'unknown'}
              </p>
              {workerDisplayState(device, generatedAt) === 'offline' ? (
                <p>Queued work waits for the worker to reconnect.</p>
              ) : null}
              {(() => {
                const mode = workerDisplayState(device, generatedAt);
                return (
                  <p
                    className={
                      mode === 'offline' ? 'worker-status' : `worker-status worker-status-${mode}`
                    }
                  >
                    <strong>{titleCase(mode)}</strong>; last heartbeat{' '}
                    {device.last_heartbeat_at ? stamp(device.last_heartbeat_at) : 'not received'}.
                  </p>
                );
              })()}
            </article>
          ))}
        </section>
      ) : (
        <p className="card">
          <span>No worker is paired.</span> Pairing requires fresh MFA and a short-lived one-time
          code.
        </p>
      )}
      <section aria-labelledby="scan-history-heading" className="stack scan-history-section">
        <h2 id="scan-history-heading">Scan History</h2>
        {scans.error ? null : visibleScans.length ? (
          <section className="stack">
            {visibleScans.map((scan) => (
              <article
                className="card"
                style={{ overflowWrap: 'anywhere' }}
                key={scan.id}
                id={'scan-' + scan.id}
              >
                <h3>{titleCase(scan.scan_kind)} Scan</h3>
                <p className={`scan-status scan-status-${displayScanStatus(scan.status)}`}>
                  <strong>{titleCase(displayScanStatus(scan.status))}</strong> /{' '}
                  {stamp(scan.completed_at ?? scan.created_at)}
                </p>
                {(() => {
                  const result = evidence?.results.find((r) => r.id === scan.id);
                  if (!result) return <p>Verified findings unavailable.</p>;
                  return (
                    <>
                      <p>
                        Verified inventory /{' '}
                        {result.bytes === null
                          ? 'size unknown'
                          : result.bytes.toLocaleString('en-GB') + ' bytes'}{' '}
                        /{' '}
                        {result.duplicates === null
                          ? 'duplicate count unknown'
                          : result.duplicates + ' extra copies'}
                      </p>
                      <p>
                        {result.findings.length
                          ? result.findings.map(titleCase).join(', ') + '.'
                          : null}
                        {!result.findings.some((f) => f.startsWith('security /'))
                          ? ' Security posture unknown.'
                          : ''}
                      </p>
                      <details>
                        <summary>Scan task details</summary>Scan {scan.id}{' '}
                        {result.run_id ? ' / Run ' + result.run_id : null}
                      </details>
                    </>
                  );
                })()}
              </article>
            ))}
          </section>
        ) : (
          <p className="card">
            {scans.data.length || summary.totalScans
              ? 'No recent scans to show. Cancelled scans and results older than 30 days are hidden.'
              : 'No scan has been requested.'}
          </p>
        )}
      </section>
      <section className="stack" aria-labelledby="action-heading">
        <h2 id="action-heading">Action queue</h2>
        {!evidence ? (
          <p role="alert">Evidence unavailable. Check MFA and reload.</p>
        ) : !evidence.actions.length ? (
          <p>No action plans.</p>
        ) : (
          evidence.actions.map((action) => {
            const key = action.task ?? action.id;
            return (
              <article className="card" key={key} style={{ overflowWrap: 'anywhere' }}>
                <h3>
                  {titleCase(action.operation ?? 'File plan')} / {titleCase(action.state)}
                </h3>
                {action.state === 'proposed' ? <p>Pending approval</p> : null}
                {visibleScans.some((scan) => scan.id === action.scan_id) ? (
                  <a href={'#scan-' + action.scan_id}>Source scan</a>
                ) : null}
                <p>
                  <a href={'#task-' + key}>
                    {action.consumed_at ? 'View receipt' : 'View task'} {key.slice(-6)}
                  </a>
                </p>
                <div id={'task-' + key} tabIndex={-1}>
                  Plan {action.id}
                  {action.task ? <p>Worker task {action.task}</p> : null}
                  {action.consumed_at ? <p>Receipt recorded {stamp(action.consumed_at)}</p> : null}
                  {action.restored_by ? <p>Restore task {action.restored_by}</p> : null}
                </div>
                {action.state === 'quarantined' ? (
                  <a href="#restore">How to restore safely</a>
                ) : null}
              </article>
            );
          })
        )}
      </section>
      <section className="card" id="restore" tabIndex={-1}>
        <h2>Restore from quarantine</h2>
        <p>
          Match the worker task and original inventory. Review a separate restore proposal with
          fresh MFA. Check the verified restore receipt before treating the file as restored.
        </p>
        {!preview ? <Link href="/approvals">Review pending approvals</Link> : null}
      </section>
      {!preview ? (
        <section aria-labelledby="launch-scan-heading" className="stack launch-scan-section">
          <h2 id="launch-scan-heading">Launch Scan</h2>
          {visibleDevices[0] ? <DigitalScanForm deviceId={visibleDevices[0].id} /> : null}
        </section>
      ) : null}
      <p className="card">
        Plans remain proposals until fresh MFA approves an immutable payload. Deletion is never
        immediate: files are quarantined first, and any purge needs a separate approval after 30
        days.
      </p>
    </>
  );
}

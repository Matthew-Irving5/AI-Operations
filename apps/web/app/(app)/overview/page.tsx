import Link from 'next/link';
import { z } from 'zod';
import {
  operationsData,
  reportsData,
  spendData,
  schedulesData,
  personalOperationsData,
  queueJobsData,
} from '../../../lib/platform-data';
import { createSupabaseServerClient } from '../../../lib/supabase-server';
import { Alert, Heading, Surface, Text } from '@ai-operations/ui';
import { AttentionLayout } from './attention-layout';
import styles from './overview.module.css';

const money = (n: number) => '$' + n.toFixed(2);
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    timeZone: 'Europe/London',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
async function attentionData() {
  const db = await createSupabaseServerClient();
  const rows = await db.rpc('owned_overview_attention', {});
  if (rows.error) return null;
  const parsed = z
    .object({ userId: z.uuid(), items: z.array(z.record(z.string(), z.unknown())).max(101) })
    .safeParse(rows.data);
  return parsed.success ? parsed.data : null;
}
export default async function Overview() {
  const [ops, reports, { forecast, recurringCap }, schedule, { events, reminders }, queue, inbox] =
    await Promise.all([
      operationsData(),
      reportsData(),
      spendData(),
      schedulesData(),
      personalOperationsData(),
      queueJobsData(),
      attentionData(),
    ]);
  const now = new Date();
  const rows = inbox?.items.slice(0, 100) ?? [];
  const input = inbox
    ? {
        userId: inbox.userId,
        now: now.toISOString(),
        signals: [],
        attention: rows.filter((r) => r.source_manager_code !== 'personal'),
        planner: rows.filter((r) => r.source_manager_code === 'personal'),
        jobs: queue.error
          ? null
          : queue.data.map(({ id, run_id, job_type, held, status, workflow_runs }) => ({
              id,
              run_id,
              job_type,
              held,
              status,
              user_id: inbox.userId,
              workflow_runs: { status: workflow_runs.status },
            })),
      }
    : null;
  const next = schedule.data.find((s) => s.enabled && s.next_due_at);
  const upcoming = [
    ...events.data.map((e) => ({
      id: 'event' + e.id,
      label: e.title,
      time: e.starts_at,
      kind: 'Event',
    })),
    ...reminders.data.flatMap((r) =>
      r.due_at && Date.parse(r.due_at) <= now.getTime() + 604800000
        ? [{ id: 'task' + r.id, label: r.title, time: r.due_at, kind: 'Task' }]
        : [],
    ),
  ]
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    .slice(0, 4);
  const incomplete = events.error || reminders.error;
  return (
    <div className={styles.home}>
      <header className={styles.header}>
        <Heading level={1}>Overview</Heading>
        <span className={styles.meta}>Updated {when(now.toISOString())} · London</span>
      </header>
      <div className={styles.columns}>
        <div className={styles.stack}>
          <AttentionLayout
            input={input}
            approvals={ops.error ? null : ops.data.approvals}
            failed={ops.data.failed}
            stale={ops.data.stale}
            truncated={(inbox?.items.length ?? 0) > 100}
          />
          <section aria-label="Manager updates" className={styles.stack}>
            <div className={styles.header}>
              <Heading level={2}>Latest reports</Heading>
              <Link href="/reports">All reports</Link>
            </div>
            {reports.error ? (
              <Alert tone="danger" title="Reports unavailable">
                {reports.error}
              </Alert>
            ) : !reports.data.length ? (
              <Text>No reports yet.</Text>
            ) : (
              <ul className={styles.rows}>
                {reports.data.slice(0, 5).map((r) => (
                  <li key={r.id}>
                    <div className={styles.meta}>
                      {r.report_type.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase())} ·{' '}
                      <time dateTime={r.created_at}>{when(r.created_at)}</time>
                    </div>
                    <Heading level={3}>
                      <Link href={'/reports?report=' + r.id}>{r.title}</Link>
                    </Heading>
                    <p className={styles.summary}>{r.summary}</p>
                    <div className={styles.links}>
                      <Link href={'/feedback-quality?report=' + r.id}>View feedback</Link>
                      {r.run_id && (
                        <Link href={'/ai-traces-audit?run=' + r.run_id}>View run trace</Link>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <div className={styles.stack}>
          <Surface as="aside" className={styles.stack}>
            <div className={styles.header}>
              <Heading level={2}>Up next</Heading>
              <Link href="/personal">Planner</Link>
            </div>
            {incomplete && (
              <Alert tone="warning" title="Plan incomplete">
                {incomplete}
              </Alert>
            )}
            {!upcoming.length && !incomplete && (
              <Text>No events or tasks due in the next seven days.</Text>
            )}
            {upcoming.length > 0 && (
              <ul className={styles.rows}>
                {upcoming.map((a) => (
                  <li key={a.id}>
                    <div className={styles.meta}>
                      {a.kind} · <time dateTime={a.time}>{when(a.time)}</time>
                    </div>
                    <strong>{a.label}</strong>
                  </li>
                ))}
              </ul>
            )}
          </Surface>
          <Surface as="aside" variant="subtle" className={styles.stack}>
            <Heading level={2}>System status</Heading>
            <Text>
              {ops.error
                ? 'Status unavailable'
                : ops.data.failed || ops.data.stale
                  ? 'Some services need review.'
                  : 'No failed runs or stale sources reported.'}
            </Text>
            {!ops.error && (
              <Link href="/operations">
                {ops.data.running} running · {ops.data.queued} queued
              </Link>
            )}
            <Link href="/automations">
              {schedule.error
                ? 'Schedules unavailable'
                : next?.next_due_at
                  ? 'Next run · ' + when(next.next_due_at)
                  : 'No upcoming runs scheduled'}
            </Link>
            <Heading level={3}>Monthly spend</Heading>
            {forecast.data ? (
              <Text>
                {money(forecast.data.actual_spend)} spent ·{' '}
                {money(forecast.data.adjusted_month_end)} forecast
              </Text>
            ) : (
              <Text>Forecast unavailable.</Text>
            )}
            <Text>
              {recurringCap.data
                ? 'Recurring cap · ' + recurringCap.data.currency + ' ' + recurringCap.data.hard_cap
                : recurringCap.error
                  ? 'Recurring cap unavailable.'
                  : 'No recurring cap recorded.'}
            </Text>
            <Link href="/spend-forecasting">Spend details</Link>
          </Surface>
        </div>
      </div>
    </div>
  );
}

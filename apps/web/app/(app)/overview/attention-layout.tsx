'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Alert, Heading, Text } from '@ai-operations/ui';
import { overviewAttention } from '../../../lib/overview-attention';
import styles from './overview.module.css';

type Input = Omit<Parameters<typeof overviewAttention>[0], 'storage'>;
type Snapshot = Awaited<ReturnType<typeof overviewAttention>>;
export const london = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    timeZone: 'Europe/London',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

export function AttentionList({ items, partial }: { items: Snapshot['items']; partial: boolean }) {
  const [count, setCount] = useState(5);
  return (
    <>
      {partial && (
        <Alert tone="warning" title="Some items could not be checked">
          Review <Link href="/operations">operations</Link> before assuming everything is clear.
        </Alert>
      )}
      {items.length > 0 && (
        <ol className={styles.rows}>
          {items.slice(0, count).map((item) => (
            <li key={item.key}>
              <div className={styles.meta}>
                {item.kind === 'attention'
                  ? 'Follow up'
                  : item.kind === 'failed'
                    ? 'Failed run'
                    : 'Blocked run'}
                {item.changed ? ' · New or changed' : ''}
                {item.deadlineAt && (
                  <>
                    {' '}
                    · Due <time dateTime={item.deadlineAt}>{london(item.deadlineAt)}</time>
                  </>
                )}
              </div>
              <Link className={styles.primary} href={item.href}>
                {item.title}
              </Link>
              {item.action && <Text>{item.action}</Text>}
            </li>
          ))}
        </ol>
      )}
      {items.length > count && (
        <button type="button" className={styles.more} onClick={() => setCount((c) => c + 10)}>
          Show more ({items.length - count} remaining)
        </button>
      )}
    </>
  );
}

export function AttentionLayout({
  input,
  approvals,
  stale,
  failed,
  truncated,
}: {
  input: Input | null;
  approvals: number | null;
  stale: number;
  failed: number;
  truncated: boolean;
}) {
  const [state, setState] = useState<{ input: Input; result: Snapshot | null }>();
  useEffect(() => {
    if (!input) return;
    let current = true;
    const storage = {
      getItem: (k: string) => window.localStorage.getItem(k),
      setItem: (k: string, v: string) => window.localStorage.setItem(k, v),
    };
    void overviewAttention({ ...input, storage })
      .then((result) => {
        if (!current) return;
        setState({ input, result });
        if (!truncated && approvals !== null) result.saveVisit();
      })
      .catch(() => {
        if (current) setState({ input, result: null });
      });
    return () => {
      current = false;
    };
  }, [input, truncated, approvals]);
  const result = state?.input === input ? state.result : undefined;
  const ready = result && !result.partial && !truncated && approvals !== null;
  return (
    <section aria-labelledby="attention-title" className={styles.focus}>
      <Heading level={2} id="attention-title">
        Needs attention
      </Heading>
      {approvals === null ? (
        <Alert tone="warning" title="Operations status unavailable">
          Try <Link href="/operations">Operations</Link> again.
        </Alert>
      ) : (
        <>
          {approvals > 0 && (
            <Link className={styles.primary} href="/approvals">
              Review {approvals} pending {approvals === 1 ? 'approval' : 'approvals'}
            </Link>
          )}
          {failed > 0 && (
            <Link href="/operations">
              Review {failed} failed {failed === 1 ? 'run' : 'runs'}
            </Link>
          )}
          {stale > 0 && (
            <Link href="/data-sources">
              Check {stale} stale {stale === 1 ? 'source' : 'sources'}
            </Link>
          )}
        </>
      )}
      {!input || result === null ? (
        <Alert tone="warning" title="Attention unavailable">
          Verify your access and reload this page.
        </Alert>
      ) : !result ? (
        <p role="status">Checking outstanding items...</p>
      ) : (
        <AttentionList items={result.items} partial={result.partial} />
      )}
      {ready && result.items.length === 0 && !approvals && !failed && !stale && (
        <Text>Nothing needs your attention right now.</Text>
      )}
      {truncated && (
        <Text>
          Showing the first 100 items by priority. <Link href="/operations">Open operations</Link>
        </Text>
      )}
    </section>
  );
}

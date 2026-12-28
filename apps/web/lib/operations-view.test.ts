import { expect, it } from 'vitest';
import { orderOperationsQueue } from './operations-view';

const row = (id: string, status: string, attempt_count = 0) => ({
  id,
  status,
  attempt_count,
  priority: 2,
  available_at: '2026-12-01T12:00:00Z',
});

it('orders exceptions and active work ahead of routine queue and history', () => {
  const rows = [
    row('history', 'succeeded'),
    row('queued', 'queued'),
    row('retry', 'queued', 2),
    row('active', 'leased'),
    row('failed', 'dead_letter'),
  ];
  expect(orderOperationsQueue(rows).map(({ id }) => id)).toEqual([
    'failed',
    'active',
    'retry',
    'queued',
    'history',
  ]);
  expect(rows[0]?.id).toBe('history');
});

it('retains deterministic order when a refresh returns rows in a different order', () => {
  const rows = [row('b', 'queued'), row('a', 'queued'), { ...row('c', 'queued'), priority: 1 }];
  const ids = (items: typeof rows) => orderOperationsQueue(items).map(({ id }) => id);
  expect(ids(rows)).toEqual(['c', 'a', 'b']);
  expect(ids([...rows].reverse())).toEqual(ids(rows));
});

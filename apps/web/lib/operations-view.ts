type QueueRow = Readonly<{
  id: string;
  status: string;
  priority: number;
  attempt_count: number;
  available_at: string;
}>;

function queueRank(row: QueueRow) {
  if (row.status === 'dead_letter') return 0;
  if (row.status === 'leased') return 1;
  if (row.status === 'queued' && row.attempt_count > 0) return 2;
  if (row.status === 'queued') return 3;
  return 4;
}

/** Keep exceptions first and ties stable across refreshes of the same rows. */
export function orderOperationsQueue<T extends QueueRow>(rows: readonly T[]): T[] {
  const available = (row: QueueRow) => {
    const time = Date.parse(row.available_at);
    return Number.isFinite(time) ? time : Infinity;
  };
  return [...rows].sort(
    (a, b) =>
      queueRank(a) - queueRank(b) ||
      a.priority - b.priority ||
      (available(a) < available(b) ? -1 : available(a) > available(b) ? 1 : 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

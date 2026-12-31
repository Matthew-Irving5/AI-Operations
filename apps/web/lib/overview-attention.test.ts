import { describe, expect, it } from 'vitest';
import { overviewAttention } from './overview-attention';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function makeStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}
const base = {
  userId: id(1),
  now: '2026-12-29T08:00:00Z',
  attention: [],
  planner: [],
  storage: makeStorage(),
};
const signal = (
  key: string,
  kind: 'blocked' | 'failed' | 'approval' | 'stale' | 'hard_cap' | 'healthy',
) => ({
  userId: id(1),
  key,
  title: key,
  kind,
  target: { kind: 'run' as const, id: id(2) },
  updatedAt: '2026-12-29T07:00:00Z',
});

describe('overview attention', () => {
  it('is silent for empty, healthy and other-owner signals', async () => {
    expect(
      (await overviewAttention({ ...base, signals: [], storage: makeStorage() })).items,
    ).toEqual([]);
    const result = await overviewAttention({
      ...base,
      storage: makeStorage(),
      signals: [signal('healthy', 'healthy'), { ...signal('foreign', 'blocked'), userId: id(99) }],
    });
    expect(result.items).toEqual([]);
  });

  it('ranks and deduplicates deterministically with source links', async () => {
    const signals = [
      signal('stale', 'stale'),
      signal('cap', 'hard_cap'),
      signal('cap', 'hard_cap'),
    ];
    const first = await overviewAttention({ ...base, storage: makeStorage(), signals });
    const reversed = await overviewAttention({
      ...base,
      storage: makeStorage(),
      signals: [...signals].reverse(),
    });
    expect(first.items).toEqual(reversed.items);
    expect(first.items.map((item) => item.key)).toEqual(['cap', 'stale']);
    expect(first.items[0]!.href).toBe('/operations?run=' + id(2));
  });

  it('ignores timestamp-only changes and marks newly blocked work after a visit', async () => {
    const storage = makeStorage();
    const original = signal('existing', 'stale');
    const initial = await overviewAttention({ ...base, storage, signals: [original] });
    initial.saveVisit();
    const later = await overviewAttention({
      ...base,
      storage,
      signals: [{ ...original, updatedAt: '2026-12-29T07:30:00Z' }, signal('new', 'blocked')],
    });
    expect(later.items.find((item) => item.key === 'existing')?.changed).toBe(false);
    expect(later.items.find((item) => item.key === 'new')?.changed).toBe(true);
  });
});

it('merges Planner with persisted attention, hides expired rows and keeps partial visits read-only', async () => {
  const a = {
    userId: base.userId,
    deduplicationKey: 'planner:1',
    finding: 'Call',
    priority: 0,
    status: 'new',
    sourceRunId: null,
    sourceConversationId: id(4),
    deadlineAt: null,
    expiresAt: null,
  };
  const j = {
    id: id(5),
    user_id: base.userId,
    run_id: id(6),
    job_type: 'sync',
    held: true,
    status: 'queued',
    workflow_runs: { status: 'queued' },
  };
  const result = await overviewAttention({
    ...base,
    signals: null,
    attention: [a, { ...a, deduplicationKey: 'old', expiresAt: base.now }],
    planner: [a],
    jobs: [j, { ...j, id: id(9), user_id: id(8) }],
  });
  expect(result.items.map((x) => x.href)).toEqual([
    '/conversations?thread=' + id(4),
    '/operations?run=' + id(6),
  ]);
  expect(result.partial).toBe(true);
  expect(result.saveVisit()).toBe(false);
});

it('accepts database rows and records a material finding change', async () => {
  const storage = makeStorage();
  const row = {
    user_id: base.userId,
    deduplication_key: 'persisted',
    priority: 1,
    status: 'new',
    finding: 'Example finding',
    deadline_at: null,
    expires_at: null,
    source_run_id: id(4),
    source_conversation_id: null,
  };
  const request = { ...base, storage, signals: [signal('review', 'approval')], attention: [row] };
  const first = await overviewAttention(request);
  expect(first.partial).toBe(false);
  expect(first.saveVisit()).toBe(true);
  const second = await overviewAttention({
    ...request,
    attention: [{ ...row, finding: 'Changed finding' }],
  });
  expect(second.items.map((item) => item.changed)).toEqual([true, false]);
});

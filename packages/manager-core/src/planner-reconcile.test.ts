import { describe, expect, it } from 'vitest';
import { reconcilePlanner } from './planner-reconcile';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const base = {
  now: '2026-12-29T08:00:00Z',
  userId: id(100),
  correlationId: id(101),
  sourceState: 'fresh' as const,
  minimumBufferMinutes: 15,
};
const common = { sourceManagerCode: 'personal' as const, evidenceReferenceIds: [id(90)] };
const reminder = {
  ...common,
  id: id(1),
  kind: 'reminder' as const,
  title: 'Review',
  dueAt: '2026-12-29T09:00:00Z',
};
const block = {
  ...common,
  id: id(2),
  kind: 'block' as const,
  title: 'Focus',
  startsAt: '2026-12-29T10:00:00Z',
  endsAt: '2026-12-29T11:00:00Z',
};

describe('planner reconciliation', () => {
  it('is silent on unchanged replay and changes only the postponed or completed reminder', async () => {
    const initial = await reconcilePlanner({ ...base, commitments: [reminder, block] });
    const replay = await reconcilePlanner({
      ...base,
      commitments: [block, reminder],
      previous: initial.snapshot,
    });
    expect(replay.changedIds).toEqual([]);
    expect(replay.items).toEqual([]);
    expect(replay.materialChange).toBe(false);
    for (const changed of [
      { ...reminder, dueAt: '2026-12-29T12:00:00Z' },
      { ...reminder, completed: true },
    ]) {
      const result = await reconcilePlanner({
        ...base,
        commitments: [changed, block],
        previous: initial.snapshot,
      });
      expect(result.changedIds).toEqual([reminder.id]);
      expect(result.materialChange).toBe(true);
    }
  });

  it('degrades confidence for stale and unknown sources', async () => {
    for (const sourceState of ['stale', 'unknown'] as const) {
      const result = await reconcilePlanner({ ...base, sourceState, commitments: [reminder] });
      expect(result.confidence).toBe('degraded');
    }
  });

  it('retains the manual block override and buffer preference on replay', async () => {
    const overrides = {
      [block.id]: { startsAt: '2026-12-29T11:00:00Z', endsAt: '2026-12-29T12:00:00Z' },
    };
    const initial = await reconcilePlanner({
      ...base,
      minimumBufferMinutes: 25,
      commitments: [block],
      overrides,
    });
    const replay = await reconcilePlanner({
      now: base.now,
      userId: base.userId,
      correlationId: base.correlationId,
      sourceState: 'fresh',
      commitments: [block],
      previous: initial.snapshot,
    });
    expect(replay.snapshot.minimumBufferMinutes).toBe(25);
    expect(replay.snapshot.overrides).toEqual(overrides);
    expect(replay.changedIds).toEqual([]);
    expect(replay.items).toEqual([]);
  });
});

it('resolves only superseded attention and keeps unrelated items quiet', async () => {
  const initial = await reconcilePlanner({ ...base, commitments: [reminder, block] });
  const key = initial.items.find((item) =>
    item.deduplicationKey.includes(reminder.id),
  )!.deduplicationKey;
  const next = await reconcilePlanner({
    ...base,
    correlationId: id(102),
    previous: initial.snapshot,
    commitments: [block, { ...reminder, completed: true }],
  });
  expect(next.resolveKeys).toEqual([key]);
  expect(next.items).toEqual([]);
  await expect(
    reconcilePlanner({ ...base, userId: id(300), previous: initial.snapshot, commitments: [] }),
  ).rejects.toThrow('planner_snapshot_owner_mismatch');
});

it('applies a manual block interval until explicitly cleared', async () => {
  const value = { startsAt: '2026-12-29T12:00:00Z', endsAt: '2026-12-29T13:00:00Z' };
  const initial = await reconcilePlanner({
    ...base,
    commitments: [block],
    overrides: { [block.id]: value },
  });
  expect(initial.snapshot.commitments[0]?.startsAt).toBe(new Date(value.startsAt).toISOString());
  const cleared = await reconcilePlanner({
    ...base,
    commitments: [block],
    previous: initial.snapshot,
    overrides: { [block.id]: null },
  });
  expect(cleared.snapshot.commitments[0]?.startsAt).toBe(new Date(block.startsAt).toISOString());
  expect(cleared.changedIds).toEqual([block.id]);
});

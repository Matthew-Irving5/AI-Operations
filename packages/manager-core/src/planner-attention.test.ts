import { describe, expect, it } from 'vitest';
import { attentionItemSchema } from '@ai-operations/contracts';
import { assemblePlannerAttention } from './planner-attention';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const base = {
  now: '2026-12-29T08:00:00Z',
  userId: id(100),
  correlationId: id(101),
  minimumBufferMinutes: 15,
};
const common = { sourceManagerCode: 'personal' as const, evidenceReferenceIds: [id(90)] };

describe('planner attention', () => {
  it('detects overlapping events and insufficient buffers without inventing completed work', async () => {
    const commitments = [
      {
        ...common,
        id: id(1),
        kind: 'event' as const,
        title: 'First',
        startsAt: '2026-12-29T09:00:00Z',
        endsAt: '2026-12-29T10:00:00Z',
      },
      {
        ...common,
        id: id(2),
        kind: 'event' as const,
        title: 'Overlap',
        startsAt: '2026-12-29T09:45:00Z',
        endsAt: '2026-12-29T10:30:00Z',
      },
      {
        ...common,
        id: id(3),
        kind: 'block' as const,
        title: 'Buffer',
        startsAt: '2026-12-29T10:35:00Z',
        endsAt: '2026-12-29T11:00:00Z',
      },
      {
        ...common,
        id: id(4),
        kind: 'deadline' as const,
        title: 'Resolved',
        dueAt: '2026-12-29T09:00:00Z',
        completed: true,
      },
      {
        ...common,
        id: id(5),
        kind: 'request' as const,
        title: 'Stale source',
        stale: true,
        blocked: true,
        importance: 4,
      },
    ];
    const result = await assemblePlannerAttention({ ...base, commitments });
    expect(result.items.filter((item) => item.itemType === 'schedule_conflict')).toHaveLength(2);
    expect(result.items.find((item) => item.deduplicationKey.includes(id(5)))?.itemType).toBe(
      'stale_source',
    );
    for (const item of result.items) expect(attentionItemSchema.safeParse(item).success).toBe(true);
    const keys = result.items.map((item) => item.deduplicationKey);
    expect(keys.some((key) => key.includes(id(4)))).toBe(false);
    expect(keys.some((key) => key.includes(id(5)))).toBe(true);
    expect(keys.some((key) => key.includes(id(1)) || key.includes(id(2)))).toBe(true);
    expect(keys.some((key) => key.includes(id(3)))).toBe(true);
    const reversed = await assemblePlannerAttention({
      ...base,
      commitments: [...commitments].reverse(),
    });
    expect(reversed).toEqual(result);
    const replay = await assemblePlannerAttention({ ...base, commitments, seenKeys: keys });
    expect(replay.items).toEqual([]);
    expect(replay.commitments).toEqual(result.commitments);
  });
});

it('ranks overdue reminders first and preserves nested conflict evidence and offset times', async () => {
  const long = {
    ...common,
    id: id(10),
    kind: 'block' as const,
    title: 'Long',
    startsAt: '2026-12-29T10:00:00+01:00',
    endsAt: '2026-12-29T13:00:00Z',
  };
  const due = {
    ...common,
    id: id(11),
    kind: 'deadline' as const,
    title: 'Due',
    dueAt: '2026-12-29T12:00:00Z',
    evidenceReferenceIds: [id(91)],
  };
  const reminder = {
    ...common,
    id: id(12),
    kind: 'reminder' as const,
    title: 'Overdue',
    dueAt: '2026-12-29T07:00:00Z',
  };
  const result = await assemblePlannerAttention({
    ...base,
    commitments: [
      long,
      due,
      reminder,
      reminder,
      { ...long, id: id(13), endsAt: '2026-12-29T09:45:00Z' },
    ],
  });
  expect(result.commitments).toHaveLength(4);
  expect(result.items[0]).toMatchObject({
    priority: 0,
    itemType: 'overdue',
    urgency: 'urgent',
    status: 'new',
  });
  const conflict = result.items.find((item) => item.deduplicationKey.includes(due.id));
  expect(conflict).toMatchObject({
    itemType: 'schedule_conflict',
    evidenceReferenceIds: [id(90), id(91)],
  });
  const changed = await assemblePlannerAttention({
    ...base,
    commitments: [{ ...due, dueAt: '2026-12-29T14:00:00Z' }, long],
    seenKeys: result.items.map((item) => item.deduplicationKey),
  });
  expect(changed.items).toHaveLength(1);
  expect(changed.items[0]?.itemType).toBe('due_soon');
  await expect(
    assemblePlannerAttention({ ...base, commitments: [due, { ...due, completed: true }] }),
  ).rejects.toThrow('planner_source_identity_conflict');
});

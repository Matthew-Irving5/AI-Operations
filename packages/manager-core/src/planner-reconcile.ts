import { z } from 'zod';
import {
  assemblePlannerAttention,
  plannerInputSchema,
  plannerFingerprint,
} from './planner-attention';

const state = z.enum(['fresh', 'stale', 'unknown']);
const interval = z
  .strictObject({
    startsAt: z.string().datetime({ offset: true }),
    endsAt: z.string().datetime({ offset: true }),
  })
  .refine((v) => Date.parse(v.endsAt) > Date.parse(v.startsAt));
const overrides = z.record(z.string().uuid(), interval);
const snapshotSchema = plannerInputSchema
  .pick({ userId: true, minimumBufferMinutes: true, commitments: true })
  .extend({
    overrides,
    sourceState: state,
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    activeKeys: z.array(z.string().regex(/^planner:/)).max(10000),
  });
const request = plannerInputSchema.omit({ seenKeys: true }).extend({
  minimumBufferMinutes: plannerInputSchema.shape.minimumBufferMinutes.optional(),
  sourceState: state,
  overrides: z.record(z.string().uuid(), interval.nullable()).optional(),
  previous: snapshotSchema.optional(),
});

// Caller persists the snapshot with the attention upserts and resolutions in one transaction.
export async function reconcilePlanner(input: z.input<typeof request>) {
  const { previous, now, userId, correlationId, sourceState, commitments, ...changes } =
    request.parse(input);
  if (previous && previous.userId !== userId) throw new Error('planner_snapshot_owner_mismatch');
  const minimumBufferMinutes = changes.minimumBufferMinutes ?? previous?.minimumBufferMinutes ?? 0;
  const retained = { ...previous?.overrides };
  for (const [key, value] of Object.entries(changes.overrides ?? {})) {
    if (value === null) delete retained[key];
    else retained[key] = value;
  }
  const plan = await assemblePlannerAttention({
    now,
    userId,
    correlationId,
    minimumBufferMinutes,
    commitments: commitments.map((c) => {
      const override = retained[c.id];
      if (override && c.kind !== 'block') throw new Error('planner_override_requires_block');
      return { ...c, ...override, stale: c.stale || sourceState !== 'fresh' };
    }),
  });
  const before = new Map(previous?.commitments.map((c) => [c.id, JSON.stringify(c)]));
  const changedIds: string[] = [];
  for (const c of plan.commitments) {
    if (before.get(c.id) !== JSON.stringify(c)) changedIds.push(c.id);
    before.delete(c.id);
  }
  changedIds.push(...before.keys());
  const activeKeys = plan.items.map((item) => item.deduplicationKey).sort();
  const prior = new Set(previous?.activeKeys);
  const active = new Set(activeKeys);
  const fingerprint = await plannerFingerprint([
    userId,
    minimumBufferMinutes,
    sourceState,
    Object.entries(retained).sort(([a], [b]) => a.localeCompare(b)),
    plan.commitments,
    activeKeys,
  ]);
  return {
    snapshot: {
      userId,
      sourceState,
      minimumBufferMinutes,
      overrides: retained,
      commitments: plan.commitments,
      fingerprint,
      activeKeys,
    },
    changedIds: changedIds.sort(),
    materialChange: fingerprint !== previous?.fingerprint,
    confidence:
      sourceState !== 'fresh' || plan.commitments.some((c) => c.stale && !c.completed)
        ? 'degraded'
        : 'normal',
    items: plan.items.filter((item) => !prior.has(item.deduplicationKey)),
    resolveKeys: [...prior].filter((key) => !active.has(key)),
  };
}

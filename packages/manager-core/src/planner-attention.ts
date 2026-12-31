import { z } from 'zod';
import {
  attentionItemSchema,
  managerCodeSchema,
  type AttentionItem,
} from '@ai-operations/contracts';
import { planPersonalDay } from './index';

const id = z.string().uuid();
const time = z
  .string()
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());
const commitment = z
  .strictObject({
    id,
    kind: z.enum(['event', 'block', 'reminder', 'deadline', 'request']),
    title: z.string().trim().min(1).max(500),
    sourceManagerCode: managerCodeSchema,
    startsAt: time.optional(),
    endsAt: time.optional(),
    dueAt: time.optional(),
    expiresAt: time.optional(),
    sourceRunId: id.nullish(),
    sourceConversationId: id.nullish(),
    completed: z.boolean().default(false),
    blocked: z.boolean().default(false),
    stale: z.boolean().default(false),
    importance: z.number().int().min(0).max(4).default(2),
    evidenceReferenceIds: z
      .array(id)
      .max(100)
      .transform((ids) => [...new Set(ids)].sort()),
  })
  .refine((c) =>
    c.kind === 'event' || c.kind === 'block'
      ? Boolean(c.startsAt && c.endsAt && c.startsAt < c.endsAt)
      : !c.startsAt && !c.endsAt,
  )
  .refine((c) => c.kind !== 'deadline' || !!c.dueAt);
export const plannerInputSchema = z.strictObject({
  now: time,
  userId: id,
  correlationId: id,
  minimumBufferMinutes: z.number().int().min(0).max(1440),
  commitments: z.array(commitment).max(10000),
  seenKeys: z.array(z.string()).default([]),
});
type Commitment = z.output<typeof commitment>;

export async function plannerFingerprint(value: unknown) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Only caller-supplied state. A new correlation or evaluation time is not itself a material change. */
export async function assemblePlannerAttention(input: z.input<typeof plannerInputSchema>) {
  const {
    now,
    userId,
    correlationId,
    minimumBufferMinutes,
    commitments: raw,
    seenKeys,
  } = plannerInputSchema.parse(input);
  const indexed = new Map<string, Commitment>();
  for (const c of raw) {
    const previous = indexed.get(c.id);
    if (previous && JSON.stringify(previous) !== JSON.stringify(c))
      throw new Error('planner_source_identity_conflict');
    indexed.set(c.id, c);
  }
  const commitments = [...indexed.values()].sort((a, b) => a.id.localeCompare(b.id));
  const open = commitments.filter((c) => !c.completed && (!c.expiresAt || c.expiresAt > now));
  const buffer = minimumBufferMinutes * 60000;
  const events = open
    .flatMap((c) =>
      c.startsAt && c.endsAt && Date.parse(c.endsAt) + buffer > Date.parse(now)
        ? [{ id: c.id, title: c.title, startsAt: c.startsAt, endsAt: c.endsAt }]
        : [],
    )
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  const plan = planPersonalDay({
    now,
    minimumBufferMinutes,
    events,
    reminders: open
      .filter((c) => !c.startsAt)
      .map((c) => ({
        id: c.id,
        title: c.title,
        completed: c.completed,
        dueAt: c.dueAt ?? null,
        priority: c.importance,
      })),
  });
  const ranks = new Map(plan.rankedReminderIds.map((source, i) => [source, i]));
  // A nested meeting must not hide a longer meeting's end or its required buffer.
  const clashes = new Map<string, string>();
  let longest: (typeof events)[number] | undefined;
  for (const event of events) {
    if (longest && Date.parse(event.startsAt) < Date.parse(longest.endsAt) + buffer)
      clashes.set(event.id, longest.id);
    if (!longest || event.endsAt > longest.endsAt) longest = event;
  }
  // Walk deadlines in time order. The furthest end also covers nested fixed blocks.
  let index = 0;
  longest = undefined;
  const deadlines = open
    .flatMap((c) => (!c.startsAt && c.dueAt && c.dueAt > now ? [{ id: c.id, at: c.dueAt }] : []))
    .sort((a, b) => a.at.localeCompare(b.at));
  for (const deadline of deadlines) {
    while (index < events.length && events[index]!.startsAt < deadline.at) {
      const event = events[index++]!;
      if (!longest || event.endsAt > longest.endsAt) longest = event;
    }
    if (longest && Date.parse(deadline.at) < Date.parse(longest.endsAt) + buffer)
      clashes.set(deadline.id, longest.id);
  }
  const seen = new Set(seenKeys);
  const ranked: { item: AttentionItem; rank: number }[] = [];
  for (const c of open) {
    if (c.endsAt && c.endsAt <= now) continue;
    const deadlineAt = c.dueAt ?? c.startsAt ?? null;
    const minutes = deadlineAt ? (Date.parse(deadlineAt) - Date.parse(now)) / 60000 : Infinity;
    const clash = clashes.get(c.id);
    const reason = c.stale
      ? 'stale_source'
      : c.blocked
        ? 'blocked'
        : clash
          ? 'schedule_conflict'
          : minutes <= 0 && !c.startsAt
            ? 'overdue'
            : minutes > 0 && minutes <= 1440
              ? 'due_soon'
              : c.kind === 'request'
                ? 'request'
                : null;
    if (!reason) continue;
    const priority =
      reason === 'overdue' || (minutes <= 60 && !c.stale)
        ? 0
        : c.blocked || clash
          ? 1
          : c.stale
            ? 2
            : Math.max(1, 4 - c.importance);
    const urgency =
      priority === 0
        ? 'urgent'
        : minutes <= 1440 || c.blocked || clash
          ? 'time_sensitive'
          : 'routine';
    const other = clash ? indexed.get(clash) : undefined;
    const evidenceReferenceIds = [
      ...new Set([...c.evidenceReferenceIds, ...(other?.evidenceReferenceIds ?? [])]),
    ].sort();
    const finding =
      c.title +
      ' - ' +
      (other && !c.stale && !c.blocked
        ? 'overlap or insufficient buffer with ' + other.title
        : reason.replaceAll('_', ' '));
    const action = c.stale
      ? 'Refresh the source before planning.'
      : c.blocked
        ? 'Review the blocker.'
        : clash
          ? 'Review both commitments and allow a buffer.'
          : 'Review the next step and deadline.';
    const hash = await plannerFingerprint([
      userId,
      c,
      reason,
      priority,
      urgency,
      other,
      clash ? minimumBufferMinutes : null,
    ]);
    const deduplicationKey = 'planner:' + c.kind + ':' + c.id + ':' + hash;
    if (seen.has(deduplicationKey)) continue;
    const item = attentionItemSchema.parse({
      contractVersion: 1,
      id: [
        hash.slice(0, 8),
        hash.slice(8, 12),
        '5' + hash.slice(13, 16),
        '8' + hash.slice(17, 20),
        hash.slice(20, 32),
      ].join('-'),
      userId,
      correlationId,
      sourceManagerCode: c.sourceManagerCode,
      itemType: reason,
      finding,
      recommendedCommunication: finding,
      recommendedAction: action,
      priority,
      urgency,
      deadlineAt,
      expiresAt: c.expiresAt ?? c.endsAt ?? null,
      evidenceReferenceIds,
      deduplicationKey,
      acknowledgementRequired: priority === 0,
      status: 'new',
      sourceRunId: c.sourceRunId ?? null,
      sourceConversationId: c.sourceConversationId ?? null,
      createdAt: now,
      acknowledgedAt: null,
      resolvedAt: null,
    });
    ranked.push({ item, rank: ranks.get(c.id) ?? Number.MAX_SAFE_INTEGER });
  }
  ranked.sort(
    (a, b) =>
      a.item.priority - b.item.priority ||
      (a.item.deadlineAt ?? '~').localeCompare(b.item.deadlineAt ?? '~') ||
      a.rank - b.rank ||
      a.item.deduplicationKey.localeCompare(b.item.deduplicationKey),
  );
  return { commitments, items: ranked.map((entry) => entry.item) };
}

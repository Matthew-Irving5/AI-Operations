import { z } from 'zod';

const id = z.uuid();
const time = z.iso.datetime({ offset: true });
const key = z.string().trim().min(1).max(255);
const title = z.string().trim().min(1).max(4000);
const target = z.object({ kind: z.enum(['run', 'report', 'conversation']), id });
const routes = {
  run: '/operations?run=',
  report: '/reports?report=',
  conversation: '/conversations?thread=',
};
const severity = { hard_cap: 0, blocked: 1, failed: 1, approval: 2, stale: 3, healthy: 4 };
const signal = z.object({
  userId: id,
  key,
  title,
  kind: z.enum(['hard_cap', 'blocked', 'failed', 'approval', 'stale', 'healthy']),
  target,
  updatedAt: time.optional(),
});
const job = z.object({
  user_id: id,
  id,
  run_id: id,
  job_type: title,
  held: z.boolean(),
  status: z.string(),
  workflow_runs: z.object({ status: z.string() }),
});
const attention = z.preprocess(
  (row) => {
    if (!row || typeof row !== 'object' || !('user_id' in row)) return row;
    const r = row as Record<string, unknown>;
    return {
      userId: r.user_id,
      deduplicationKey: r.deduplication_key,
      finding: r.finding,
      priority: r.priority,
      status: r.status,
      deadlineAt: r.deadline_at,
      expiresAt: r.expires_at,
      sourceRunId: r.source_run_id,
      sourceConversationId: r.source_conversation_id,
      recommendedAction: r.recommended_action,
      acknowledgedAt: r.acknowledged_at,
    };
  },
  z.object({
    userId: id,
    deduplicationKey: key,
    finding: title,
    priority: z.number().int().min(0).max(4),
    status: z.enum([
      'new',
      'queued_for_planner',
      'incorporated',
      'sent_immediately',
      'dismissed',
      'expired',
      'resolved',
    ]),
    deadlineAt: time.nullable(),
    expiresAt: time.nullable(),
    sourceRunId: id.nullable(),
    sourceConversationId: id.nullable(),
    recommendedAction: z.string().nullable().optional(),
    acknowledgedAt: time.nullish(),
  }),
);
type Item = {
  key: string;
  title: string;
  kind: string;
  priority: number;
  href: string;
  deadlineAt: string | null;
  action: string | null;
};
type Input = {
  userId: string;
  now: string;
  signals: readonly unknown[] | null;
  attention: readonly unknown[] | null;
  planner: readonly unknown[] | null;
  jobs?: readonly unknown[] | null;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
};
async function digest(value: unknown) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Persist only opaque fingerprints. A partial read must never erase a complete visit.
export async function overviewAttention(input: Input) {
  const userId = id.parse(input.userId);
  const now = Date.parse(time.parse(input.now));
  const candidates: Item[] = [];
  let partial = [input.jobs, input.signals, input.attention, input.planner].includes(null);
  for (const raw of input.signals ?? []) {
    const parsed = signal.safeParse(raw);
    if (!parsed.success) {
      partial = true;
      continue;
    }
    const s = parsed.data;
    if (s.userId !== userId || s.kind === 'healthy') continue;
    candidates.push({
      key: s.key,
      title: s.title,
      kind: s.kind,
      priority: severity[s.kind],
      href: routes[s.target.kind] + s.target.id,
      deadlineAt: null,
      action: null,
    });
  }
  for (const raw of input.jobs ?? []) {
    const parsed = job.safeParse(raw);
    if (!parsed.success) {
      partial = true;
      continue;
    }
    const j = parsed.data;
    if (j.user_id !== userId || ['cancelled', 'succeeded'].includes(j.status)) continue;
    const kind =
      j.status === 'dead_letter' || j.workflow_runs.status === 'failed'
        ? 'failed'
        : j.held || j.workflow_runs.status === 'waiting_for_dependency'
          ? 'blocked'
          : null;
    if (kind)
      candidates.push({
        key: 'job:' + j.id,
        kind,
        title: j.job_type,
        priority: severity[kind],
        href: routes.run + j.run_id,
        deadlineAt: null,
        action: null,
      });
  }
  for (const raw of [...(input.attention ?? []), ...(input.planner ?? [])]) {
    const parsed = attention.safeParse(raw);
    if (!parsed.success) {
      partial = true;
      continue;
    }
    const a = parsed.data;
    if (
      a.userId !== userId ||
      a.acknowledgedAt ||
      ['dismissed', 'expired', 'resolved', 'incorporated'].includes(a.status) ||
      (a.expiresAt && Date.parse(a.expiresAt) <= now)
    )
      continue;
    const href = a.sourceRunId
      ? routes.run + a.sourceRunId
      : a.sourceConversationId
        ? routes.conversation + a.sourceConversationId
        : null;
    if (!href) {
      partial = true;
      continue;
    }
    candidates.push({
      key: a.deduplicationKey,
      kind: 'attention',
      title: a.finding,
      priority: a.priority,
      href,
      deadlineAt: a.deadlineAt ? new Date(a.deadlineAt).toISOString() : null,
      action: a.recommendedAction ?? null,
    });
  }
  candidates.sort(
    (a, b) =>
      a.priority - b.priority ||
      (a.deadlineAt ?? '~').localeCompare(b.deadlineAt ?? '~') ||
      a.key.localeCompare(b.key) ||
      JSON.stringify(a).localeCompare(JSON.stringify(b)),
  );
  const unique = new Map<string, Item>();
  for (const item of candidates) if (!unique.has(item.key)) unique.set(item.key, item);
  const storageKey = 'overview:v1:' + (await digest(userId));
  const hashes = await Promise.all([...unique.values()].map(digest));
  let previous = new Set<string>();
  try {
    const saved = input.storage.getItem(storageKey);
    if (saved)
      previous = new Set(z.array(z.string().regex(/^[a-f0-9]{64}$/)).parse(JSON.parse(saved)));
  } catch {
    previous.clear();
  }
  const items = [...unique.values()].map((item, i) => ({
    ...item,
    changed: !previous.has(hashes[i]!),
  }));
  return {
    items,
    partial,
    saveVisit() {
      if (partial) return false;
      try {
        input.storage.setItem(storageKey, JSON.stringify(hashes));
        return true;
      } catch {
        return false;
      }
    },
  };
}

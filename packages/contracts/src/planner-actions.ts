import { z } from 'zod';
import {
  canonicalActionPolicyInputSchema,
  evaluateCanonicalActionPolicy,
} from './action-policy.ts';

const key = z.string().trim().min(1).max(512);
const time = z.string().datetime({ offset: true });
const span = { startsAt: time, endsAt: time };
type Span = { startsAt: string; endsAt: string };
const ordered = (v: Span) => Date.parse(v.startsAt) < Date.parse(v.endsAt);
const event = z.strictObject({ title: key, ...span }).refine(ordered);
const task = z.strictObject({ title: key, dueAt: time.nullable(), completed: z.boolean() });
const base = {
  reversesReceiptId: z.uuid().optional(),
  requestId: z.string().uuid(),
  idempotencyKey: z.string().trim().min(8).max(255),
  timezone: z.literal('Europe/London'),
  resourceId: key,
  providerObjectId: key,
};
export const plannerActionSchema = z.discriminatedUnion('operation', [
  z.strictObject({
    ...base,
    operation: z.literal('google_calendar_event_create'),
    providerObjectId: z.null(),
    before: z.null(),
    after: event,
  }),
  z.strictObject({
    ...base,
    operation: z.literal('google_calendar_event_update'),
    before: event,
    after: event,
  }),
  z.strictObject({
    ...base,
    operation: z.literal('google_calendar_event_delete'),
    before: event,
    after: z.null(),
  }),
  z.strictObject({
    ...base,
    operation: z.literal('google_task_create'),
    providerObjectId: z.null(),
    before: z.null(),
    after: task.extend({ completed: z.literal(false) }),
  }),
  z.strictObject({
    ...base,
    operation: z.literal('google_task_update'),
    before: task,
    after: task,
  }),
  z.strictObject({
    ...base,
    operation: z.literal('google_task_complete'),
    before: task.extend({ completed: z.literal(false) }),
    after: task.extend({ completed: z.literal(true) }),
  }),
  z.strictObject({
    ...base,
    operation: z.literal('google_task_delete'),
    before: task,
    after: z.null(),
  }),
]);
export type PlannerAction = z.infer<typeof plannerActionSchema>;

const contextSchema = z.strictObject({
  policy: canonicalActionPolicyInputSchema,
  approvedAction: plannerActionSchema,
  inverseSnapshot: z.record(z.string(), z.unknown()).nullish(),
  now: time,
  approvalExpiresAt: time,
  selectedCalendarIds: z.array(key),
  selectedTaskListIds: z.array(key),
  minimumBufferMinutes: z.number().int().min(0).max(1440),
  events: z
    .array(z.strictObject({ resourceId: key, providerObjectId: key, ...span }).refine(ordered))
    .max(10000),
});

export function plannerIntervalsConflict(a: Span, b: Span, bufferMinutes: number) {
  const buffer = bufferMinutes * 60000;
  return (
    Date.parse(a.startsAt) < Date.parse(b.endsAt) + buffer &&
    Date.parse(b.startsAt) < Date.parse(a.endsAt) + buffer
  );
}

// Load approval, selection and clock from trusted state, never from the proposal.
export function validatePlannerAction(value: unknown, trusted: unknown): PlannerAction {
  const action = plannerActionSchema.parse(value);
  const context = contextSchema.parse(trusted);
  const { policy, approvedAction, now, approvalExpiresAt } = context;
  if (
    policy.actionType !== action.operation ||
    evaluateCanonicalActionPolicy(policy).decision !== 'allow'
  )
    throw new Error('planner_policy_denied');
  if (
    policy.approvalState !== 'approved' ||
    Date.parse(approvalExpiresAt) <= Date.parse(now) ||
    JSON.stringify(approvedAction) !== JSON.stringify(action)
  )
    throw new Error('planner_approval_invalid');
  if (
    (action.reversesReceiptId !== undefined ||
      policy.riskClass === 'high' ||
      policy.riskClass === 'critical' ||
      action.operation.endsWith('_delete')) &&
    (policy.channel !== 'web_chat' || !policy.freshAal2)
  )
    throw new Error('planner_fresh_web_aal2_required');
  if (action.reversesReceiptId) {
    if (!context.inverseSnapshot) throw new Error('planner_inverse_unavailable');
    const inverse = plannerActionSchema.parse({
      ...context.inverseSnapshot,
      requestId: action.requestId,
      idempotencyKey: action.idempotencyKey,
      timezone: action.timezone,
    });
    if (JSON.stringify(inverse) !== JSON.stringify(action))
      throw new Error('planner_inverse_mismatch');
  }
  const selected = action.operation.startsWith('google_calendar_')
    ? context.selectedCalendarIds
    : context.selectedTaskListIds;
  if (!selected.includes(action.resourceId)) throw new Error('planner_resource_not_selected');
  if (
    action.operation === 'google_task_complete' &&
    (action.before.title !== action.after.title || action.before.dueAt !== action.after.dueAt)
  )
    throw new Error('planner_complete_only');
  if (
    action.operation === 'google_task_update' &&
    action.before.completed !== action.after.completed
  )
    throw new Error('planner_completion_requires_distinct_action');
  if (
    action.operation === 'google_calendar_event_create' ||
    action.operation === 'google_calendar_event_update'
  ) {
    for (const existing of context.events) {
      if (
        existing.resourceId === action.resourceId &&
        existing.providerObjectId === action.providerObjectId
      )
        continue;
      if (plannerIntervalsConflict(action.after, existing, context.minimumBufferMinutes))
        throw new Error('planner_calendar_conflict');
    }
  }
  return action;
}

// Constraints describe the requested effect. They never confer approval or execution authority.
export const schedulingHandoffSchema = z
  .strictObject({
    kind: z.literal('planner_schedule_v1'),
    constraints: plannerActionSchema,
  })
  .refine(({ constraints }) =>
    constraints.reversesReceiptId
      ? constraints.operation === 'google_calendar_event_update' ||
        constraints.operation === 'google_task_update'
      : !constraints.operation.endsWith('_delete'),
  );

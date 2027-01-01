import { describe, expect, it } from 'vitest';
import { validatePlannerAction } from './planner-actions';

const event = {
  title: 'Focus',
  startsAt: '2026-12-29T23:30:00+00:00',
  endsAt: '2026-12-30T00:30:00+00:00',
};
const task = { title: 'Review', dueAt: '2026-12-30T09:00:00+00:00', completed: false };
const id = '00000000-0000-4000-8000-000000000001';
const makeAction = (operation: string, before: unknown, after: unknown, create = false) => ({
  requestId: id,
  idempotencyKey: 'planner-test-key',
  timezone: 'Europe/London',
  resourceId: 'r',
  providerObjectId: create ? null : 'obj',
  operation,
  before,
  after,
});
const context = (action: ReturnType<typeof makeAction>) => ({
  policy: {
    contractVersion: 1,
    actionType: action.operation,
    managerCode: 'personal',
    capabilities: [action.operation.includes('calendar') ? 'calendar_write' : 'reminder_write'],
    permissions: ['write', 'execute'],
    riskClass: 'high',
    authority: 'agent_proposal',
    approvalState: 'approved',
    channel: 'web_chat',
    preauthorisedActions: [],
    gmailAuthorityVerified: false,
    gmailAllowedActions: [],
    freshAal2: true,
  },
  selectedCalendarIds: ['r'],
  selectedTaskListIds: ['r'],
  minimumBufferMinutes: 10,
  events: [],
  approvedAction: action,
  now: '2026-12-29T08:00:00Z',
  approvalExpiresAt: '2026-12-29T09:00:00Z',
});

describe('planner action validation', () => {
  it.each([
    makeAction('google_calendar_event_create', null, event, true),
    makeAction('google_calendar_event_update', event, { ...event, title: 'Updated' }),
    makeAction('google_calendar_event_delete', event, null),
    makeAction('google_task_create', null, task, true),
    makeAction('google_task_update', task, { ...task, title: 'Updated' }),
    makeAction('google_task_complete', task, { ...task, completed: true }),
    makeAction('google_task_delete', task, null),
  ])('accepts approved typed $operation', (action) => {
    expect(() => validatePlannerAction(action, context(action))).not.toThrow();
  });

  it('rejects overlap, insufficient buffer and invalid intervals', () => {
    const action = makeAction('google_calendar_event_create', null, event, true);
    const ctx = context(action);
    const existing = {
      resourceId: 'r',
      providerObjectId: 'other',
      startsAt: '2026-12-29T23:45:00Z',
      endsAt: '2026-12-30T00:15:00Z',
    };
    expect(() => validatePlannerAction(action, { ...ctx, events: [existing] })).toThrow();
    const near = { ...existing, startsAt: '2026-12-30T00:35:00Z', endsAt: '2026-12-30T01:00:00Z' };
    expect(() => validatePlannerAction(action, { ...ctx, events: [near] })).toThrow();
    const invalid = makeAction(
      'google_calendar_event_create',
      null,
      { ...event, endsAt: event.startsAt },
      true,
    );
    expect(() => validatePlannerAction(invalid, context(invalid))).toThrow();
  });

  it('rejects unselected resources, changed approvals, expiry and missing fresh MFA', () => {
    const action = makeAction('google_task_create', null, task, true);
    const ctx = context(action);
    expect(() =>
      validatePlannerAction(action, { ...ctx, selectedTaskListIds: ['other'] }),
    ).toThrow();
    expect(() =>
      validatePlannerAction(action, { ...ctx, approvedAction: { ...action, resourceId: 'other' } }),
    ).toThrow();
    expect(() =>
      validatePlannerAction(action, { ...ctx, approvalExpiresAt: '2026-12-29T07:00:00Z' }),
    ).toThrow();
    expect(() =>
      validatePlannerAction(action, { ...ctx, policy: { ...ctx.policy, freshAal2: false } }),
    ).toThrow();
  });
});

it('cannot use completion to smuggle edits or submit an unapproved proposal', () => {
  const edit = makeAction('google_task_complete', task, {
    ...task,
    completed: true,
    title: 'Unapproved edit',
  });
  expect(() => validatePlannerAction(edit, context(edit))).toThrow('planner_complete_only');
  const action = makeAction('google_calendar_event_update', event, { ...event, title: 'New' });
  const ctx = context(action);
  expect(() =>
    validatePlannerAction(action, { ...ctx, policy: { ...ctx.policy, approvalState: 'pending' } }),
  ).toThrow('planner_policy_denied');
  const self = {
    resourceId: action.resourceId,
    providerObjectId: action.providerObjectId,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
  };
  expect(() => validatePlannerAction(action, { ...ctx, events: [self] })).not.toThrow();
  expect(() =>
    validatePlannerAction(action, { ...ctx, events: [{ ...self, resourceId: 'other' }] }),
  ).toThrow('planner_calendar_conflict');
});

it('binds compensating changes to the exact original receipt and fresh web approval', () => {
  const inverse = { ...makeAction('google_task_delete', task, null), reversesReceiptId: id };
  const ctx = { ...context(inverse), inverseSnapshot: inverse };
  expect(validatePlannerAction(inverse, ctx)).toEqual(inverse);
  expect(() => validatePlannerAction(inverse, context(inverse))).toThrow(
    'planner_inverse_unavailable',
  );
  expect(() =>
    validatePlannerAction(inverse, {
      ...ctx,
      inverseSnapshot: { ...inverse, providerObjectId: 'other' },
    }),
  ).toThrow('planner_inverse_mismatch');
  expect(() =>
    validatePlannerAction(inverse, { ...ctx, policy: { ...ctx.policy, freshAal2: false } }),
  ).toThrow();
});

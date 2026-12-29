import { describe, expect, it } from 'vitest';
import {
  canonicalActionTypeSchema,
  canonicalActionPolicyDecisionSchema,
  canonicalActionPolicyInputSchema,
  canonicalActionStateSchema,
  evaluateCanonicalActionPolicy,
  canTransitionCanonicalAction,
  type CanonicalActionPolicyInput,
} from './action-policy.ts';

describe('canonical action types', () => {
  const supported = [
    'google_calendar_event_create',
    'google_calendar_event_update',
    'google_calendar_event_delete',
    'google_task_create',
    'google_task_update',
    'google_task_complete',
    'google_task_delete',
    'local_worker_manifest_mutation',
    'review_prompt_promotion',
  ];

  it('exposes only the nine supported actions', () => {
    expect(new Set(canonicalActionTypeSchema.options)).toEqual(new Set(supported));
  });

  it.each(supported)('accepts %s unchanged', (action) => {
    expect(canonicalActionTypeSchema.parse(action)).toBe(action);
  });

  it.each([
    'financial_transaction_execute',
    'investment_execution',
    'travel_booking_execute',
    'product_purchase_execute',
    'unsupported_professional_outreach',
    '',
    '   ',
    'unknown',
    'google_calendar_event_complete',
    'google_task_create ',
  ])('rejects %j', (action) => {
    expect(canonicalActionTypeSchema.safeParse(action).success).toBe(false);
  });
});

const base = {
  contractVersion: 1,
  actionType: 'google_task_create',
  managerCode: 'personal',
  capabilities: ['reminder_write'],
  permissions: ['write', 'execute'],
  riskClass: 'low',
  authority: 'verified_user',
  approvalState: 'not_required',
  channel: 'web_chat',
  preauthorisedActions: [],
  gmailAuthorityVerified: false,
  gmailAllowedActions: [],
  freshAal2: false,
} satisfies CanonicalActionPolicyInput;
function check(fields: Record<string, unknown>, decision: string, reason: string) {
  const result = evaluateCanonicalActionPolicy({ ...base, ...fields });
  expect(canonicalActionPolicyDecisionSchema.parse(JSON.parse(JSON.stringify(result)))).toEqual({
    contractVersion: 1,
    decision,
    reason,
  });
}
const cases = [
  ['google_task_create', 'personal', 'reminder_write', 'low'],
  ['google_task_complete', 'personal', 'reminder_write', 'low'],
  ['google_task_update', 'personal', 'reminder_write', 'medium'],
  ['google_task_delete', 'personal', 'reminder_write', 'high'],
  ['google_calendar_event_create', 'personal', 'calendar_write', 'medium'],
  ['google_calendar_event_update', 'personal', 'calendar_write', 'medium'],
  ['google_calendar_event_delete', 'personal', 'calendar_write', 'high'],
  ['local_worker_manifest_mutation', 'digital_estate', 'windows_worker_mutation', 'critical'],
  ['review_prompt_promotion', 'systems', 'prompt_model_config', 'high'],
] as const;
it.each(cases)(
  'enforces the authority matrix for %s',
  (actionType, managerCode, capability, riskClass) => {
    const row = { actionType, managerCode, capabilities: [capability], riskClass, freshAal2: true };
    check(row, 'allow', 'authorised');
    check({ ...row, managerCode: 'career' }, 'deny', 'wrong_manager');
    check({ ...row, capabilities: [] }, 'deny', 'missing_capability');
    check({ ...row, permissions: ['write'] }, 'deny', 'missing_permission');
    if (managerCode !== 'digital_estate')
      check({ ...row, permissions: ['execute'] }, 'deny', 'missing_permission');
    else check({ ...row, permissions: ['execute'] }, 'allow', 'authorised');
    if (riskClass !== 'low')
      check(
        {
          ...row,
          riskClass: ({ medium: 'low', high: 'medium', critical: 'high' } as const)[riskClass],
        },
        'deny',
        'risk_too_low',
      );
    const standing = { ...row, authority: 'standing_policy', preauthorisedActions: [actionType] };
    if (riskClass === 'low') check(standing, 'allow', 'authorised');
    else check(standing, 'deny', 'standing_policy_disallowed');
    if (managerCode !== 'personal') {
      check({ ...row, freshAal2: false }, 'reauth_required', 'fresh_aal2_required');
      check(
        {
          ...row,
          channel: 'gmail',
          gmailAuthorityVerified: true,
          gmailAllowedActions: [actionType],
        },
        'deny',
        'invalid_authority',
      );
    }
  },
);
it('requires explicit narrow preauthorisation', () => {
  for (const patch of [
    {},
    { preauthorisedActions: ['google_task_complete'] },
    { preauthorisedActions: ['google_task_create'], riskClass: 'high' },
  ])
    check({ authority: 'standing_policy', ...patch }, 'deny', 'standing_policy_disallowed');
});
it('does not equate transport or internal traffic with user authority', () => {
  check({ channel: 'internal' }, 'deny', 'invalid_authority');
  const gmail = {
    channel: 'gmail',
    gmailAuthorityVerified: true,
    gmailAllowedActions: [base.actionType],
  };
  check(gmail, 'allow', 'authorised');
  check({ ...gmail, gmailAuthorityVerified: false }, 'deny', 'gmail_not_authorised');
  check({ ...gmail, gmailAllowedActions: ['google_task_update'] }, 'deny', 'gmail_not_authorised');
  check({ ...gmail, authority: 'agent_proposal' }, 'deny', 'gmail_not_authorised');
});
it('distinguishes approval from reauthentication', () => {
  const proposal = { authority: 'agent_proposal' };
  for (const approvalState of ['pending', 'not_required'])
    check({ ...proposal, approvalState }, 'approval_required', 'agent_approval_required');
  for (const approvalState of ['expired', 'invalidated', 'rejected'])
    check({ ...proposal, approvalState }, 'deny', 'approval_invalid');
  check({ ...proposal, approvalState: 'approved' }, 'allow', 'authorised');
  check(
    {
      ...proposal,
      approvalState: 'approved',
      managerCode: 'systems',
      riskClass: 'high',
      capabilities: ['prompt_model_config'],
      actionType: 'review_prompt_promotion',
    },
    'reauth_required',
    'fresh_aal2_required',
  );
});
it('rejects duplicate and unrecognised authority facts', () => {
  for (const patch of [
    { contractVersion: 2 },
    { capabilities: ['reminder_write', 'reminder_write'] },
    { permissions: ['execute', 'execute'] },
    { adapter: 'exec' },
    { actionType: 'unknown' },
    { actionType: 'financial_transaction_execute' },
  ]) {
    expect(canonicalActionPolicyInputSchema.safeParse({ ...base, ...patch }).success).toBe(false);
    check(patch, 'deny', 'invalid_input');
  }
});
it('never resurrects a terminal state or rewrites a recorded outcome', () => {
  for (const state of ['rejected', 'cancelled', 'expired', 'reversed', 'closed'] as const) {
    for (const target of canonicalActionStateSchema.options)
      expect(canTransitionCanonicalAction(state, target)).toBe(false);
  }
  for (const state of ['failed', 'partial_success', 'succeeded', 'reversible'] as const) {
    const next = canonicalActionStateSchema.options.filter((target) =>
      canTransitionCanonicalAction(state, target),
    );
    expect(next).toEqual(
      state === 'succeeded'
        ? ['reversible', 'closed']
        : state === 'reversible'
          ? ['reversed', 'closed']
          : ['closed'],
    );
  }
});

it('requires approval before an agent moves an external calendar commitment', () => {
  const proposal = {
    ...base,
    actionType: 'google_calendar_event_update',
    managerCode: 'personal',
    capabilities: ['calendar_write'],
    riskClass: 'medium',
    authority: 'agent_proposal',
    approvalState: 'pending',
  };
  expect(evaluateCanonicalActionPolicy(proposal)).toEqual({
    contractVersion: 1,
    decision: 'approval_required',
    reason: 'agent_approval_required',
  });
  expect(
    evaluateCanonicalActionPolicy({
      ...proposal,
      authority: 'standing_policy',
      approvalState: 'not_required',
      preauthorisedActions: ['google_calendar_event_update'],
    }),
  ).toEqual({ contractVersion: 1, decision: 'deny', reason: 'standing_policy_disallowed' });
  expect(evaluateCanonicalActionPolicy({ ...proposal, approvalState: 'approved' })).toEqual({
    contractVersion: 1,
    decision: 'allow',
    reason: 'authorised',
  });
});

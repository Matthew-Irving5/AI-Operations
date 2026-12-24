import {
  managerCapabilityCodeSchema,
  managerCodeSchema,
  managerPermissionSchema,
  managerRiskClassSchema,
  type ManagerCode,
  type ManagerCapabilityCode,
  type ManagerRiskClass,
} from './agents.ts';
import { conversationChannelSchema } from './conversations.ts';
import {
  actionProposalStatusSchema,
  approvalStateSchema,
  executionAuthoritySchema,
} from './execution.ts';
import { z } from 'zod';

export const canonicalActionTypeSchema = z.enum([
  'google_calendar_event_create',
  'google_calendar_event_update',
  'google_calendar_event_delete',
  'google_task_create',
  'google_task_update',
  'google_task_complete',
  'google_task_delete',
  'local_worker_manifest_mutation',
  'review_prompt_promotion',
]);

export type CanonicalActionType = z.infer<typeof canonicalActionTypeSchema>;

export const canonicalActionStateSchema = z.enum([
  ...actionProposalStatusSchema.options,
  'partial_success',
  'reversible',
  'reversed',
  'closed',
]);
export type CanonicalActionState = z.infer<typeof canonicalActionStateSchema>;

const transitions: Record<CanonicalActionState, readonly CanonicalActionState[]> = {
  proposed: ['awaiting_approval', 'approved', 'rejected', 'cancelled', 'expired'],
  awaiting_approval: ['approved', 'rejected', 'cancelled', 'expired'],
  approved: ['queued', 'cancelled', 'expired'],
  queued: ['running', 'cancelled', 'expired', 'failed'],
  running: ['waiting_for_dependency', 'succeeded', 'failed', 'partial_success', 'cancelled'],
  waiting_for_dependency: ['queued', 'failed', 'cancelled', 'expired'],
  succeeded: ['reversible', 'closed'],
  reversible: ['reversed', 'closed'],
  failed: ['closed'],
  partial_success: ['closed'],
  rejected: [],
  cancelled: [],
  expired: [],
  reversed: [],
  closed: [],
};

export function canTransitionCanonicalAction(
  from: CanonicalActionState,
  to: CanonicalActionState,
): boolean {
  return Object.hasOwn(transitions, from) && transitions[from].includes(to);
}

const calendar = { manager: 'personal', capability: 'calendar_write', risk: 'medium' } as const;
const task = { manager: 'personal', capability: 'reminder_write', risk: 'low' } as const;
const requirements = {
  google_calendar_event_create: calendar,
  google_calendar_event_update: calendar,
  google_calendar_event_delete: { ...calendar, risk: 'high' },
  google_task_create: task,
  google_task_complete: task,
  google_task_update: { ...task, risk: 'medium' },
  google_task_delete: { ...task, risk: 'high' },
  local_worker_manifest_mutation: {
    manager: 'digital_estate',
    capability: 'windows_worker_mutation',
    risk: 'critical',
  },
  review_prompt_promotion: { manager: 'systems', capability: 'prompt_model_config', risk: 'high' },
} as const satisfies Record<
  CanonicalActionType,
  { manager: ManagerCode; capability: ManagerCapabilityCode; risk: ManagerRiskClass }
>;

const unique = (values: string[]) => new Set(values).size === values.length;
// Supply trusted authorization facts from the controlling service, never proposal fields.
export const canonicalActionPolicyInputSchema = z.strictObject({
  contractVersion: z.literal(1),
  actionType: canonicalActionTypeSchema,
  managerCode: managerCodeSchema,
  capabilities: z.array(managerCapabilityCodeSchema).refine(unique),
  permissions: z.array(managerPermissionSchema).refine(unique),
  riskClass: managerRiskClassSchema,
  authority: executionAuthoritySchema,
  approvalState: approvalStateSchema,
  channel: conversationChannelSchema,
  preauthorisedActions: z.array(canonicalActionTypeSchema).refine(unique),
  gmailAuthorityVerified: z.boolean(),
  gmailAllowedActions: z.array(canonicalActionTypeSchema).refine(unique),
  freshAal2: z.boolean(),
});
export type CanonicalActionPolicyInput = z.infer<typeof canonicalActionPolicyInputSchema>;
export const canonicalActionPolicyDecisionSchema = z.discriminatedUnion('decision', [
  z.strictObject({
    contractVersion: z.literal(1),
    decision: z.literal('deny'),
    reason: z.enum([
      'invalid_input',
      'wrong_manager',
      'missing_capability',
      'missing_permission',
      'risk_too_low',
      'invalid_authority',
      'approval_invalid',
      'standing_policy_disallowed',
      'gmail_not_authorised',
    ]),
  }),
  z.strictObject({
    contractVersion: z.literal(1),
    decision: z.literal('approval_required'),
    reason: z.literal('agent_approval_required'),
  }),
  z.strictObject({
    contractVersion: z.literal(1),
    decision: z.literal('reauth_required'),
    reason: z.literal('fresh_aal2_required'),
  }),
  z.strictObject({
    contractVersion: z.literal(1),
    decision: z.literal('allow'),
    reason: z.literal('authorised'),
  }),
]);
export type CanonicalActionPolicyDecision = z.infer<typeof canonicalActionPolicyDecisionSchema>;
type Denial = Extract<CanonicalActionPolicyDecision, { decision: 'deny' }>;
const deny = (reason: Denial['reason']): Denial => ({
  contractVersion: 1,
  decision: 'deny',
  reason,
});

export function evaluateCanonicalActionPolicy(value: unknown): CanonicalActionPolicyDecision {
  const parsed = canonicalActionPolicyInputSchema.safeParse(value);
  if (!parsed.success) return deny('invalid_input');
  const input = parsed.data;
  const { actionType, authority, approvalState, permissions, channel, riskClass } = input;
  const rule = requirements[actionType];
  if (input.managerCode !== rule.manager) return deny('wrong_manager');
  if (!input.capabilities.includes(rule.capability)) return deny('missing_capability');
  if (
    !permissions.includes('execute') ||
    (actionType !== 'local_worker_manifest_mutation' && !permissions.includes('write'))
  )
    return deny('missing_permission');
  const risks = managerRiskClassSchema.options;
  if (risks.indexOf(riskClass) < risks.indexOf(rule.risk)) return deny('risk_too_low');
  if (
    channel === 'gmail' &&
    (!input.gmailAuthorityVerified ||
      !input.gmailAllowedActions.includes(actionType) ||
      authority !== 'verified_user')
  )
    return deny('gmail_not_authorised');
  if (channel === 'internal' && authority === 'verified_user') return deny('invalid_authority');
  if (
    ['rejected', 'expired', 'invalidated'].includes(approvalState) ||
    (authority !== 'agent_proposal' && approvalState === 'pending')
  )
    return deny('approval_invalid');
  if (
    authority === 'standing_policy' &&
    (!(actionType === 'google_task_create' || actionType === 'google_task_complete') ||
      riskClass !== 'low' ||
      !input.preauthorisedActions.includes(actionType))
  )
    return deny('standing_policy_disallowed');
  if (authority === 'agent_proposal' && approvalState !== 'approved')
    return { contractVersion: 1, decision: 'approval_required', reason: 'agent_approval_required' };
  if (actionType === 'local_worker_manifest_mutation' || actionType === 'review_prompt_promotion') {
    if (channel !== 'web_chat') return deny('invalid_authority');
    if (!input.freshAal2)
      return { contractVersion: 1, decision: 'reauth_required', reason: 'fresh_aal2_required' };
  }
  return { contractVersion: 1, decision: 'allow', reason: 'authorised' };
}

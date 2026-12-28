import { z } from 'zod';
import {
  executionRequestSchema,
  executionReceiptSchema,
  canonicalActionTypeSchema,
  canonicalActionPolicyInputSchema,
  evaluateCanonicalActionPolicy,
  managerCapabilityCodeSchema,
  managerPermissionSchema,
  conversationChannelSchema,
  type ExecutionRequest,
} from '@ai-operations/contracts';

export type ActionRpc = (
  name:
    | 'load_canonical_action_execution_request'
    | 'lookup_canonical_action_execution'
    | 'record_canonical_action_policy_decision'
    | 'claim_canonical_action_execution'
    | 'complete_canonical_action_execution',
  args: Record<string, unknown>,
) => Promise<unknown>;
const identitySchema = z.strictObject({
  userId: z.uuid(),
  requestId: z.uuid(),
  correlationId: z.uuid(),
  idempotencyKey: z.string().min(8).max(255),
  channel: conversationChannelSchema,
});
const contextSchema = z.object({
  executionRequest: executionRequestSchema,
  request: z.object({
    actionType: canonicalActionTypeSchema,
    executionMode: z.literal('execute'),
    channel: conversationChannelSchema,
    riskClass: canonicalActionPolicyInputSchema.shape.riskClass,
    approvalState: canonicalActionPolicyInputSchema.shape.approvalState,
  }),
  capabilities: z.array(
    z.object({
      capabilityCode: managerCapabilityCodeSchema,
      permissions: z.array(managerPermissionSchema),
    }),
  ),
  freshWebAal2: z.boolean(),
  standingPolicyPreauthorized: z.boolean().nullable(),
});
const outcome = z.object({
  kind: z.enum(['conflict', 'in_progress', 'missing', 'replay', 'persisted']),
  receipt: z.unknown().optional(),
});
const claimed = z.strictObject({
  kind: z.literal('claimed'),
  claimToken: z.uuid(),
  attempt: z.number().int().positive(),
});
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, v]) => JSON.stringify(key) + ':' + canonical(v))
        .join(',') +
      '}'
    );
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return JSON.stringify(value);
  throw new Error('invalid_action_payload');
}
async function fingerprint(r: ExecutionRequest, channel: string) {
  const body = canonical([
    r.userId,
    r.id,
    r.actionId,
    r.approvalId,
    r.sourceMessageId,
    r.conversationId,
    r.workflowRunId,
    r.correlationId,
    r.idempotencyKey,
    r.commandType,
    r.commandVersion,
    r.typedParameters,
    r.interpretingManagerCode,
    r.requiredCapability,
    r.authority,
    channel,
    r.targetType,
    r.targetReference,
    r.intent,
    r.scope,
    r.mechanism,
  ]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  return (
    'sha256:' +
    Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
  );
}
function readReceipt(
  raw: unknown,
  r: ExecutionRequest,
  hash: string,
  channel: string,
  attempt?: number,
) {
  const row = z
    .object({
      requestFingerprint: z.literal(hash),
      attempt: z.number().int().positive(),
      policyDecision: z.literal('allow'),
      actionType: z.literal(r.commandType),
      authority: z.literal(r.authority),
      channel: conversationChannelSchema,
      policyReason: z.literal('authorised'),
    })
    .passthrough()
    .parse(raw);
  const receipt = executionReceiptSchema.parse(
    Object.fromEntries(Object.keys(executionReceiptSchema.shape).map((key) => [key, row[key]])),
  );
  if (
    row.channel !== channel ||
    (attempt !== undefined && row.attempt !== attempt) ||
    receipt.userId !== r.userId ||
    receipt.executionRequestId !== r.id ||
    receipt.actionId !== r.actionId ||
    receipt.idempotencyKey !== r.idempotencyKey ||
    receipt.correlationId !== r.correlationId
  )
    throw new Error('action_receipt_identity_mismatch');
  return receipt;
}
export function createActionExecutionStore(rpc: ActionRpc) {
  // No caller-supplied token or policy can replace a claim from this store.
  let active:
    | {
        request: ExecutionRequest;
        args: Record<string, unknown>;
        hash: string;
        channel: string;
        claim?: z.infer<typeof claimed>;
      }
    | undefined;
  const steps = {
    async prepare(identity: unknown) {
      if (active) throw new Error('action_already_prepared');
      active = undefined;
      const who = identitySchema.parse(identity);
      const ctx = contextSchema.parse(
        await rpc('load_canonical_action_execution_request', {
          p_execution_request_id: who.requestId,
        }),
      );
      const r = ctx.executionRequest;
      if (
        r.id !== who.requestId ||
        r.userId !== who.userId ||
        r.correlationId !== who.correlationId ||
        r.idempotencyKey !== who.idempotencyKey ||
        ctx.request.channel !== who.channel ||
        r.commandType !== ctx.request.actionType
      )
        return { kind: 'conflict' } as const;
      const capability = ctx.capabilities.find((c) => c.capabilityCode === r.requiredCapability);
      const policy = evaluateCanonicalActionPolicy({
        contractVersion: 1,
        actionType: r.commandType,
        managerCode: r.interpretingManagerCode,
        capabilities: capability ? [r.requiredCapability] : [],
        permissions: capability?.permissions ?? [],
        riskClass: ctx.request.riskClass,
        authority: r.authority,
        approvalState: ctx.request.approvalState,
        channel: who.channel,
        preauthorisedActions: ctx.standingPolicyPreauthorized ? [r.commandType] : [],
        gmailAuthorityVerified: false,
        gmailAllowedActions: [],
        freshAal2: ctx.freshWebAal2,
      });
      const hash = await fingerprint(r, who.channel);
      const args = {
        p_user_id: r.userId,
        p_execution_request_id: r.id,
        p_idempotency_key: r.idempotencyKey,
        p_request_fingerprint: hash,
      };
      const known = outcome.parse(await rpc('lookup_canonical_action_execution', args));
      if (known.kind === 'replay')
        return {
          kind: 'replay',
          receipt: readReceipt(known.receipt, r, hash, who.channel),
        } as const;
      if (known.kind !== 'missing')
        return { kind: known.kind === 'in_progress' ? 'in_progress' : 'conflict' } as const;
      const saved = await rpc('record_canonical_action_policy_decision', {
        ...args,
        p_policy_decision: {
          ...policy,
          freshWebAal2Required: [
            'local_worker_manifest_mutation',
            'review_prompt_promotion',
          ].includes(r.commandType),
        },
      });
      if (saved !== true) return { kind: 'conflict' } as const;
      if (policy.decision !== 'allow') return { kind: 'denied', decision: policy } as const;
      active = { request: r, args, hash, channel: who.channel };
      return { kind: 'prepared' } as const;
    },
    async recordAttempt() {
      const state = active;
      if (!state || state.claim) throw new Error('action_not_prepared');
      active = undefined;
      const result = await rpc('claim_canonical_action_execution', state.args);
      const claim = claimed.safeParse(result);
      if (!claim.success) {
        const known = outcome.parse(result);
        if (known.kind === 'replay')
          return {
            kind: 'replay',
            receipt: readReceipt(known.receipt, state.request, state.hash, state.channel),
          } as const;
        return { kind: known.kind === 'in_progress' ? 'in_progress' : 'conflict' } as const;
      }
      active = { ...state, claim: claim.data };
      return { kind: 'claimed', attempt: claim.data.attempt } as const;
    },
    async recordReceipt(input: unknown) {
      const state = active;
      if (!state?.claim) throw new Error('action_not_claimed');
      const detail = z
        .strictObject({
          kind: z.enum(['succeeded', 'failed', 'waiting_for_dependency']),
          summary: z.string().trim().min(1).max(2000),
          errorCode: z
            .string()
            .regex(/^[a-zA-Z0-9_-]{1,100}$/)
            .nullable(),
          resultReference: z.uuid().nullable(),
        })
        .parse(input);
      if ((detail.kind === 'succeeded') !== (detail.errorCode === null))
        throw new Error('invalid_action_outcome');
      active = undefined;
      const r = state.request;
      const result = outcome.parse(
        await rpc('complete_canonical_action_execution', {
          ...state.args,
          p_claim_token: state.claim.claimToken,
          p_receipt: {
            ...detail,
            contractVersion: 1,
            userId: r.userId,
            executionRequestId: r.id,
            actionId: r.actionId,
            idempotencyKey: r.idempotencyKey,
            correlationId: r.correlationId,
            redactedError: null,
            requestFingerprint: state.hash,
            authority: r.authority,
            actionType: r.commandType,
            attempt: state.claim.attempt,
            channel: state.channel,
            policyDecision: 'allow',
            policyReason: 'authorised',
          },
        }),
      );
      if (result.kind !== 'persisted' && result.kind !== 'replay')
        return { kind: 'conflict' } as const;
      const receipt = readReceipt(
        result.receipt,
        r,
        state.hash,
        state.channel,
        state.claim.attempt,
      );
      if (receipt.kind !== detail.kind) throw new Error('action_receipt_outcome_mismatch');
      return { kind: result.kind, receipt };
    },
  };
  let busy = false;
  async function exclusive<T>(run: () => Promise<T>): Promise<T> {
    if (busy) throw new Error('action_transition_in_progress');
    busy = true;
    try {
      return await run();
    } finally {
      busy = false;
    }
  }
  return {
    prepare: (identity: unknown) => exclusive(() => steps.prepare(identity)),
    recordAttempt: () => exclusive(() => steps.recordAttempt()),
    recordReceipt: (input: unknown) => exclusive(() => steps.recordReceipt(input)),
  };
}

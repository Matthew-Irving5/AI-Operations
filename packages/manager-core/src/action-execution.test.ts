import { expect, it } from 'vitest';
import { createActionExecutionStore, type ActionRpc } from './action-execution';
const id = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const key = 'approved-task';
const now = '2026-12-01T00:00:00Z';
const identity = {
  userId: id,
  requestId: other,
  correlationId: id,
  idempotencyKey: key,
  channel: 'web_chat',
};
const request = {
  contractVersion: 1,
  id: other,
  userId: id,
  conversationId: id,
  sourceMessageId: id,
  actionId: id,
  workflowRunId: null,
  approvalId: other,
  interpretingManagerCode: 'personal',
  authority: 'agent_proposal',
  commandType: 'google_task_create',
  commandVersion: 1,
  intent: 'Synthetic',
  typedParameters: { title: 'test' },
  targetType: 'task',
  targetReference: null,
  scope: 'task',
  mechanism: 'provider_api',
  requiredCapability: 'reminder_write',
  idempotencyKey: key,
  status: 'queued',
  attemptCount: 0,
  dependency: null,
  resultReference: null,
  errorCode: null,
  redactedError: null,
  correlationId: id,
  createdAt: now,
  startedAt: null,
  completedAt: null,
  cancelledAt: null,
};
function fixture() {
  const ctx = {
    executionRequest: structuredClone(request),
    request: {
      executionMode: 'execute',
      actionType: request.commandType,
      channel: 'web_chat',
      riskClass: 'low',
      approvalState: 'approved',
    },
    capabilities: [{ capabilityCode: 'reminder_write', permissions: ['write', 'execute'] }],
    freshWebAal2: false,
    standingPolicyPreauthorized: false,
  };
  const calls: string[] = [];
  let saved: Record<string, unknown> | undefined;
  const rpc: ActionRpc = async (name, args) => {
    calls.push(name);
    switch (name) {
      case 'load_canonical_action_execution_request':
        return ctx;
      case 'lookup_canonical_action_execution':
        return !saved
          ? { kind: 'missing' }
          : saved.requestFingerprint === args.p_request_fingerprint
            ? { kind: 'replay', receipt: saved }
            : { kind: 'conflict' };
      case 'record_canonical_action_policy_decision':
        return true;
      case 'claim_canonical_action_execution':
        return { kind: 'claimed', claimToken: id, attempt: 1 };
      case 'complete_canonical_action_execution':
        expect(args.p_claim_token).toBe(id);
        saved = { ...(args.p_receipt as object), id, createdAt: now };
        return { kind: 'persisted', receipt: saved };
    }
  };
  return { ctx, calls, store: createActionExecutionStore(rpc), saved: () => saved };
}
const success = {
  kind: 'succeeded',
  summary: 'Synthetic receipt',
  resultReference: null,
  errorCode: null,
};
it('persists a bound receipt, replays without a second attempt and rejects changed parameters', async () => {
  const { store, calls, ctx } = fixture();
  expect(await store.prepare(identity)).toEqual({ kind: 'prepared' });
  expect(await store.recordAttempt()).toEqual({ kind: 'claimed', attempt: 1 });
  const persisted = await store.recordReceipt(success);
  expect(persisted).toMatchObject({
    kind: 'persisted',
    receipt: { kind: 'succeeded', userId: id, executionRequestId: other },
  });
  expect(await store.prepare(identity)).toEqual({ ...persisted, kind: 'replay' });
  ctx.executionRequest.typedParameters.title = 'changed';
  expect(await store.prepare(identity)).toEqual({ kind: 'conflict' });
  expect(calls.filter((n) => n.startsWith('claim_'))).toHaveLength(1);
});
it.each([
  { userId: other },
  { requestId: id },
  { channel: 'gmail' },
  { correlationId: other },
  { idempotencyKey: 'wrong-key' },
])('rejects mismatched identity before writes', async (change) => {
  const { store, calls } = fixture();
  expect(await store.prepare({ ...identity, ...change })).toEqual({ kind: 'conflict' });
  expect(calls).toEqual(['load_canonical_action_execution_request']);
});
it.each(['rejected', 'expired', 'invalidated', 'pending'])(
  'denies %s approval without attempt',
  async (state) => {
    const { store, ctx, calls } = fixture();
    ctx.request.approvalState = state;
    expect(await store.prepare(identity)).toMatchObject({ kind: 'denied' });
    await expect(store.recordAttempt()).rejects.toThrow('action_not_prepared');
    expect(calls).not.toContain('claim_canonical_action_execution');
  },
);
it('does not borrow permissions from a different capability', async () => {
  const { store, ctx } = fixture();
  ctx.capabilities[0]!.permissions = ['read'];
  ctx.capabilities.push({ capabilityCode: 'calendar_write', permissions: ['write', 'execute'] });
  expect(await store.prepare(identity)).toMatchObject({ kind: 'denied' });
});
it('does not accept partial success and records explicit failure', async () => {
  const { store } = fixture();
  await store.prepare(identity);
  await store.recordAttempt();
  await expect(store.recordReceipt({ ...success, kind: 'partially_succeeded' })).rejects.toThrow();
  expect(
    await store.recordReceipt({ ...success, kind: 'failed', errorCode: 'partial_result' }),
  ).toMatchObject({ receipt: { kind: 'failed', errorCode: 'partial_result' } });
  await expect(store.recordReceipt(success)).rejects.toThrow('action_not_claimed');
});
it('rejects overlapping transitions and preserves the original claim', async () => {
  const { store } = fixture();
  const first = store.prepare(identity);
  await expect(store.prepare(identity)).rejects.toThrow('action_transition_in_progress');
  await first;
  await store.recordAttempt();
  await expect(store.prepare(identity)).rejects.toThrow('action_already_prepared');
  expect(await store.recordReceipt(success)).toMatchObject({ kind: 'persisted' });
});

function reversal() {
  const f = fixture();
  const original = {
    id,
    userId: id,
    actionId: id,
    actionType: 'review_prompt_promotion',
    kind: 'succeeded',
    reversalToken: 'synthetic-version',
  };
  Object.assign(f.ctx, {
    originalReceipt: original,
    freshWebAal2: true,
    capabilities: [{ capabilityCode: 'prompt_model_config', permissions: ['execute', 'write'] }],
  });
  Object.assign(f.ctx.request, {
    actionType: original.actionType,
    riskClass: 'high',
    executionMode: 'reverse',
  });
  Object.assign(f.ctx.executionRequest, {
    commandType: original.actionType,
    interpretingManagerCode: 'systems',
    mechanism: 'internal',
    requiredCapability: 'prompt_model_config',
    typedParameters: { originalReceiptId: id },
  });
  return { ...f, original };
}
it.each(['reversed', 'failed', 'partially_succeeded', 'timeout'] as const)(
  'records %s separately and never repeats a reversal',
  async (outcome) => {
    const f = reversal();
    let calls = 0;
    const adapter = {
      actionType: 'review_prompt_promotion' as const,
      canReverse: async () => true,
      reverse: async () => {
        calls++;
        if (outcome === 'timeout') throw Error('private');
        return outcome;
      },
    };
    const first = await f.store.reverse(identity, adapter);
    expect(first.kind).toBe('persisted');
    expect(f.saved()).toMatchObject({
      kind: outcome === 'timeout' ? 'waiting_for_dependency' : outcome,
      reversesReceiptId: id,
    });
    expect(JSON.stringify(f.saved())).not.toContain('synthetic-version');
    expect(f.original.kind).toBe('succeeded');
    expect((await f.store.reverse(identity, adapter)).kind).toBe('replay');
    expect(calls).toBe(1);
  },
);
it('rejects unsupported or stale reversals before claiming', async () => {
  for (const reason of ['stale', 'unsupported', 'owner', 'mfa']) {
    const f = reversal();
    if (reason === 'unsupported') f.original.actionType = 'google_task_create';
    if (reason === 'owner') f.original.userId = other;
    if (reason === 'mfa') f.ctx.freshWebAal2 = false;
    const result = await f.store.reverse(identity, {
      actionType: 'review_prompt_promotion',
      canReverse: async () => reason !== 'stale',
      reverse: async () => {
        throw Error('must not run');
      },
    });
    expect(['conflict', 'denied']).toContain(result.kind);
    expect(f.calls).not.toContain('claim_canonical_action_execution');
  }
});

it('checks adapter preconditions again after claiming and before mutation', async () => {
  const f = reversal();
  let checks = 0;
  let mutations = 0;
  await f.store.reverse(identity, {
    actionType: 'review_prompt_promotion',
    canReverse: async () => ++checks === 1,
    reverse: async () => {
      mutations++;
      return 'reversed';
    },
  });
  expect(mutations).toBe(0);
  expect(f.saved()).toMatchObject({ kind: 'failed', reversesReceiptId: id });
});

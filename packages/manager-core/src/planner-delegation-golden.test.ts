import { expect, it, vi } from 'vitest';
import type { InterAgentReply, InterAgentRequest } from '@ai-operations/contracts';
import {
  parsePlannerDelegationCall,
  plannerDelegationTool,
} from '../../../supabase/functions/_shared/planner-delegation';
import {
  completeInterAgentRequest,
  createAndQueueInterAgentRequest,
  type InterAgentDelegationPersistence,
} from './delegation-runtime';

it('preserves approved evidence and the Travel-owned reply in a Planner delegation', async () => {
  const sourceRunId = '11111111-1111-4111-8111-111111111111';
  const requestId = '22222222-2222-4222-8222-222222222222';
  const destinationRunId = '33333333-3333-4333-8333-333333333333';
  const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const correlationId = '44444444-4444-4444-8444-444444444444';
  const evidenceId = '55555555-5555-4555-8555-555555555555';
  const timestamp = '2026-10-21T12:00:00.000Z';
  const objective = 'Compare rail itineraries within the approved budget.';
  const parsed = parsePlannerDelegationCall(
    {
      output: [
        {
          type: 'function_call',
          call_id: 'call_golden_planner',
          name: plannerDelegationTool.name,
          arguments: JSON.stringify({ objective, contextEvidenceIds: [evidenceId] }),
        },
      ],
    },
    new Set([evidenceId]),
  );
  if (parsed.kind !== 'delegate') throw new Error('golden_planner_delegation_rejected');

  const createAndQueueRequest = vi.fn<InterAgentDelegationPersistence['createAndQueueRequest']>(
    () => Promise.resolve({ requestId, destinationRunId, duplicate: false }),
  );
  const completeAndResume = vi.fn<InterAgentDelegationPersistence['completeAndResume']>(() =>
    Promise.resolve({ sourceRunId }),
  );
  const persistence = { createAndQueueRequest, completeAndResume };
  const canDelegate = vi.fn(() => Promise.resolve(true));
  const created = await createAndQueueInterAgentRequest({
    request: {
      userId,
      sourceRunId,
      sourceMessageId: null,
      sourceManagerCode: 'personal',
      destinationManagerCode: 'travel',
      destinationWorkflowCode: 'travel-on-demand-plan',
      ...parsed.value,
      contextEvidenceIds: [...parsed.value.contextEvidenceIds],
      requiredOutputContract: {
        type: 'object',
        additionalProperties: false,
        required: ['summary', 'itinerary', 'constraints', 'uncertainties'],
        properties: {
          summary: { type: 'string' },
          itinerary: { type: 'array', items: { type: 'object' } },
          constraints: { type: 'array', items: { type: 'string' } },
          uncertainties: { type: 'array', items: { type: 'string' } },
        },
      },
      priority: 2,
      deadlineAt: null,
      correlationId,
    },
    routingPath: ['personal'],
    sourceRunLineage: { id: sourceRunId, costRootRunId: null },
    authorizer: { canDelegate },
    persistence,
    newId: () => requestId,
    now: () => timestamp,
  });
  expect(canDelegate).toHaveBeenCalledWith('personal', 'travel');
  expect(createAndQueueRequest).toHaveBeenCalledOnce();
  expect(createAndQueueRequest).toHaveBeenCalledWith(
    expect.objectContaining({
      request: expect.objectContaining({
        contractVersion: 1,
        sourceRunId,
        sourceManagerCode: 'personal',
        destinationManagerCode: 'travel',
        destinationWorkflowCode: 'travel-on-demand-plan',
        objective,
        contextEvidenceIds: [evidenceId],
        correlationId,
      }),
      plan: expect.objectContaining({ routingPath: ['personal', 'travel'], delegationDepth: 1 }),
      costRootRunId: sourceRunId,
    }),
  );
  expect(created.destinationRunId).toBe(destinationRunId);

  const request: InterAgentRequest = { ...created.request, status: 'running' };
  const reply: InterAgentReply = {
    contractVersion: 1,
    id: '66666666-6666-4666-8666-666666666666',
    userId,
    requestId,
    managerCode: 'travel',
    kind: 'completed',
    output: {
      summary: 'Travel recommends rail option A.',
      itinerary: [{ mode: 'rail', option: 'A' }],
      constraints: ['Within approved budget'],
      uncertainties: ['Timetable pending'],
    },
    resultReference: '77777777-7777-4777-8777-777777777777',
    evidenceReferenceIds: [evidenceId],
    createdAt: timestamp,
    correlationId,
  };
  await expect(
    completeInterAgentRequest({ request, reply, persistence, now: () => timestamp }),
  ).resolves.toEqual({ sourceRunId });
  expect(completeAndResume).toHaveBeenCalledOnce();
  expect(completeAndResume).toHaveBeenCalledWith({
    request,
    reply,
    status: 'completed',
    completedAt: timestamp,
  });
});

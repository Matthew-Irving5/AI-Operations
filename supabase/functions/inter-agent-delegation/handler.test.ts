import {
  createInterAgentDelegationHandler,
  type InterAgentSourceRun,
} from "./handler.ts";
import type { InterAgentDelegationPersistence } from "../../../packages/manager-core/src/delegation-runtime.ts";

const sourceRunId = "11111111-1111-4111-8111-111111111111";
const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const source: InterAgentSourceRun = {
  id: sourceRunId,
  userId,
  managerCode: "personal",
  status: "running",
  correlationId: "22222222-2222-4222-8222-222222222222",
  costRootRunId: null,
  routingPath: ["personal"],
};

function createPersistence(): InterAgentDelegationPersistence {
  return {
    createAndQueueRequest: () =>
      Promise.resolve({
        requestId: "33333333-3333-4333-8333-333333333333",
        destinationRunId: "44444444-4444-4444-8444-444444444444",
        duplicate: false,
      }),
    completeAndResume: () => Promise.resolve({ sourceRunId }),
  };
}

function post(body: unknown, authorized = true): Request {
  return new Request("https://local.test/inter-agent-delegation", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-worker-secret": authorized ? "worker-secret" : "wrong-secret",
    },
    body: JSON.stringify(body),
  });
}

Deno.test("creates an authenticated, capability-authorized specialist request", async () => {
  let captured:
    | Parameters<InterAgentDelegationPersistence["createAndQueueRequest"]>[0]
    | undefined;
  let authorizedRoute: readonly string[] | undefined;
  const response = await createInterAgentDelegationHandler({
    isAuthorized: (request) =>
      request.headers.get("x-worker-secret") === "worker-secret",
    loadSourceRun: () => Promise.resolve(source),
    authorizer: {
      canDelegate: (from, to) => {
        authorizedRoute = [from, to];
        return Promise.resolve(true);
      },
    },
    persistence: {
      ...createPersistence(),
      createAndQueueRequest: (input) => {
        captured = input;
        return Promise.resolve({
          requestId: input.request.id,
          destinationRunId: "44444444-4444-4444-8444-444444444444",
          duplicate: false,
        });
      },
    },
    newId: () => "55555555-5555-4555-8555-555555555555",
    now: () => "2026-10-21T12:00:00.000Z",
  })(post({
    sourceRunId,
    destinationManagerCode: "travel",
    destinationWorkflowCode: "travel-on-demand-plan",
    objective: "Compare two trip options.",
    requiredOutputContract: { type: "object", additionalProperties: false },
  }));

  if (response.status !== 202) throw new Error("request_must_be_accepted");
  if (
    JSON.stringify(authorizedRoute) !== JSON.stringify(["personal", "travel"])
  ) {
    throw new Error("trusted_manager_route_must_be_authorized");
  }
  if (
    captured?.request.sourceRunId !== sourceRunId ||
    captured.costRootRunId !== sourceRunId
  ) {
    throw new Error("source_and_cost_lineage_must_come_from_trusted_run");
  }
  if (
    JSON.stringify(captured?.plan.routingPath) !==
      JSON.stringify(["personal", "travel"])
  ) {
    throw new Error("routing_path_must_come_from_trusted_run");
  }
  if (
    JSON.stringify(await response.json()) !== JSON.stringify({
      requestId: "55555555-5555-4555-8555-555555555555",
      destinationRunId: "44444444-4444-4444-8444-444444444444",
      duplicate: false,
      status: "requested",
    })
  ) throw new Error("accepted_response_must_reference_durable_run");
});

Deno.test("rejects unauthorized, malformed, non-running, and unregistered routes before persistence", async () => {
  let persistenceCalls = 0;
  const base = {
    isAuthorized: (request: Request) =>
      request.headers.get("x-worker-secret") === "worker-secret",
    loadSourceRun: (runId: string) =>
      Promise.resolve(runId === sourceRunId ? source : null),
    authorizer: { canDelegate: () => Promise.resolve(false) },
    persistence: {
      ...createPersistence(),
      createAndQueueRequest: () => {
        persistenceCalls += 1;
        return Promise.resolve({
          requestId: "33333333-3333-4333-8333-333333333333",
          destinationRunId: "44444444-4444-4444-8444-444444444444",
          duplicate: false,
        });
      },
    },
  } satisfies Parameters<typeof createInterAgentDelegationHandler>[0];
  const handler = createInterAgentDelegationHandler(base);
  const validBody = {
    sourceRunId,
    destinationManagerCode: "travel",
    destinationWorkflowCode: "travel-on-demand-plan",
    objective: "Compare two trip options.",
    requiredOutputContract: { type: "object" },
  };

  if ((await handler(post(validBody, false))).status !== 401) {
    throw new Error("unauthorized_request_must_be_rejected");
  }
  if (
    (await handler(post({ ...validBody, unexpected: true }))).status !== 400
  ) {
    throw new Error("unknown_fields_must_be_rejected");
  }
  if (
    (await handler(
      post({
        ...validBody,
        sourceRunId: "66666666-6666-4666-8666-666666666666",
      }),
    )).status !== 404
  ) {
    throw new Error("unknown_source_run_must_be_rejected");
  }
  if (
    (await handler(post({ ...validBody, destinationManagerCode: "unknown" })))
      .status !== 400
  ) {
    throw new Error("unknown_destination_manager_must_be_rejected");
  }
  if (
    (await createInterAgentDelegationHandler({
      ...base,
      loadSourceRun: () => Promise.resolve({ ...source, status: "succeeded" }),
    })(post(validBody))).status !== 409
  ) {
    throw new Error("completed_source_run_must_not_delegate");
  }
  if ((await handler(post(validBody))).status !== 403) {
    throw new Error("missing_capability_must_be_rejected");
  }
  if (persistenceCalls !== 0) {
    throw new Error("rejected_requests_must_not_reach_persistence");
  }
});

Deno.test("allows an idempotent provider retry after delegation has parked its source", async () => {
  const response = await createInterAgentDelegationHandler({
    isAuthorized: (request) =>
      request.headers.get("x-worker-secret") === "worker-secret",
    loadSourceRun: () =>
      Promise.resolve({ ...source, status: "waiting_for_dependency" }),
    authorizer: { canDelegate: () => Promise.resolve(true) },
    persistence: {
      ...createPersistence(),
      createAndQueueRequest: () =>
        Promise.resolve({
          requestId: "33333333-3333-4333-8333-333333333333",
          destinationRunId: "44444444-4444-4444-8444-444444444444",
          duplicate: true,
        }),
    },
  })(post({
    sourceRunId,
    destinationManagerCode: "travel",
    destinationWorkflowCode: "travel-on-demand-plan",
    objective: "Compare two trip options.",
    requiredOutputContract: { type: "object" },
  }));

  if (response.status !== 202) {
    throw new Error("parked_source_duplicate_retry_must_be_accepted");
  }
  const body = await response.json();
  if (body.duplicate !== true) {
    throw new Error("parked_source_retry_must_resolve_as_existing_request");
  }
});

Deno.test("Health scheduling passes only an owned typed handoff to Planner", async () => {
  let saves = 0;
  const handle = createInterAgentDelegationHandler({
    isAuthorized: () => true,
    loadSourceRun: () =>
      Promise.resolve({
        ...source,
        managerCode: "health" as const,
        routingPath: ["health" as const],
      }),
    authorizer: {
      canDelegate: (from, to) =>
        Promise.resolve(from === "health" && to === "personal"),
    },
    persistence: {
      ...createPersistence(),
      createAndQueueRequest: ({ request }) => {
        if (
          request.sourceManagerCode !== "health" ||
          request.correlationId !== source.correlationId
        ) throw Error("lineage");
        saves++;
        return Promise.resolve({
          requestId: request.id,
          destinationRunId: userId,
          duplicate: false,
        });
      },
    },
  });
  const constraints = {
    operation: "google_task_create",
    requestId: sourceRunId,
    idempotencyKey: "schedule-check",
    resourceId: "list",
    timezone: "Europe/London",
    providerObjectId: null,
    before: null,
    after: { title: "Rest", dueAt: null, completed: false },
  };
  const body = {
    sourceRunId,
    destinationManagerCode: "personal",
    destinationWorkflowCode: "personal-on-demand-plan",
    objective: "Schedule recovery",
    requiredOutputContract: { kind: "planner_schedule_v1", constraints },
  };
  const invalid = await handle(
    post({
      ...body,
      requiredOutputContract: {
        kind: "planner_schedule_v1",
        constraints: { ...constraints, reversesReceiptId: userId },
      },
    }),
  );
  if (invalid.status !== 422 || saves !== 0) throw Error("invalid_undo");
  const valid = await handle(post(body));
  if (valid.status !== 202 || Number(saves) !== 1) {
    throw Error("scheduling_not_queued");
  }
});

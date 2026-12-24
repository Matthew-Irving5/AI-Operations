import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { z } from "https://esm.sh/zod@4.6.6";
import { consumeRateLimit } from "../_shared/rate-limit.ts";
import { handleGoogleSourceSelection } from "./selection-handler.ts";
import {
  discoverGoogleSources,
  isGoogleSyncError,
} from "../_shared/google-sync.ts";

const service = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
);
const json = (body: unknown, status = 200, requestId?: string) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...(requestId ? { "x-request-id": requestId } : {}),
    },
  });

function diagnostic(error: unknown) {
  if (!isGoogleSyncError(error)) {
    return {
      code: "source_discovery_failed",
      stage: "source_discovery",
      reason: "unexpected_internal_error",
      retryable: true,
      status: 502,
      details: {},
    };
  }
  const providerStatus = error.status;
  const isConnectionUnavailable = error.message === "connection_unavailable";
  return {
    code: error.message,
    stage: error.stage,
    reason: error.providerError ?? error.message,
    retryable: !isConnectionUnavailable &&
      (providerStatus === undefined || providerStatus >= 500),
    status: isConnectionUnavailable ? 404 : 502,
    details: {
      ...(providerStatus === undefined
        ? {}
        : { provider_status: providerStatus }),
      ...(error.providerError ? { provider_error: error.providerError } : {}),
    },
  };
}

async function recordDiscoveryFailure(
  userId: string,
  connectionId: string,
  requestId: string,
  failure: ReturnType<typeof diagnostic>,
) {
  try {
    await service.from("audit_events").insert({
      user_id: userId,
      actor_type: "user",
      action_type: "google_source_discovery_failed",
      target_type: "connection",
      target_id: connectionId,
      aal: "aal2",
      correlation_id: requestId,
      result: "failure",
      redacted_after: {
        code: failure.code,
        stage: failure.stage,
        reason: failure.reason,
        retryable: failure.retryable,
        details: failure.details,
      },
    });
  } catch {
    // Keep the original diagnostic visible even if audit persistence is unavailable.
  }
}

async function authenticate(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!authorization?.match(/^Bearer\s+\S+$/i)) return null;
  const caller = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_ANON_KEY") ?? "",
    { global: { headers: { Authorization: authorization } } },
  );
  const identity = await caller.auth.getUser();
  if (
    !identity.data.user ||
    identity.data.user.email?.toLowerCase() !== "matthewirving99@gmail.com"
  ) return null;
  const aal2 = await caller.rpc("is_allowed_aal2");
  if (aal2.error || aal2.data !== true) return null;
  return { user: identity.data.user, database: caller };
}

async function ownedConnection(connectionId: string, userId: string) {
  const result = await service.from("connections").select(
    "id,provider,account_role,status,sync_enabled,configuration",
  ).eq("id", connectionId).eq("user_id", userId).eq("provider", "google")
    .maybeSingle().returns<{
    id: string;
    provider: string;
    account_role: string;
    status: string;
    sync_enabled: boolean;
    configuration: Record<string, unknown>;
  }>();
  return result.error || !result.data ? null : result.data;
}

Deno.serve(async (request) => {
  const requestId = crypto.randomUUID();
  if (request.method !== "GET" && request.method !== "POST") {
    return json({ code: "method_not_allowed" }, 405);
  }
  if (request.method === "POST") {
    return await handleGoogleSourceSelection(request, {
      authenticate,
      rateAllowed: (userId) =>
        consumeRateLimit(userId, "google_connection_sources", 10),
      ownedConnection,
      update: (caller, input) =>
        caller.database.rpc("update_google_source_selection", {
          p_connection_id: input.connectionId,
          p_selected_calendar_ids: input.selected_calendar_ids,
          p_selected_drive_file_ids: input.selected_drive_file_ids,
          p_gate_id: input.mfaGateId,
        }),
    });
  }
  const caller = await authenticate(request);
  if (!caller) return json({ code: "aal2_required" }, 403);
  const { user } = caller;
  if (!await consumeRateLimit(user.id, "google_connection_sources", 10)) {
    return json({ code: "rate_limited" }, 429);
  }
  const url = new URL(request.url);
  const connectionId = url.searchParams.get("connectionId");
  if (!connectionId || !z.string().uuid().safeParse(connectionId).success) {
    return json({ code: "invalid_request" }, 400);
  }
  const connection = await ownedConnection(connectionId, user.id);
  if (!connection) return json({ code: "connection_unavailable" }, 404);
  if (connection.account_role !== "personal_data_source") {
    return json({ code: "connection_role_forbidden" }, 403);
  }
  try {
    const discovered = await discoverGoogleSources(service, connectionId);
    const configuration = connection.configuration ?? {};
    const selectedCalendarIds =
      Array.isArray(configuration.selected_calendar_ids)
        ? configuration.selected_calendar_ids.filter((
          value,
        ): value is string => typeof value === "string")
        : [];
    const selectedDriveFileIds =
      Array.isArray(configuration.selected_drive_file_ids)
        ? configuration.selected_drive_file_ids.filter((
          value,
        ): value is string => typeof value === "string")
        : [];
    return json(
      {
        connectionId,
        requestId,
        calendars: discovered.calendars,
        driveFiles: discovered.driveFiles,
        selected_calendar_ids: selectedCalendarIds,
        selected_drive_file_ids: selectedDriveFileIds,
      },
      200,
      requestId,
    );
  } catch (error) {
    const failure = diagnostic(error);
    await recordDiscoveryFailure(user.id, connectionId, requestId, failure);
    return json(
      {
        code: failure.code,
        stage: failure.stage,
        reason: failure.reason,
        retryable: failure.retryable,
        requestId,
        details: failure.details,
      },
      failure.status,
      requestId,
    );
  }
});

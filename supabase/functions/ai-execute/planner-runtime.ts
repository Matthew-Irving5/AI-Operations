import { z } from "npm:zod@4.6.6";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.0";
import { plannerActionSchema } from "../../../packages/contracts/src/planner-actions.ts";
import { plannerAdapters } from "./planner-adapter.ts";
import {
  GOOGLE_ACCOUNT_EMAILS,
  googleAccountConfig,
} from "../_shared/google-account-config.ts";
import {
  GOOGLE_USERINFO_ENDPOINT,
  googleUserInfoEmail,
} from "../_shared/google-oauth-profile.ts";
import {
  hasExactGoogleScopes,
  plannerAccessToken,
} from "../_shared/google-sync.ts";

const ids = z.array(z.string().min(1)).max(100);
const connectionSchema = z.object({
  id: z.uuid(),
  scopes: ids,
  configuration: z.object({
    selected_calendar_ids: ids.default([]),
    selected_task_list_ids: ids.default([]),
  }),
});
const loaded = z.object({
  executionRequest: z.object({
    id: z.uuid(),
    userId: z.uuid(),
    actionId: z.uuid(),
    approvalId: z.uuid(),
    status: z.literal("running"),
    attemptCount: z.literal(1),
    commandType: z.string(),
    typedParameters: plannerActionSchema,
    requiredCapability: z.string(),
    authority: z.literal("agent_proposal"),
    interpretingManagerCode: z.literal("personal"),
  }),
  request: z.object({
    approvalState: z.literal("approved"),
    channel: z.literal("web_chat"),
    riskClass: z.string(),
  }),
  capabilities: z.array(
    z.object({ capabilityCode: z.string(), permissions: ids }),
  ),
  freshWebAal2: z.boolean(),
});
function deny(): never {
  throw new Error("planner_authority_unavailable");
}
export function londonWeekday(instant: string) {
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
  }).format(new Date(instant));
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(day);
}
export async function readBusyWindow(
  transport: typeof fetch,
  token: string,
  resourceId: string,
  span: { startsAt: string; endsAt: string },
  minutes: number,
) {
  if ([".", ".."].includes(resourceId)) deny();
  const url = new URL(
    "https://www.googleapis.com/calendar/v3/calendars/" +
      encodeURIComponent(resourceId) + "/events",
  );
  url.searchParams.set("singleEvents", "true");
  url.searchParams.set(
    "timeMin",
    new Date(Date.parse(span.startsAt) - minutes * 60000).toISOString(),
  );
  url.searchParams.set(
    "timeMax",
    new Date(Date.parse(span.endsAt) + minutes * 60000).toISOString(),
  );
  url.searchParams.set(
    "fields",
    "nextPageToken,items(id,start,end,status,transparency)",
  );
  const response = await transport(url, {
    headers: { authorization: "Bearer " + token },
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) deny();
  const busy = z.object({
    nextPageToken: z.never().optional(),
    items: z.array(
      z.object({
        id: z.string(),
        status: z.string().optional(),
        transparency: z.string().optional(),
        start: z.unknown(),
        end: z.unknown(),
      }),
    ),
  }).parse(await response.json());
  const timed = z.object({ dateTime: z.string() });
  return busy.items.filter((i) =>
    i.status !== "cancelled" && i.transparency !== "transparent"
  ).map((i) => ({
    providerObjectId: i.id,
    resourceId,
    startsAt: timed.parse(i.start).dateTime,
    endsAt: timed.parse(i.end).dateTime,
  }));
}
export function registeredPlannerAdapters(
  db: SupabaseClient,
  env: (name: string) => string | undefined,
  transport: typeof fetch = fetch,
  access = plannerAccessToken,
) {
  const config = googleAccountConfig(
    env("AI_OPERATIONS_ENVIRONMENT"),
    env("PUBLIC_APP_ORIGIN") ?? env("APP_PUBLIC_ORIGIN"),
  );
  if (!config || env("PLANNER_GOOGLE_WRITES_ENABLED") !== "true") {
    return new Map();
  }
  return plannerAdapters({
    transport,
    rpc: (name, args) => db.rpc(name, args),
    async load(userId, requestId, operation) {
      const state = await db.rpc("load_canonical_action_execution_request", {
        p_execution_request_id: requestId,
      });
      if (state.error) deny();
      const ctx = loaded.parse(state.data);
      const r = ctx.executionRequest;
      const action = r.typedParameters;
      if (
        r.id !== requestId || r.userId !== userId ||
        r.commandType !== operation || action.operation !== operation
      ) deny();
      const cap = ctx.capabilities.find((c) =>
        c.capabilityCode === r.requiredCapability
      );
      if (!cap) deny();
      const role = "personal_data_source";
      const email = GOOGLE_ACCOUNT_EMAILS.personal_data_source;
      const row = await db.from("connections").select("id,scopes,configuration")
        .eq("user_id", userId).eq("provider", "google").eq("account_role", role)
        .eq("account_label", email).eq("environment", config.environment).eq(
          "status",
          "connected",
        ).eq("sync_enabled", true).single();
      if (row.error) deny();
      const account = connectionSchema.parse(row.data);
      const {
        selected_calendar_ids: selectedCalendarIds,
        selected_task_list_ids: selectedTaskListIds,
      } = account.configuration;
      const calendar = operation.startsWith("google_calendar_");
      const selected = calendar ? selectedCalendarIds : selectedTaskListIds;
      if (
        !selected.includes(action.resourceId) ||
        !hasExactGoogleScopes(account.scopes)
      ) deny();
      const token = await access(db, account.id, transport);
      const identity = await transport(GOOGLE_USERINFO_ENDPOINT, {
        headers: { authorization: "Bearer " + token },
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      });
      if (
        !identity.ok || googleUserInfoEmail(await identity.json()) !== email
      ) deny();
      let minimumBufferMinutes = 0;
      let events: Awaited<ReturnType<typeof readBusyWindow>> = [];
      if (action.after && "startsAt" in action.after) {
        const prefs = await db.from("time_preferences").select(
          "minimum_unscheduled_buffer_minutes",
        ).eq("user_id", userId).eq(
          "weekday",
          londonWeekday(action.after.startsAt),
        ).single();
        if (prefs.error) deny();
        minimumBufferMinutes = z.number().int().min(0).max(1440).parse(
          prefs.data?.minimum_unscheduled_buffer_minutes,
        );
        events = await readBusyWindow(
          transport,
          token,
          action.resourceId,
          action.after,
          minimumBufferMinutes,
        );
      }
      let inverseSnapshot: unknown = null;
      if (action.reversesReceiptId) {
        const original = await db.rpc("planner_inverse_snapshot", {
          p_user: userId,
          p_receipt: action.reversesReceiptId,
        });
        if (original.error || !original.data) deny();
        inverseSnapshot = original.data;
      }
      const approval = await db.rpc("planner_approval_expiry", {
        p_user: userId,
        p_request: requestId,
      });
      if (approval.error) deny();
      return {
        credentials: {
          token,
          scopes: account.scopes,
          selected,
          role,
          email,
          connected: true,
        },
        context: {
          policy: {
            contractVersion: 1,
            actionType: operation,
            managerCode: r.interpretingManagerCode,
            capabilities: [cap.capabilityCode],
            permissions: cap.permissions,
            riskClass: ctx.request.riskClass,
            authority: r.authority,
            approvalState: ctx.request.approvalState,
            channel: ctx.request.channel,
            preauthorisedActions: [],
            gmailAuthorityVerified: false,
            gmailAllowedActions: [],
            freshAal2: ctx.freshWebAal2,
          },
          approvedAction: action,
          inverseSnapshot,
          selectedCalendarIds,
          selectedTaskListIds,
          minimumBufferMinutes,
          events,
          now: new Date().toISOString(),
          approvalExpiresAt: approval.data,
        },
      };
    },
  });
}

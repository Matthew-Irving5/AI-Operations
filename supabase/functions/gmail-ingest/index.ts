import { routeGmailCommand } from "../../../packages/manager-core/src/gmail-command-router.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { z } from "npm:zod@4.6.6";
import { verifySharedSecret } from "../_shared/auth-contract.ts";
import { getGoogleMailboxAccessToken } from "../_shared/google-sync.ts";
import { googleAccountConfig } from "../_shared/google-account-config.ts";
import { reconcileMailbox } from "../_shared/gmail-watch.ts";
import { parseGmailInbound } from "../../../packages/integrations/src/gmail-inbound.ts";

// Only the scheduler or authenticated push relay can signal reconciliation.
// A push supplies no mailbox, credentials, content, recipients or provider URL.
export async function ingest(request: Request) {
  if (
    request.method !== "POST" ||
    !verifySharedSecret(
      request,
      "x-scheduler-secret",
      Deno.env.get("SCHEDULER_SECRET"),
    )
  ) return Response.json({ code: "unauthorised" }, { status: 401 });
  const batch = z.strictObject({
    historyId: z.string().regex(/^[1-9][0-9]{0,19}$/).optional(),
  }).safeParse(await request.json().catch(() => null));
  if (!batch.success) {
    return Response.json({ code: "invalid_signal" }, { status: 400 });
  }
  const config = googleAccountConfig(
    Deno.env.get("AI_OPERATIONS_ENVIRONMENT"),
    Deno.env.get("PUBLIC_APP_ORIGIN") ?? Deno.env.get("APP_PUBLIC_ORIGIN"),
  );
  const topic = Deno.env.get("GMAIL_WATCH_TOPIC");
  if (
    !config || !topic ||
    !/^projects\/[A-Za-z0-9-]+\/topics\/[A-Za-z0-9._~-]+$/.test(topic)
  ) return Response.json({ code: "mailbox_not_configured" }, { status: 503 });
  try {
    const db = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );
    const role = config.environment === "production"
      ? "ai_operations_mailbox"
      : "ai_operations_mailbox_staging";
    const mailbox = config.accounts[role];
    const { connectionId, accessToken } = await getGoogleMailboxAccessToken(
      db,
      role,
      config.environment,
    );
    const owner = await db.from("connections").select("user_id").eq(
      "id",
      connectionId,
    ).eq("sync_enabled", true).single();
    if (!owner.data) throw Error("connection");
    const rows = await db.from("integration_cursors").select(
      "resource_type,cursor",
    ).eq("connection_id", connectionId).eq("user_id", owner.data.user_id).eq(
      "resource_id",
      "INBOX",
    ).in("resource_type", ["gmail_history", "gmail_watch_expiry"]);
    if (rows.error) throw Error("cursor");
    const cursor = rows.data.find((r) =>
      r.resource_type === "gmail_history"
    )?.cursor ?? null;
    const expiresAt = rows.data.find((r) =>
      r.resource_type === "gmail_watch_expiry"
    )?.cursor ?? null;
    const result = await reconcileMailbox({
      cursor,
      expiresAt,
      now: Date.now(),
      mailbox,
      signal: batch.data.historyId,
      request: (path) =>
        fetch("https://gmail.googleapis.com/gmail/v1/users/me/" + path, {
          headers: {
            Authorization: "Bearer " + accessToken,
            "Content-Type": "application/json",
          },
          redirect: "error",
          signal: AbortSignal.timeout(10000),
          ...(path === "watch"
            ? {
              method: "POST",
              body: JSON.stringify({
                topicName: topic,
                labelIds: ["INBOX"],
                labelFilterBehavior: "INCLUDE",
              }),
            }
            : {}),
        }),
      verify: (raw, profileEmail) => {
        const parsed = parseGmailInbound({
          environment: config.environment,
          origin: config.appOrigin,
          role,
          oauthEmail: mailbox,
          profileEmail,
        }, raw);
        if (!parsed.ok) return null;
        const route = routeGmailCommand(parsed, raw, mailbox);
        return route ? { ...parsed, manager: route.manager } : null;
      },
      commit: async (next, expiry, messages) => {
        const saved = await db.rpc("commit_mailbox_history", {
          p_user_id: owner.data.user_id,
          p_connection_id: connectionId,
          p_previous: cursor,
          p_next: next,
          p_watch_expires_at: expiry,
          p_messages: messages.map((
            {
              gmailMessageId,
              gmailThreadId,
              rfcMessageId,
              body,
              receivedAt,
              manager,
            },
          ) => ({
            gmailMessageId,
            gmailThreadId,
            rfcMessageId,
            body,
            receivedAt,
            manager,
            correlationId: crypto.randomUUID(),
          })),
        });
        if (saved.error || !Number.isInteger(saved.data)) throw Error("commit");
        return saved.data;
      },
    });
    return Response.json(
      result,
      result.state === "degraded"
        ? {
          status: 503,
          headers: { "Retry-After": String(result.retryAfterSeconds) },
        }
        : { status: 200 },
    );
  } catch {
    return Response.json({ code: "mailbox_unavailable" }, {
      status: 503,
      headers: { "Retry-After": "300" },
    });
  }
}
Deno.serve(ingest);

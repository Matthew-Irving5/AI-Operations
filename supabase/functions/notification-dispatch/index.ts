import {
  GmailApiNotifier,
  notificationDeliveryContext,
} from "../../../packages/integrations/src/gmail.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { verifySharedSecret } from "../_shared/auth-contract.ts";
import {
  GOOGLE_ACCOUNT_EMAILS,
  googleAccountConfig,
} from "../_shared/google-account-config.ts";
import { getGoogleMailboxAccessToken } from "../_shared/google-sync.ts";

const service = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
);
const recipient = GOOGLE_ACCOUNT_EMAILS.personal_data_source;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return json({ code: "method_not_allowed" }, 405);
  }
  if (
    !verifySharedSecret(
      request,
      "x-notification-secret",
      Deno.env.get("NOTIFICATION_SECRET"),
    )
  ) {
    return json({ code: "unauthorised" }, 401);
  }
  const environment = Deno.env.get("AI_OPERATIONS_ENVIRONMENT");
  const appOrigin = Deno.env.get("PUBLIC_APP_ORIGIN") ??
    Deno.env.get("APP_PUBLIC_ORIGIN");
  const config = googleAccountConfig(environment, appOrigin);
  if (!config) {
    return json({ code: "google_environment_configuration_invalid" }, 503);
  }
  const mailboxRole = config.environment === "staging"
    ? "ai_operations_mailbox_staging"
    : "ai_operations_mailbox";
  let accessToken: string;
  try {
    ({ accessToken } = await getGoogleMailboxAccessToken(
      service,
      mailboxRole,
      config.environment,
    ));
  } catch {
    return json({ code: "gmail_mailbox_not_configured" }, 503);
  }
  const workerId = request.headers.get("x-notification-worker-id")?.slice(
    0,
    100,
  ) ?? "notification-dispatch";
  const { data: notifications, error } = await service.rpc(
    "claim_notification_delivery",
    { p_worker_id: workerId, p_limit: 20 },
  );
  if (error) return json({ code: "notification_lookup_failed" }, 500);
  const notifier = new GmailApiNotifier(accessToken);
  let sent = 0;
  let failed = 0;
  for (const notification of notifications ?? []) {
    if (notification.recipient.toLowerCase() !== recipient) {
      await service.rpc("complete_notification_delivery", {
        p_notification_id: notification.id,
        p_worker_id: workerId,
        p_error: "notification_recipient_forbidden",
      });
      failed += 1;
      continue;
    }
    let messageId: string;
    let threadId: string;
    try {
      ({ messageId, threadId } = await notifier.send({
        ...notificationDeliveryContext(notification.delivery_context ?? {}),
        to: recipient,
        subject: notification.subject,
        dedupeKey: notification.dedupe_key,
        body: notification.body_reference ??
          "A new AI Operations notification is available. Open the authenticated dashboard to view it.",
      }));
    } catch (error) {
      const code = error instanceof Error &&
          /^(gmail_send_\d{3}|gmail_message_id_missing|notification_[a-z_]+)$/
            .test(error.message)
        ? error.message
        : "gmail_delivery_unconfirmed";
      await service.rpc("complete_notification_delivery", {
        p_notification_id: notification.id,
        p_worker_id: workerId,
        p_error: code,
      });
      failed += 1;
      continue;
    }
    const completed = await service.rpc("acknowledge_gmail_delivery", {
      p_notification_id: notification.id,
      p_worker_id: workerId,
      p_message_id: messageId,
      p_thread_id: threadId,
    });
    if (completed.error) failed += 1;
    else sent += 1;
  }
  return json({ sent, failed });
});

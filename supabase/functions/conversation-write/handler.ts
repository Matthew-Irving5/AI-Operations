import { z } from "npm:zod@4.6.6";
import { getAal2Identity } from "../_shared/auth-assurance.ts";
import { readBearerToken, type UserLookup } from "../_shared/auth-contract.ts";

type Params = {
  p_user_id: string;
  p_originating_channel: "web_chat";
  p_manager_code: string;
  p_subject: string;
  p_correlation_id: string;
};

const status = z.enum(["open", "closed", "archived"]);
type Status = z.infer<typeof status>;
type Dependencies = {
  link: (
    params: {
      user_id: string;
      conversation_id: string;
      message_id: string;
      entity_type: string;
      entity_id: string;
      relation: "context";
    },
  ) => Promise<{ data: unknown; error: { code: string } | null }>;
  canTransition: (from: Status, to: Status) => boolean;
  transition: (
    owner: string,
    id: string,
    from: Status,
    to: Status,
  ) => Promise<{ data: unknown; error: unknown }>;
  lookup: UserLookup;
  allowed: (jwt: string) => Promise<boolean>;
  semantic: z.ZodType<string>;
  append: (args: {
    p_user_id: string;
    p_conversation_id: string;
    p_deduplication_key: string;
    p_message: {
      body_text: string;
      body_sha256: string;
      correlation_id: string;
      semantic_type: string;
    };
  }) => Promise<{ data: unknown; error: { code: string } | null }>;
  quota: (
    id: string,
    operation: "create" | "append" | "transition" | "link",
  ) => Promise<boolean>;
  manager: z.ZodType<string>;
  create: (
    args: Params,
  ) => Promise<{ data: unknown; error: { code: string } | null }>;
};

const result = z.strictObject({
  conversation_id: z.uuid(),
  created: z.boolean(),
});
const failure = (code: string, status: number) =>
  Response.json({ code }, { status });

export async function handle(request: Request, deps: Dependencies) {
  if (request.method !== "POST") return failure("method_not_allowed", 405);
  const jwt = readBearerToken(request);
  if (!jwt) return failure("unauthorised", 401);
  const { user } = await getAal2Identity(jwt, deps.lookup);
  if (!user) return failure("unauthorised", 401);
  try {
    if (!await deps.allowed(jwt)) return failure("forbidden", 403);
    const input = z.discriminatedUnion("operation", [
      z.strictObject({
        operation: z.literal("create"),
        originatingChannel: z.literal("web_chat"),
        managerCode: deps.manager,
        subject: z.string().trim().min(1).max(998),
        correlationId: z.uuid(),
      }),
      z.strictObject({
        operation: z.literal("append"),
        conversationId: z.uuid(),
        deduplicationKey: z.string().trim().min(8).max(255),
        correlationId: z.uuid(),
        semanticType: deps.semantic,
        bodyText: z.string().refine((body) =>
          body.trim().length > 0 && !body.includes("\0") && body.isWellFormed()
        ),
      }),
      z.strictObject({
        operation: z.literal("transition"),
        conversationId: z.uuid(),
        from: status,
        to: status,
      }),
      z.strictObject({
        operation: z.literal("link"),
        conversationId: z.uuid(),
        messageId: z.uuid(),
        entityId: z.uuid(),
        entityType: z.enum([
          "workflow_run",
          "report",
          "action",
          "evidence_reference",
        ]),
      }),
    ]).safeParse(await request.json().catch(() => null));
    if (!input.success) return failure("invalid_conversation_input", 400);
    if (!await deps.quota(user.id, input.data.operation)) {
      return failure("rate_limited", 429);
    }
    if (input.data.operation === "link") {
      const { conversationId, messageId, entityId, entityType } = input.data;
      const { data, error } = await deps.link({
        user_id: user.id,
        conversation_id: conversationId,
        message_id: messageId,
        entity_id: entityId,
        entity_type: entityType,
        relation: "context",
      });
      if (error?.code === "23505") return failure("link_exists", 409);
      if (error?.code === "23503") return failure("link_target_not_found", 404);
      const row = z.strictObject({ id: z.uuid() }).safeParse(data);
      if (error || !row.success) return failure("link_unavailable", 502);
      return Response.json({ linkId: row.data.id }, { status: 201 });
    }
    if (input.data.operation === "transition") {
      const { conversationId, from, to } = input.data;
      if (!deps.canTransition(from, to)) {
        return failure("transition_forbidden", 409);
      }
      const { data, error } = await deps.transition(
        user.id,
        conversationId,
        from,
        to,
      );
      if (error) return failure("conversation_unavailable", 502);
      if (!data) return failure("conversation_state_conflict", 409);
      const row = z.strictObject({
        id: z.literal(conversationId),
        status: z.literal(to),
      }).safeParse(data);
      if (!row.success) return failure("conversation_unavailable", 502);
      return Response.json({ conversationId, status: to });
    }
    if (input.data.operation === "append") {
      const message = input.data;
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(message.bodyText),
      );
      const { data, error } = await deps.append({
        p_user_id: user.id,
        p_conversation_id: message.conversationId,
        p_deduplication_key: message.deduplicationKey,
        p_message: {
          body_text: message.bodyText,
          body_sha256: Array.from(
            new Uint8Array(digest),
            (byte) => byte.toString(16).padStart(2, "0"),
          ).join(""),
          semantic_type: message.semanticType,
          correlation_id: message.correlationId,
        },
      });
      if (error?.code === "42501") return failure("forbidden", 403);
      if (error?.code === "55000") return failure("conversation_not_open", 409);
      if (error?.code === "23505") {
        return failure("message_replay_conflict", 409);
      }
      if (error?.code === "22023") return failure("invalid_message_input", 400);
      const row = z.strictObject({
        message_id: z.uuid(),
        duplicate: z.boolean(),
      }).safeParse(data);
      if (error || !row.success) return failure("message_unavailable", 502);
      return Response.json({
        messageId: row.data.message_id,
        duplicate: row.data.duplicate,
      });
    }
    const { data, error } = await deps.create({
      p_user_id: user.id,
      p_originating_channel: input.data.originatingChannel,
      p_manager_code: input.data.managerCode,
      p_subject: input.data.subject,
      p_correlation_id: input.data.correlationId,
    });
    if (error?.code === "42501") return failure("forbidden", 403);
    if (error?.code === "22023") {
      return failure("invalid_conversation_input", 400);
    }
    if (error?.code === "23505") return failure("conversation_conflict", 409);
    const row = result.safeParse(data);
    if (error || !row.success) return failure("conversation_unavailable", 502);
    return Response.json({
      conversationId: row.data.conversation_id,
      created: row.data.created,
    });
  } catch {
    return failure("conversation_unavailable", 502);
  }
}

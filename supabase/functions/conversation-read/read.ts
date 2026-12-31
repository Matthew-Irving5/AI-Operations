import { z } from "npm:zod@4.6.6";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.0";
import { compactLinks, type LinkValidator } from "./links.ts";
import { searchConversations, searchInput } from "./search.ts";

const timestamp = z.iso.datetime({ offset: true });
const cursor = z.strictObject({ at: timestamp, id: z.uuid() });
const limit = z.int().min(1).max(100).default(25);
const query = z.discriminatedUnion("operation", [
  searchInput,
  z.strictObject({
    operation: z.literal("unread"),
    conversationId: z.uuid(),
    seenMessages: z.array(z.uuid()).max(100).default([]),
    seenAttention: z.array(z.uuid()).max(100).default([]),
  }),
  z.strictObject({
    operation: z.literal("list"),
    limit,
    cursor: cursor.extend({ at: timestamp.nullable() }).optional(),
  }),
  z.strictObject({
    operation: z.literal("timeline"),
    conversationId: z.uuid(),
    limit,
    cursor: cursor.optional(),
  }),
]);
const conversation = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  status: z.enum(["open", "closed", "archived"]),
  subject: z.string(),
  current_manager_code: z.string(),
  originating_channel: z.enum(["gmail", "web_chat"]),
  last_message_at: timestamp.nullable(),
  execution_state_summary: z.object({
    state: z.string().max(80).nullable(),
    activeRunId: z.uuid().nullable(),
    updatedAt: timestamp.nullable(),
  }),
});
const message = z.object({
  id: z.uuid(),
  conversation_id: z.uuid(),
  created_at: timestamp,
  body_text: z.string().nullable(),
  manager_code: z.string().nullish(),
  sender_kind: z.string(),
  channel: z.string(),
  semantic_type: z.string(),
  processing_status: z.string(),
});
const columns =
  "id,user_id,status,subject,current_manager_code,originating_channel,last_message_at,execution_state_summary";
const unavailable = () =>
  Response.json({ code: "conversation_unavailable" }, { status: 502 });

// Keep PostgreSQL fractional seconds intact. Only validated ISO timestamps and
// UUIDs reach the PostgREST predicate. Undated conversations follow dated ones.
function before(
  column: "last_message_at" | "created_at",
  at: string,
  id: string,
) {
  return column + ".lt." + at + ",and(" + column + ".eq." + at + ",id.lt." +
    id + ")";
}
export async function readPage(
  db: SupabaseClient,
  owner: string,
  body: unknown,
  linkValidator: LinkValidator,
) {
  const input = query.safeParse(body);
  if (!input.success) {
    return Response.json({ code: "invalid_page" }, { status: 400 });
  }
  const page = input.data;
  if (page.operation === "search") return searchConversations(db, owner, page);
  if (page.operation === "unread") {
    if (page.seenMessages.length + page.seenAttention.length > 100) {
      return Response.json({ code: "invalid_checkpoint" }, { status: 400 });
    }
    const { data, error } = await db.rpc("conversation_unread", {
      p_user_id: owner,
      p_conversation_id: page.conversationId,
      p_seen_messages: page.seenMessages,
      p_seen_attention: page.seenAttention,
    });
    if (error?.code === "42501") {
      return Response.json({ code: "conversation_not_found" }, { status: 404 });
    }
    const result = z.strictObject({
      count: z.int().nonnegative(),
      items: z.array(
        z.strictObject({
          kind: z.enum(["message", "attention"]),
          id: z.uuid(),
        }),
      ).max(100),
    }).refine((r) => r.items.length === Math.min(100, r.count)).safeParse(data);
    return error || !result.success
      ? unavailable()
      : Response.json(result.data);
  }
  const owned = db.from("conversations").select(columns).eq("user_id", owner);
  if (page.operation === "list") {
    const q = owned.order("last_message_at", {
      ascending: false,
      nullsFirst: false,
    }).order("id", { ascending: false }).limit(page.limit + 1);
    if (page.cursor) {
      const { at, id } = page.cursor;
      if (at === null) q.is("last_message_at", null).lt("id", id);
      else q.or(before("last_message_at", at, id) + ",last_message_at.is.null");
    }
    const { data, error } = await q;
    const rows = conversation.array().safeParse(data);
    if (error || !rows.success || rows.data.some((c) => c.user_id !== owner)) {
      return unavailable();
    }
    const items = rows.data.slice(0, page.limit);
    const last = items.at(-1);
    return Response.json({
      items,
      nextCursor: last && rows.data.length > page.limit
        ? { at: last.last_message_at, id: last.id }
        : null,
    });
  }
  const record = await owned.eq("id", page.conversationId).maybeSingle();
  if (record.error) return unavailable();
  if (!record.data) {
    return Response.json({ code: "conversation_not_found" }, { status: 404 });
  }
  const chat = conversation.safeParse(record.data);
  if (
    !chat.success || chat.data.user_id !== owner ||
    chat.data.id !== page.conversationId
  ) return unavailable();
  const q = db.from("conversation_messages")
    .select(
      "id,conversation_id,created_at,body_text,sender_kind,manager_code,channel,semantic_type,processing_status",
    )
    .eq("user_id", owner).eq("conversation_id", page.conversationId)
    .order("created_at", { ascending: false }).order("id", { ascending: false })
    .limit(page.limit + 1);
  if (page.cursor) q.or(before("created_at", page.cursor.at, page.cursor.id));
  const { data, error } = await q;
  const rows = message.array().safeParse(data);
  if (
    error || !rows.success ||
    rows.data.some((m) => m.conversation_id !== page.conversationId)
  ) return unavailable();
  const items = rows.data.slice(0, page.limit);
  const last = items.at(-1);
  let links: ReturnType<typeof compactLinks>;
  try {
    if (items.length) {
      const result = await db.from("conversation_entity_links")
        .select(
          "id,user_id,conversation_id,message_id,entity_type,entity_id,relation,created_at",
        )
        .eq("user_id", owner).eq("conversation_id", page.conversationId)
        .in("message_id", items.map((item) => item.id)).order("id").limit(1000);
      if (
        result.error || !Array.isArray(result.data) ||
        result.data.length >= 1000
      ) return unavailable();
      links = compactLinks(
        result.data,
        owner,
        page.conversationId,
        items.map((item) => item.id),
        linkValidator,
      );
    } else links = new Map();
  } catch {
    return unavailable();
  }
  return Response.json({
    conversation: chat.data,
    items: items.map((item) => ({ ...item, links: links.get(item.id) ?? [] })),
    nextCursor: last && rows.data.length > page.limit
      ? { at: last.created_at, id: last.id }
      : null,
  });
}

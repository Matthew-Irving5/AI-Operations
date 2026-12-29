import { z } from "npm:zod@4.6.6";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.0";

export const searchInput = z.strictObject({
  operation: z.literal("search"),
  query: z.string().trim().min(2).max(100).refine(
    (value) =>
      Array.from(value).every((character) => {
        const code = character.charCodeAt(0);
        return character !== "*" && code >= 32 && code !== 127;
      }),
    "Search contains unsupported characters",
  ),
  limit: z.int().min(1).max(100).default(25),
  cursor: z.uuid().optional(),
});

const resultSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  subject: z.string(),
  status: z.enum(["open", "closed", "archived"]),
  current_manager_code: z.string(),
  originating_channel: z.enum(["gmail", "web_chat"]),
  last_message_at: z.iso.datetime({ offset: true }).nullable(),
});

// PostgREST's logic grammar requires quoted values. Escape LIKE metacharacters
// separately so user input remains a literal substring.
function searchPattern(query: string) {
  return "%" +
    query.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll(
      "_",
      "\\_",
    ) + "%";
}

export async function searchConversations(
  db: SupabaseClient,
  owner: string,
  input: z.infer<typeof searchInput>,
) {
  const pattern = searchPattern(input.query);
  const quoted = '"' + pattern.replace(/\\/g, "\\\\").replace(/"/g, '\\"') +
    '"';
  const q = db.from("conversations")
    .select(
      "id,user_id,subject,status,current_manager_code,originating_channel,last_message_at,matches:conversation_messages(id)",
    )
    .eq("user_id", owner)
    .eq("matches.user_id", owner)
    .in("matches.sender_kind", ["user", "manager"])
    .ilike("matches.body_text", pattern)
    .limit(1, { referencedTable: "matches" })
    .or("subject.ilike." + quoted + ",matches.not.is.null")
    .order("id", { ascending: false })
    .limit(input.limit + 1);
  if (input.cursor) q.lt("id", input.cursor);
  const { data, error } = await q;
  const rows = resultSchema.array().safeParse(data);
  if (
    error || !rows.success || rows.data.some((row) => row.user_id !== owner)
  ) {
    return Response.json({ code: "conversation_unavailable" }, { status: 502 });
  }
  const items = rows.data.slice(0, input.limit);
  return Response.json({
    items,
    nextCursor: rows.data.length > input.limit
      ? items.at(-1)?.id ?? null
      : null,
  });
}

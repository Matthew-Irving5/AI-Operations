import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

const timestamp = z.string().datetime({ offset: true });
const cursor = z.object({ at: timestamp, id: z.string().uuid() });
const conversation = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  status: z.enum(['open', 'closed', 'archived']),
  subject: z.string(),
  current_manager_code: z.string(),
  last_message_at: timestamp.nullable(),
  execution_state_summary: z.object({
    state: z.string().max(80).nullable(),
    activeRunId: z.string().uuid().nullable(),
    updatedAt: timestamp.nullable(),
  }),
});
const timelinePage = z.object({
  conversation,
  items: z.array(
    z.object({
      id: z.string().uuid(),
      conversation_id: z.string().uuid(),
      created_at: timestamp,
      body_text: z.string().nullable(),
      manager_code: z.string().nullish(),
      sender_kind: z.string(),
      channel: z.string(),
      semantic_type: z.string(),
      processing_status: z.string(),
      links: z.array(
        z.object({
          id: z.string().uuid(),
          entityType: z.string(),
          entityId: z.string().uuid(),
          relation: z.enum(['context', 'produced_by', 'supports', 'supersedes']),
        }),
      ),
    }),
  ),
  nextCursor: cursor.nullable(),
});

export type ConversationTimelinePage = z.infer<typeof timelinePage>;
export type ConversationTimelineCursor = z.infer<typeof cursor>;

/** Read the selected conversation through the authenticated Edge boundary. */
export async function readConversationTimeline(
  client: Pick<SupabaseClient, 'functions'>,
  conversationId: string,
  options: { limit?: number; cursor?: ConversationTimelineCursor } = {},
): Promise<ConversationTimelinePage | null> {
  const { data, error } = await client.functions.invoke('conversation-read', {
    body: { operation: 'timeline', conversationId, ...options },
  });
  if (error) return null;
  const page = timelinePage.safeParse(data);
  if (
    !page.success ||
    page.data.conversation.id !== conversationId ||
    page.data.items.some((item) => item.conversation_id !== conversationId)
  )
    return null;
  return page.data;
}

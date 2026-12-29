import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

const timestamp = z.string().datetime({ offset: true });
const cursor = z.object({ at: timestamp.nullable(), id: z.string().uuid() });
const listPage = z.object({
  items: z.array(
    z.object({
      id: z.string().uuid(),
      user_id: z.string().uuid(),
      subject: z.string(),
      status: z.enum(['open', 'closed', 'archived']),
      current_manager_code: z.string(),
      originating_channel: z.enum(['gmail', 'web_chat']),
      last_message_at: timestamp.nullable(),
      execution_state_summary: z.object({
        state: z.string().max(80).nullable(),
        activeRunId: z.string().uuid().nullable(),
        updatedAt: timestamp.nullable(),
      }),
    }),
  ),
  nextCursor: cursor.nullable(),
});

export type ConversationListPage = z.infer<typeof listPage>;
export type ConversationListCursor = z.infer<typeof cursor>;

/** The authenticated client supplies the session for the owner-scoped read. */
export async function listConversations(
  client: Pick<SupabaseClient, 'functions'>,
  options: { limit?: number; cursor?: ConversationListCursor } = {},
): Promise<ConversationListPage | null> {
  const { data, error } = await client.functions.invoke('conversation-read', {
    body: { operation: 'list', ...options },
  });
  if (error) return null;
  const page = listPage.safeParse(data);
  return page.success ? page.data : null;
}

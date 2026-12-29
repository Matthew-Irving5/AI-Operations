import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

const searchPage = z.object({
  items: z.array(
    z.object({
      id: z.string().uuid(),
      user_id: z.string().uuid(),
      subject: z.string(),
      status: z.enum(['open', 'closed', 'archived']),
      current_manager_code: z.string(),
      originating_channel: z.enum(['gmail', 'web_chat']),
      last_message_at: z.string().datetime({ offset: true }).nullable(),
    }),
  ),
  nextCursor: z.string().uuid().nullable(),
});

export type ConversationSearchPage = z.infer<typeof searchPage>;

/** The authenticated Supabase client supplies the caller's session to the Edge Function. */
export async function searchConversations(
  client: Pick<SupabaseClient, 'functions'>,
  query: string,
  options: { limit?: number; cursor?: string } = {},
): Promise<ConversationSearchPage | null> {
  const { data, error } = await client.functions.invoke('conversation-read', {
    body: { operation: 'search', query, ...options },
  });
  if (error) return null;
  const page = searchPage.safeParse(data);
  return page.success ? page.data : null;
}

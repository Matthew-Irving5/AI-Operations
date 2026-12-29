import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

const unreadSummary = z
  .object({
    count: z.number().int().nonnegative(),
    items: z
      .array(z.object({ kind: z.enum(['message', 'attention']), id: z.string().uuid() }))
      .max(100),
  })
  .refine((value) => value.items.length === Math.min(100, value.count));

/** Read the owner's current unread count without recording any receipts. */
export async function readConversationUnread(
  client: Pick<SupabaseClient, 'functions'>,
  conversationId: string,
): Promise<number | null> {
  try {
    const { data, error } = await client.functions.invoke('conversation-read', {
      body: { operation: 'unread', conversationId },
    });
    if (error) return null;
    const result = unreadSummary.safeParse(data);
    return result.success ? result.data.count : null;
  } catch {
    return null;
  }
}

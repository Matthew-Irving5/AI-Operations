import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { readConversationUnread } from './conversation-unread';

const id = '11111111-1111-4111-8111-000000000001';

it('reads unread counts without marking messages seen and rejects invalid or failed reads', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ data: { count: 1, items: [{ kind: 'message', id }] }, error: null })
    .mockResolvedValueOnce({ data: { count: 2, items: [] }, error: null })
    .mockRejectedValueOnce(new Error('private'));
  const client = { functions: { invoke } } as unknown as Pick<SupabaseClient, 'functions'>;
  expect(await readConversationUnread(client, id)).toBe(1);
  expect(invoke).toHaveBeenCalledWith('conversation-read', {
    body: { operation: 'unread', conversationId: id },
  });
  expect(await readConversationUnread(client, id)).toBeNull();
  expect(await readConversationUnread(client, id)).toBeNull();
});

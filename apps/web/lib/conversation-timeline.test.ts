import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { readConversationTimeline } from './conversation-timeline';

const id = '11111111-1111-4111-8111-000000000001';
const messageId = '11111111-1111-4111-8111-000000000002';
const owner = '11111111-1111-4111-8111-000000000003';
const at = '2026-12-22T12:00:00.123456+00:00';
const page = {
  conversation: {
    id,
    user_id: owner,
    status: 'open',
    subject: 'Synthetic subject',
    current_manager_code: 'personal',
    last_message_at: at,
    execution_state_summary: { state: null, activeRunId: null, updatedAt: null },
  },
  items: [
    {
      id: messageId,
      conversation_id: id,
      created_at: at,
      body_text: 'Synthetic message',
      sender_kind: 'user',
      channel: 'web',
      semantic_type: 'message',
      processing_status: 'complete',
      links: [],
    },
  ],
  nextCursor: { at, id: messageId },
};

function client(data: unknown, error: unknown = null) {
  const invoke = vi.fn().mockResolvedValue({ data, error });
  return {
    invoke,
    supabase: { functions: { invoke } } as unknown as Pick<SupabaseClient, 'functions'>,
  };
}

describe('conversation timeline caller', () => {
  it('forwards the selected conversation and precise cursor to the authenticated read', async () => {
    const { invoke, supabase } = client(page);
    expect(
      await readConversationTimeline(supabase, id, { limit: 1, cursor: page.nextCursor }),
    ).toEqual(page);
    expect(invoke).toHaveBeenCalledWith('conversation-read', {
      body: { operation: 'timeline', conversationId: id, limit: 1, cursor: page.nextCursor },
    });
  });

  it('rejects mismatched conversation data, malformed pages and errors', async () => {
    const wrongConversation = client({
      ...page,
      conversation: { ...page.conversation, id: messageId },
    });
    const wrongMessage = client({
      ...page,
      items: [{ ...page.items[0], conversation_id: messageId }],
    });
    expect(await readConversationTimeline(wrongConversation.supabase, id)).toBeNull();
    expect(await readConversationTimeline(wrongMessage.supabase, id)).toBeNull();
    expect(await readConversationTimeline(client({}).supabase, id)).toBeNull();
    expect(
      await readConversationTimeline(client(null, new Error('private')).supabase, id),
    ).toBeNull();
  });
});

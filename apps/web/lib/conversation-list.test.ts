import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { listConversations } from './conversation-list';

const id = '11111111-1111-4111-8111-000000000001';
const owner = '11111111-1111-4111-8111-000000000500';
const at = '2026-12-22T12:00:00.123456+00:00';
const item = {
  id,
  user_id: owner,
  subject: 'Synthetic subject',
  status: 'open',
  current_manager_code: 'personal',
  originating_channel: 'web_chat',
  last_message_at: at,
  execution_state_summary: { state: null, activeRunId: null, updatedAt: null },
};

function client(result: { data: unknown; error: unknown }) {
  const invoke = vi.fn().mockResolvedValue(result);
  return {
    invoke,
    supabase: { functions: { invoke } } as unknown as Pick<SupabaseClient, 'functions'>,
  };
}

describe('conversation list caller', () => {
  it('preserves timestamp precision and forwards the cursor to the authenticated read', async () => {
    const cursor = { at, id };
    const { invoke, supabase } = client({
      data: { items: [item], nextCursor: cursor },
      error: null,
    });
    expect(await listConversations(supabase, { limit: 1, cursor })).toEqual({
      items: [item],
      nextCursor: cursor,
    });
    expect(invoke).toHaveBeenCalledWith('conversation-read', {
      body: { operation: 'list', limit: 1, cursor },
    });
  });

  it('accepts an undated cursor and rejects malformed or failed reads', async () => {
    const undated = client({
      data: { items: [{ ...item, last_message_at: null }], nextCursor: { at: null, id } },
      error: null,
    });
    const malformed = client({ data: { items: [item], nextCursor: id }, error: null });
    const failed = client({ data: null, error: new Error('private') });
    expect((await listConversations(undated.supabase))?.nextCursor).toEqual({ at: null, id });
    expect(await listConversations(malformed.supabase)).toBeNull();
    expect(await listConversations(failed.supabase)).toBeNull();
  });
});

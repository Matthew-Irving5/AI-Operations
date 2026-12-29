import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { searchConversations } from './conversation-search';

const id = '11111111-1111-4111-8111-000000000001';
const owner = '11111111-1111-4111-8111-000000000500';
const item = {
  id,
  user_id: owner,
  subject: 'Synthetic subject',
  status: 'open',
  current_manager_code: 'personal',
  originating_channel: 'gmail',
  last_message_at: null,
};

function client(result: { data: unknown; error: unknown }) {
  const invoke = vi.fn().mockResolvedValue(result);
  return {
    invoke,
    supabase: { functions: { invoke } } as unknown as Pick<SupabaseClient, 'functions'>,
  };
}

describe('conversation search caller', () => {
  it('forwards the search and cursor to the authenticated Edge boundary and projects the page', async () => {
    const { invoke, supabase } = client({
      data: { items: [{ ...item, matches: [{ body_reference: 'private' }] }], nextCursor: id },
      error: null,
    });
    const page = await searchConversations(supabase, 'literal %_ text', { limit: 1, cursor: id });
    expect(invoke).toHaveBeenCalledWith('conversation-read', {
      body: { operation: 'search', query: 'literal %_ text', limit: 1, cursor: id },
    });
    expect(page).toEqual({ items: [item], nextCursor: id });
  });

  it('returns no page on a function error or malformed response', async () => {
    const failed = client({ data: null, error: new Error('private') });
    const malformed = client({ data: { items: [{ id }], nextCursor: null }, error: null });
    expect(await searchConversations(failed.supabase, 'example')).toBeNull();
    expect(await searchConversations(malformed.supabase, 'example')).toBeNull();
  });
});

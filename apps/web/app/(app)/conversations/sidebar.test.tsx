import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import ConversationsPage from './page';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  unread: vi.fn(),
  timeline: vi.fn(),
  client: vi.fn(),
}));
vi.mock('../../../lib/conversation-list', () => ({ listConversations: mocks.list }));
vi.mock('../../../lib/conversation-unread', () => ({ readConversationUnread: mocks.unread }));
vi.mock('../../../lib/conversation-timeline', () => ({ readConversationTimeline: mocks.timeline }));
vi.mock('../../../lib/supabase-server', () => ({ createSupabaseServerClient: mocks.client }));

const id = '11111111-1111-4111-8111-000000000001';
const other = '11111111-1111-4111-8111-000000000002';
const row = {
  id,
  subject: 'Synthetic planning',
  status: 'open',
  current_manager_code: 'personal',
  originating_channel: 'gmail',
  last_message_at: '2026-12-22T12:00:00Z',
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.client.mockResolvedValue({});
  mocks.list.mockResolvedValue({ items: [row], nextCursor: null });
  mocks.unread.mockResolvedValue(2);
});

async function render(thread?: string) {
  vi.stubGlobal('React', React);
  try {
    return renderToStaticMarkup(
      await ConversationsPage({ searchParams: Promise.resolve({ thread }) }),
    );
  } finally {
    vi.unstubAllGlobals();
  }
}

it('shows owner-scoped history, source, recency, unread count and URL selection', async () => {
  const html = await render(id);
  expect(html).toContain('/conversations?thread=' + id);
  expect(html).toContain('aria-current="page"');
  expect(html).toContain('Gmail');
  expect(html).toContain('Personal');
  expect(html).toContain('2 unread');
  expect(html).toContain('Dec 2026');
  expect(mocks.timeline).not.toHaveBeenCalled();
});

it('loads a selected thread outside the first page and rejects invalid selection', async () => {
  mocks.timeline.mockResolvedValue({
    conversation: { ...row, id: other, subject: 'Older thread' },
  });
  expect(await render(other)).toContain('Older thread');
  expect(mocks.timeline).toHaveBeenCalledWith({}, other, { limit: 1 });
  expect(await render('invalid')).toContain('This conversation could not be loaded');
});

it('handles empty history, read failure and unavailable unread state', async () => {
  mocks.list.mockResolvedValueOnce({ items: [], nextCursor: null });
  expect(await render()).toContain('No conversations are available');
  mocks.list.mockResolvedValueOnce(null);
  expect(await render()).toContain('role="alert"');
  mocks.unread.mockResolvedValueOnce(null);
  expect(await render()).toContain('Unread count unavailable');
});

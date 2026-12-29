import Link from 'next/link';
import { listConversations } from '../../../lib/conversation-list';
import {
  conversationLocation,
  parseConversationLocation,
} from '../../../lib/conversation-navigation';
import { searchConversations } from '../../../lib/conversation-search';
import { readConversationTimeline } from '../../../lib/conversation-timeline';
import { readConversationUnread } from '../../../lib/conversation-unread';
import { createSupabaseServerClient } from '../../../lib/supabase-server';
import { ConversationSidebar, managerLabel } from './conversation-sidebar';

export default async function ConversationsPage({
  searchParams,
}: Readonly<{ searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  const params = await searchParams;
  const location = parseConversationLocation(params);
  if (!location) {
    return (
      <>
        <h1>Conversations</h1>
        <p role="alert">
          This conversation view could not be loaded. <Link href="/conversations">Reset view</Link>
        </p>
      </>
    );
  }
  const selectedId = location.thread;
  const client = await createSupabaseServerClient();
  let page:
    | Awaited<ReturnType<typeof listConversations>>
    | Awaited<ReturnType<typeof searchConversations>>;
  try {
    page = location.query
      ? await searchConversations(client, location.query, {
          limit: 25,
          ...(typeof location.cursor === 'string' ? { cursor: location.cursor } : {}),
        })
      : await listConversations(client, {
          limit: 25,
          ...(location.cursor && typeof location.cursor !== 'string'
            ? { cursor: location.cursor }
            : {}),
        });
  } catch {
    page = null;
  }
  if (!page) {
    return (
      <>
        <h1>Conversations</h1>
        <p role="alert">
          Conversations could not be loaded. <a href={conversationLocation(location)}>Try again</a>
        </p>
      </>
    );
  }
  const rows = await Promise.all(
    page.items.map(async (item) => ({
      ...item,
      unreadCount: await readConversationUnread(client, item.id),
    })),
  );
  let selectedThread:
    | { subject: string; current_manager_code: string; status: string }
    | undefined = rows.find((item) => item.id === selectedId);
  let selectedUnavailable = false;
  if (selectedId && !selectedThread) {
    try {
      const timeline = await readConversationTimeline(client, selectedId, { limit: 1 });
      if (timeline) selectedThread = timeline.conversation;
      else selectedUnavailable = true;
    } catch {
      selectedUnavailable = true;
    }
  }
  return (
    <>
      <h1>Conversations</h1>
      <div className="conversation-workspace">
        <section aria-label="Conversation history">
          <h2>History</h2>
          <form action="/conversations" method="get" role="search">
            <label htmlFor="conversation-search">Search conversations</label>
            <input
              id="conversation-search"
              name="q"
              type="search"
              minLength={2}
              maxLength={100}
              defaultValue={location.query ?? ''}
            />
            <button type="submit">Search</button>
            {location.query && <Link href="/conversations">Clear search</Link>}
          </form>
          <ConversationSidebar
            rows={rows}
            selectedId={selectedId}
            location={{ query: location.query, cursor: location.cursor }}
          />
          <nav aria-label="Conversation pages">
            {location.cursor && (
              <Link href={conversationLocation({ query: location.query, thread: selectedId })}>
                First page
              </Link>
            )}
            {page.nextCursor && (
              <Link
                href={conversationLocation({
                  query: location.query,
                  cursor: page.nextCursor,
                  thread: selectedId,
                })}
              >
                Next page
              </Link>
            )}
          </nav>
        </section>
        <section aria-label="Selected conversation" className="conversation-workspace__detail">
          {selectedUnavailable ? (
            <p role="alert">This conversation could not be loaded.</p>
          ) : selectedThread ? (
            <>
              <h2>{selectedThread.subject || 'Untitled conversation'}</h2>
              <p>
                {managerLabel(selectedThread.current_manager_code)} · {selectedThread.status}
              </p>
            </>
          ) : (
            <p>Select a conversation from the history.</p>
          )}
        </section>
      </div>
    </>
  );
}

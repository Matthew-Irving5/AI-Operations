import { z } from 'zod';
import { listConversations } from '../../../lib/conversation-list';
import { readConversationTimeline } from '../../../lib/conversation-timeline';
import { readConversationUnread } from '../../../lib/conversation-unread';
import { createSupabaseServerClient } from '../../../lib/supabase-server';
import { ConversationSidebar, managerLabel } from './conversation-sidebar';

export default async function ConversationsPage({
  searchParams,
}: Readonly<{ searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  const params = await searchParams;
  const selected = z.string().uuid().safeParse(params.thread);
  const selectedId = selected.success ? selected.data : null;
  const client = await createSupabaseServerClient();
  let page: Awaited<ReturnType<typeof listConversations>>;
  try {
    page = await listConversations(client, { limit: 25 });
  } catch {
    page = null;
  }
  if (!page) {
    return (
      <>
        <h1>Conversations</h1>
        <p role="alert">
          Conversations could not be loaded. <a href="/conversations">Try again</a>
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
          <ConversationSidebar rows={rows} selectedId={selectedId} />
        </section>
        <section aria-label="Selected conversation" className="conversation-workspace__detail">
          {(params.thread !== undefined && !selectedId) || selectedUnavailable ? (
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

import Link from 'next/link';
import type { ConversationListPage } from '../../../lib/conversation-list';

export type ConversationSidebarRow = ConversationListPage['items'][number] & {
  unreadCount: number | null;
};

export function conversationTime(value: string | null) {
  return value
    ? new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Europe/London',
      }).format(new Date(value))
    : 'No activity yet';
}

export function managerLabel(code: string) {
  return code
    .replaceAll('_', ' ')
    .replaceAll('-', ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function ConversationSidebar({
  rows,
  selectedId,
}: Readonly<{ rows: ConversationSidebarRow[]; selectedId: string | null }>) {
  if (!rows.length) return <p>No conversations are available yet.</p>;
  return (
    <nav aria-label="Conversation list" className="conversation-sidebar">
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <Link
              href={'/conversations?thread=' + encodeURIComponent(row.id)}
              prefetch={false}
              aria-current={row.id === selectedId ? 'page' : undefined}
              className="conversation-sidebar__link"
            >
              <strong>{row.subject || 'Untitled conversation'}</strong>
              <span>
                {managerLabel(row.current_manager_code)} · {row.status}
              </span>
              <span>
                {row.originating_channel === 'gmail' ? 'Gmail' : 'Web chat'} ·{' '}
                {conversationTime(row.last_message_at)}
              </span>
              <span>
                {row.unreadCount === null
                  ? 'Unread count unavailable'
                  : row.unreadCount + ' unread'}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

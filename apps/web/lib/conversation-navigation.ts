import { z } from 'zod';
import type { ConversationListCursor } from './conversation-list';

const id = z.string().uuid();
const listCursor = z.strictObject({
  at: z.string().datetime({ offset: true }).nullable(),
  id,
});
const searchQuery = z
  .string()
  .trim()
  .min(2)
  .max(100)
  .refine((value) =>
    Array.from(value).every((character) => {
      const code = character.charCodeAt(0);
      return character !== '*' && code >= 32 && code !== 127;
    }),
  );

export function conversationLocation(params: {
  query?: string | null;
  cursor?: ConversationListCursor | string | null;
  thread?: string | null;
}) {
  const search = new URLSearchParams();
  if (params.query) search.set('q', params.query);
  if (params.cursor) {
    search.set(
      'cursor',
      typeof params.cursor === 'string' ? params.cursor : JSON.stringify(params.cursor),
    );
  }
  if (params.thread) search.set('thread', params.thread);
  const suffix = search.toString();
  return '/conversations' + (suffix ? '?' + suffix : '');
}

export function parseConversationLocation(params: Record<string, string | string[] | undefined>) {
  const rawQuery = params.q;
  const query = rawQuery === undefined || rawQuery === '' ? null : searchQuery.safeParse(rawQuery);
  const thread = params.thread === undefined ? null : id.safeParse(params.thread);
  if ((query && !query.success) || (thread && !thread.success)) return null;
  const q = query?.success ? query.data : null;
  const rawCursor = params.cursor;
  let cursor: ConversationListCursor | string | null = null;
  if (rawCursor !== undefined) {
    if (typeof rawCursor !== 'string' || rawCursor.length > 200) return null;
    if (q) {
      const parsed = id.safeParse(rawCursor);
      if (!parsed.success) return null;
      cursor = parsed.data;
    } else {
      try {
        const parsed = listCursor.safeParse(JSON.parse(rawCursor));
        if (!parsed.success) return null;
        cursor = parsed.data;
      } catch {
        return null;
      }
    }
  }
  return { query: q, cursor, thread: thread?.success ? thread.data : null };
}

import { expect, it } from 'vitest';
import { conversationLocation, parseConversationLocation } from './conversation-navigation';

const id = '11111111-1111-4111-8111-000000000001';

it('round-trips list and search locations with selection and precise cursors', () => {
  const cursor = { at: '2026-12-22T12:00:00.123456Z', id };
  for (const location of [
    { query: null, cursor, thread: id },
    { query: 'café & planning', cursor: id, thread: id },
  ]) {
    const url = new URL(conversationLocation(location), 'https://fixture.invalid');
    expect(parseConversationLocation(Object.fromEntries(url.searchParams))).toEqual(location);
  }
});

it('rejects malformed or incompatible cursor and query values', () => {
  for (const params of [
    { cursor: id },
    { q: 'planning', cursor: '{"at":null}' },
    { q: '*' },
    { q: 'a\nb' },
    { thread: ['invalid', id] },
  ]) {
    expect(parseConversationLocation(params)).toBeNull();
  }
});

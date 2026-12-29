import React from 'react';
import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Messages } from './transcript';
import type { ConversationTimelinePage } from '../../../lib/conversation-timeline';

function message(n: number): ConversationTimelinePage['items'][number] {
  return {
    id: String(n),
    conversation_id: 'conversation',
    created_at: new Date(1700000000000 + n).toISOString(),
    body_text: 'Entry ' + n + '.',
    sender_kind: n % 2 ? 'manager' : 'user',
    manager_code: n % 2 ? 'digital_estate' : null,
    channel: n % 2 ? 'gmail' : 'web_chat',
    semantic_type: 'response',
    processing_status: n === 1 ? 'pending' : n === 2 ? 'failed' : 'processed',
    links: [],
  };
}

it('renders 1,000 newest-first records chronologically, preserving channel and processing states', () => {
  const items = Array.from({ length: 1000 }, (_, n) => message(999 - n));
  const html = renderToStaticMarkup(<Messages items={items} context={{}} />);
  expect(html.match(/<article/g)).toHaveLength(1000);
  expect(html.indexOf('Entry 0.')).toBeLessThan(html.indexOf('Entry 999.'));
  expect(items[0]?.id).toBe('999');
  for (const text of ['Pending', 'Failed', 'Digital Estate', 'You', 'Gmail', 'Web Chat'])
    expect(html).toContain(text);
});

it('keeps long responses literal and discloses only mapped work without exposing raw link ids', () => {
  const item = message(3);
  item.body_text = '<script>private()</script>' + 'readable '.repeat(1200);
  item.links = ['report', 'workflow_run', 'action', 'evidence_reference', 'unsupported'].map(
    (entityType, n) => ({
      entityType,
      entityId: 'target' + n,
      id: 'private-link-' + n,
      relation: 'context',
    }),
  );
  const html = renderToStaticMarkup(
    <Messages
      items={[item]}
      context={{
        'action:target2': { label: 'Check statement · pending', href: null },
        'evidence_reference:target3': { label: 'Reviewed source', href: 'https://example.test/' },
      }}
    />,
  );
  expect(html).toContain('&lt;script&gt;');
  expect(html.match(/readable /g)).toHaveLength(1200);
  expect(html).toContain('<details><summary>Linked work (5)</summary>');
  for (const text of [
    '/reports?report=target0',
    '/operations?run=target1',
    'Check statement',
    'Reviewed source',
    'Details unavailable',
  ])
    expect(html).toContain(text);
  expect(html).not.toMatch(/private-link|target4/i);
  expect(html.toLowerCase()).not.toContain('<script');
});

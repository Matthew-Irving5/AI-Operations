import React from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { AttentionLayout, AttentionList } from './attention-layout';
beforeEach(() => {
  vi.stubGlobal('React', React);
});
afterEach(() => {
  vi.unstubAllGlobals();
});
const empty = {
  userId: '11111111-1111-4111-8111-111111111111',
  now: '2027-01-02T10:00:00Z',
  signals: [],
  attention: [],
  planner: [],
  jobs: [],
};
const props = { input: empty, approvals: 0, stale: 0, failed: 0, truncated: false };
it('announces loading without a premature all-clear', () => {
  const html = render(<AttentionLayout {...props} />);
  expect(html).toContain('role="status"');
  expect(html).not.toContain('Nothing needs');
});
it('never reports healthy when data or permission is missing', () => {
  const html = render(<AttentionLayout {...props} input={null} approvals={null} />);
  expect(html).toContain('Attention unavailable');
  expect(html).toContain('Operations status unavailable');
  expect(html).not.toContain('Nothing needs');
});
it('links each stale, approval and failure state to its source', () => {
  const html = render(<AttentionLayout {...props} approvals={3} stale={1} failed={2} />);
  for (const path of ['/approvals', '/operations', '/data-sources'])
    expect(html).toContain('href="' + path + '"');
  expect(html).toContain('Check 1 stale source');
});
it('keeps long lists compact, ordered and keyboard expandable', () => {
  const items = Array.from({ length: 100 }, (_, i) => ({
    key: String(i),
    title: 'Item ' + i,
    action: 'Review',
    changed: true,
    priority: 1,
    deadlineAt: null,
    kind: 'attention',
    href: '/operations',
  }));
  const html = render(<AttentionList items={items} partial />);
  expect(html.match(/<li>/g)).toHaveLength(5);
  expect(html).toContain('Show more (95 remaining)');
  expect(html).toContain('Some items could not be checked');
  expect(html).toContain('New or changed');
  expect(render(<AttentionList items={[]} partial={false} />)).not.toContain('<ol');
});

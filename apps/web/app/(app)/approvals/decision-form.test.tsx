import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ApprovalDecisionForm } from './decision-form';

it('names approval actions with the card subject', () => {
  vi.stubGlobal('React', React);
  try {
    const html = renderToStaticMarkup(
      <ApprovalDecisionForm approvalId="example" title="Review report" />,
    );
    expect(html).toContain('aria-label="Approve Review report"');
    expect(html).toContain('aria-label="Reject Review report"');
  } finally {
    vi.unstubAllGlobals();
  }
});

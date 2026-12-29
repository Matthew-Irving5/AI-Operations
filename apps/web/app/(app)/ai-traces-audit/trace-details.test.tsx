import React from 'react';
import { it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TraceDetails } from './trace-details';
import { safeTraceDetails } from '../../../lib/platform-data';
it('keeps 240 characters inline, disclosing only longer values', () => {
  const render = (n: number) => renderToStaticMarkup(<TraceDetails value={'x'.repeat(n)} />);
  expect(render(240)).not.toContain('<details>');
  expect(render(241)).toContain('<summary>Show redacted details</summary>');
});
it('drops unknown values and rejects malformed known fields', () => {
  expect(safeTraceDetails({ positive: true, token: 'private', prompt: 'private' })).toBe(
    JSON.stringify({ positive: true }, null, 2),
  );
  expect(safeTraceDetails({ feedback_id: 'private' })).toBeUndefined();
});

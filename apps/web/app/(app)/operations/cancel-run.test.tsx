import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { CancelRun } from './cancel-run';

it('identifies the workflow and run in the cancellation button name', () => {
  vi.stubGlobal('React', React);
  try {
    const html = renderToStaticMarkup(<CancelRun runId="run-1" workflow="daily-plan" />);
    expect(html).toContain('aria-label="Cancel run daily-plan (run-1)"');
    expect(html).toContain('>Cancel run</button>');
  } finally {
    vi.unstubAllGlobals();
  }
});

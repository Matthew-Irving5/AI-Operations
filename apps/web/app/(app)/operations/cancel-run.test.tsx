import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { CancelRun, requestCancellation } from './cancel-run';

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
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
it.each([
  [200, { cancelled: true }, 1, 'Cancelled.'],
  [409, { code: 'run_not_cancellable' }, 1, 'changed'],
  [200, { cancelled: false }, 0, 'not confirmed'],
  [500, {}, 0, 'not confirmed'],
] as const)(
  'refreshes only confirmed and stale responses %s',
  async (status, body, count, expected) => {
    const refresh = vi.fn();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(body, { status })));
    try {
      expect(await requestCancellation('synthetic-id', refresh)).toContain(expected);
      expect(refresh).toHaveBeenCalledTimes(count);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

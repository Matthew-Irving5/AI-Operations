import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { DigitalEstateWorkspace } from './digital-estate-workspace';
import { scanPreview, scanPreviewEnabled, type Estate } from './scan-preview';
import { stagingTarget } from '../../../lib/live-e2e-safety';
vi.stubGlobal('React', React);
const example = scanPreview(Date.UTC(2026, 11, 29), false);
function render(data: Estate) {
  return renderToStaticMarkup(<DigitalEstateWorkspace data={data} preview />);
}
it('links verified results and queue receipts without exposing actions', () => {
  const html = render(example);
  for (const text of [
    'Offline',
    'Protocol compatible',
    '2 extra copies',
    'Pending approval',
    'Approved',
    'Queued',
    'Quarantined',
    'Restored',
    'Restore task',
    'Security posture unknown.',
    'href="#restore"',
    'View receipt',
  ])
    expect(html).toContain(text);
  expect(html).not.toContain('worker-status-offline');
  expect(html).not.toContain('<form');
});
it('distinguishes cancelled, old, and absent history', () => {
  expect(render(scanPreview(100000000, true))).toContain('No recent scans');
  expect(render({ ...example, generatedAt: example.generatedAt + 31 * 86400000 })).toContain(
    'No recent scans',
  );
  expect(
    render({
      ...example,
      scans: { data: [], error: null },
      summary: { ...example.summary, totalScans: 0 },
    }),
  ).toContain('No scan has been requested.');
});
it('does not mistake failed reads for empty history or safe posture', () => {
  const html = render({
    ...example,
    evidence: null,
    scans: { data: [], error: 'Denied' },
    devices: { data: [], error: 'Denied' },
  });
  expect(html).toContain('Denied');
  expect(html).toContain('Evidence unavailable');
  expect(html).not.toMatch(/No worker is paired|No scan has been requested|No action plans/);
});
it('requires an exact non-production target and explicit opt-in', () => {
  const env = {
    APP_ENV: 'staging',
    PUBLIC_APP_ORIGIN: stagingTarget.origin,
    NEXT_PUBLIC_SUPABASE_URL: stagingTarget.supabaseUrl,
  };
  expect(scanPreviewEnabled('scan', env)).toBe(true);
  expect(scanPreviewEnabled(undefined, env)).toBe(false);
  for (const key of Object.keys(env))
    expect(scanPreviewEnabled('scan', { ...env, [key]: 'production' })).toBe(false);
  expect(scanPreviewEnabled('scan', { ...env, APP_ENV: 'local' })).toBe(false);
});

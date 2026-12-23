import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { WorkerVersion } from './worker-version';

it('shows the reported worker version', () => {
  const html = renderToStaticMarkup(
    <WorkerVersion
      health={{
        worker_version: '1.2.3',
        received_at: '2026-01-01T00:00:00Z',
        status: { capabilities: [] },
      }}
      healthError={false}
    />,
  );
  expect(html).toContain('Worker version: 1.2.3');
});

it('distinguishes missing reports from failed health lookups', () => {
  expect(renderToStaticMarkup(<WorkerVersion health={null} healthError={false} />)).toContain(
    'not reported',
  );
  expect(renderToStaticMarkup(<WorkerVersion health={null} healthError />)).toContain(
    'unavailable (health lookup failed)',
  );
});

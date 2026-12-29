import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { queueJobSchema } from '../../../lib/platform-data';
import { RunDetail, cancellationReason } from './run-detail';
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const id = '11111111-1111-4111-8111-111111111111';
const time = '2026-12-29T10:00:00Z';
const job = queueJobSchema.parse({
  id,
  run_id: id,
  job_type: 'workflow_execute',
  priority: 1,
  attempt_count: 0,
  maximum_attempts: 3,
  status: 'queued',
  available_at: 'infinity',
  lease_expires_at: null,
  can_cancel: true,
  held: false,
  workflow_runs: {
    status: 'queued',
    trigger: 'test',
    correlation_id: id,
    requested_at: time,
    started_at: null,
    completed_at: null,
    error_code: null,
    workflow_definitions: { code: 'synthetic-workflow' },
    manager: 'systems',
    objective: 'Example',
    parent: id,
    children: [id],
    conversation: id,
    reports: [id],
    steps: [
      {
        sequence: 1,
        code: 'validate',
        status: 'succeeded',
        attempts: 1,
        started: time,
        completed: time,
      },
    ],
    calls: [
      {
        model: 'synthetic-model',
        status: 'failed',
        currency: 'USD',
        cost: '0.000003',
        attempts: 2,
      },
    ],
  },
});
it('only offers cancellation when the snapshot and both records agree', () => {
  expect(cancellationReason(job)).toBeNull();
  for (const change of [
    { can_cancel: false },
    { status: 'leased' },
    { status: 'dead_letter' },
    { held: true },
    { lease_expires_at: time },
    { job_type: 'notification_delivery' },
  ])
    expect(cancellationReason(queueJobSchema.parse({ ...job, ...change }))).toBeTruthy();
});
it('keeps a retry visible without a misleading button and preserves nested links', () => {
  vi.stubGlobal('React', React);
  try {
    const retry = queueJobSchema.parse({
      ...job,
      attempt_count: 1,
      workflow_runs: { ...job.workflow_runs, status: 'running', error_code: 'provider_failed' },
    });
    const html = renderToStaticMarkup(<RunDetail job={retry} />);
    expect(html).toContain('Job queued · Run running');
    expect(html).toContain('provider_failed');
    expect(html).not.toContain('Cancel run');
    for (const path of [
      'operations?run=',
      'conversations?thread=',
      'reports?report=',
      'ai-traces-audit?correlation=',
    ])
      expect(html).toContain('/' + path + id);
    expect(html).toContain('USD 0.000003');
    expect(html).toContain('2 calls');
    expect(html).not.toContain('<details open');
  } finally {
    vi.unstubAllGlobals();
  }
});

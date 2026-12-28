import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tracesData } from '../../../lib/platform-data';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
}));
vi.mock('../../../lib/supabase-server', () => ({
  createSupabaseServerClient: mocks.createClient,
}));

const trace = {
  id: '00000000-0000-4000-8000-000000000001',
  correlation_id: '00000000-0000-4000-8000-000000000002',
  run_id: null,
  step_id: null,
  ai_call_id: null,
  parent_event_id: null,
  environment: 'test',
  build_version: null,
  occurred_at: null,
  outcome: null,
  archive_reference: {
    objectKey: 'private/synthetic-archive',
    sha256: 'a'.repeat(64),
    sizeBytes: 100,
    contentType: 'application/json',
  },
  event_type: 'synthetic_event',
  severity: 'info',
  created_at: '2026-12-01T12:00:00Z',
};

describe('trace list disclosure', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.createClient.mockResolvedValue({ from: mocks.from });
    mocks.from.mockReturnValue({ select: mocks.select });
    mocks.select.mockReturnValue({ order: mocks.order });
    mocks.order.mockReturnValue({ limit: mocks.limit });
  });

  it('returns archive presence without exposing object keys or hashes', async () => {
    mocks.limit.mockResolvedValue({ data: [trace, { ...trace, archive_reference: null }] });
    const result = await tracesData();
    expect(result.error).toBeNull();
    expect(result.data.map((row) => row.hasArchivedPayload)).toEqual([true, false]);
    expect(JSON.stringify(result)).not.toContain('private/synthetic-archive');
    expect(JSON.stringify(result)).not.toContain('a'.repeat(64));
    expect(result.data[0]).not.toHaveProperty('archive_reference');
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith('trace_events');
    expect(mocks.limit).toHaveBeenCalledExactlyOnceWith(100);
  });

  it('bounds a large synthetic list and fails closed on malformed or denied data', async () => {
    mocks.limit.mockResolvedValueOnce({ data: Array.from({ length: 100 }, () => trace) });
    expect((await tracesData()).data).toHaveLength(100);
    mocks.limit.mockResolvedValueOnce({
      data: [{ ...trace, archive_reference: { ...trace.archive_reference, sha256: 'invalid' } }],
    });
    expect(await tracesData()).toEqual({
      data: [],
      error: 'The platform returned an invalid response.',
    });
    mocks.limit.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'private' } });
    expect(await tracesData()).toEqual({ data: [], error: 'Traces could not be loaded.' });
  });
});

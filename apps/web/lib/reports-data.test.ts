import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reportsData } from './platform-data';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
}));
vi.mock('./supabase-server', () => ({ createSupabaseServerClient: mocks.createClient }));

describe('report reads', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.createClient.mockResolvedValue({ from: mocks.from });
    mocks.from.mockReturnValue({ select: mocks.select });
    mocks.select.mockReturnValue({ order: mocks.order });
    mocks.order.mockReturnValue({ limit: mocks.limit });
  });

  it('returns validated report summaries in newest-first order', async () => {
    const report = {
      id: '00000000-0000-4000-8000-000000000001',
      title: 'Synthetic report',
      report_type: 'weekly',
      summary: 'Synthetic summary',
      status: 'validated',
      created_at: '2026-12-01T12:00:00Z',
    };
    mocks.limit.mockResolvedValue({ data: [report], error: null });
    expect(await reportsData()).toEqual({ data: [report], error: null });
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith('reports');
    expect(mocks.select).toHaveBeenCalledExactlyOnceWith(
      'id,run_id,title,report_type,summary,status,created_at',
    );
    expect(mocks.order).toHaveBeenCalledExactlyOnceWith('created_at', { ascending: false });
    expect(mocks.limit).toHaveBeenCalledExactlyOnceWith(50);
  });

  it('distinguishes empty, malformed and denied responses', async () => {
    mocks.limit.mockResolvedValueOnce({ data: [], error: null });
    expect(await reportsData()).toEqual({ data: [], error: null });
    mocks.limit.mockResolvedValueOnce({ data: [{ id: 'invalid' }], error: null });
    expect(await reportsData()).toEqual({
      data: [],
      error: 'The platform returned an invalid response.',
    });
    mocks.limit.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
    expect(await reportsData()).toEqual({ data: [], error: 'Reports could not be loaded.' });
  });
});

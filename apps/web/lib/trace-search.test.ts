import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tracesData } from './platform-data';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
}));
vi.mock('./supabase-server', () => ({ createSupabaseServerClient: mocks.createClient }));

describe('trace correlation search', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.createClient.mockResolvedValue({ from: mocks.from });
    mocks.from.mockReturnValue({ select: mocks.select });
    mocks.select.mockReturnValue({ eq: mocks.eq, order: mocks.order });
    mocks.eq.mockReturnValue({ order: mocks.order });
    mocks.order.mockReturnValue({ limit: mocks.limit });
    mocks.limit.mockResolvedValue({ data: [], error: null });
  });

  it('filters a validated correlation ID before ordering and limiting', async () => {
    const id = '00000000-0000-4000-8000-000000000001';
    expect(await tracesData(id)).toEqual({ data: [], error: null });
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith('trace_events');
    expect(mocks.eq).toHaveBeenCalledExactlyOnceWith('correlation_id', id);
    expect(mocks.order).toHaveBeenCalledExactlyOnceWith('created_at', { ascending: false });
    expect(mocks.limit).toHaveBeenCalledExactlyOnceWith(100);
  });

  it('rejects malformed or repeated filters before creating a client', async () => {
    for (const value of ['not-a-uuid', 'x'.repeat(10000), ['a', 'b']]) {
      expect(await tracesData(value)).toEqual({ data: [], error: 'Enter a valid correlation ID.' });
    }
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('keeps the bounded unfiltered list for an empty search', async () => {
    expect(await tracesData('')).toEqual({ data: [], error: null });
    expect(mocks.eq).not.toHaveBeenCalled();
    expect(mocks.limit).toHaveBeenCalledExactlyOnceWith(100);
  });

  it('combines filters before limiting and includes the entire final minute', async () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const query = {
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lt: vi.fn().mockReturnThis(),
      order: mocks.order,
    };
    mocks.select.mockReturnValue(query);
    await tracesData(id, {
      run: id,
      severity: 'warning',
      from: '2026-12-29T13:00',
      to: '2026-12-29T13:59',
    });
    expect(query.eq.mock.calls).toEqual([
      ['correlation_id', id],
      ['run_id', id],
      ['severity', 'warning'],
    ]);
    expect(query.gte).toHaveBeenCalledWith('created_at', '2026-12-29T13:00:00Z');
    expect(query.lt).toHaveBeenCalledWith('created_at', '2026-12-29T14:00:00.000Z');
  });
  it('rejects ambiguous and invalid filters before querying', async () => {
    for (const filters of [
      { run: 'invalid' },
      { severity: ['error', 'info'] },
      { severity: 'bad' },
      { from: '2026-02-30T12:00' },
      { from: '2026-01-01T02:00', to: '2026-01-01T01:00' },
    ]) {
      expect((await tracesData(undefined, filters)).error).toBeTruthy();
    }
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
});

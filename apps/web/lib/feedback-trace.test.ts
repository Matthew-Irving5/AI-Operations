import { beforeEach, describe, expect, it, vi } from 'vitest';
import { feedbackData } from './platform-data';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
}));
vi.mock('./supabase-server', () => ({ createSupabaseServerClient: mocks.createClient }));

const id = '00000000-0000-4000-8000-000000000001';
const feedback = {
  id,
  positive: false,
  categories: ['Evidence'],
  status: 'recorded',
  created_at: '2026-12-01T12:00:00Z',
  reports: {
    title: 'Synthetic report',
    report_type: 'weekly',
    workflow_runs: { correlation_id: id },
  },
};

describe('feedback trace context', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.createClient.mockResolvedValue({ from: mocks.from });
    mocks.from.mockReturnValue({ select: mocks.select });
    mocks.select.mockReturnValue({ order: mocks.order });
    mocks.order.mockReturnValue({ limit: mocks.limit });
  });

  it('reads the existing report and workflow correlation relationship', async () => {
    mocks.limit.mockResolvedValue({ data: [feedback], error: null });
    expect(await feedbackData()).toEqual({ data: [feedback], error: null });
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith('feedback');
    expect(mocks.select).toHaveBeenCalledExactlyOnceWith(
      'id,report_id,positive,categories,status,created_at,reports(title,report_type,workflow_runs(correlation_id,workflow_definitions(code)))',
    );
    expect(mocks.limit).toHaveBeenCalledExactlyOnceWith(50);
  });

  it('accepts missing links and rejects malformed correlation IDs', async () => {
    const unlinked = { ...feedback, reports: null };
    const noRun = { ...feedback, reports: { ...feedback.reports, workflow_runs: null } };
    mocks.limit.mockResolvedValueOnce({ data: [unlinked, noRun], error: null });
    expect(await feedbackData()).toEqual({ data: [unlinked, noRun], error: null });
    mocks.limit.mockResolvedValueOnce({
      data: [
        {
          ...feedback,
          reports: { ...feedback.reports, workflow_runs: { correlation_id: '?token=private' } },
        },
      ],
      error: null,
    });
    expect(await feedbackData()).toEqual({
      data: [],
      error: 'The platform returned an invalid response.',
    });
  });
});

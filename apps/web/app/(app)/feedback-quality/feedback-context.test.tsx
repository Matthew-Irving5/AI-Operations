import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import FeedbackPage from './page';
import { feedbackData, feedbackEvaluations } from '../../../lib/platform-data';
import { reportSectionsWithCitations } from '../../../lib/report-citations';
vi.mock('../../../lib/platform-data', () => ({
  feedbackData: vi.fn(),
  feedbackEvaluations: vi.fn(),
}));
vi.mock('../../../lib/report-citations', () => ({ reportSectionsWithCitations: vi.fn() }));
it('scopes the report, evaluation, evidence and trace without treating a rating as an evaluation', async () => {
  const report = '29122026-0166-4000-8000-000000000002';
  const item = {
    id: 'one',
    positive: true,
    categories: [],
    status: 'recorded',
    created_at: '2026-12-29T12:00:00Z',
  };
  vi.mocked(feedbackData).mockResolvedValue({
    data: [
      {
        ...item,
        report_id: report,
        reports: {
          title: 'QA',
          report_type: 'weekly',
          workflow_runs: {
            correlation_id: 'correlation',
            workflow_definitions: { code: 'systems' },
          },
        },
      },
      { ...item, id: 'two', reports: null },
    ],
    error: null,
  });
  vi.mocked(feedbackEvaluations).mockResolvedValue({
    data: [{ feedback_id: 'one', passed: false }],
    error: null,
  });
  vi.mocked(reportSectionsWithCitations).mockResolvedValue({ data: [], error: null });
  const html = renderToStaticMarkup(
    await FeedbackPage({ searchParams: Promise.resolve({ report }) }),
  );
  expect(feedbackData).toHaveBeenCalledWith(report);
  expect(reportSectionsWithCitations).toHaveBeenCalledWith([report]);
  for (const text of [
    'Capability: systems',
    'Prompt evaluation: Failed',
    'No recorded result',
    'No linked evidence',
    '/ai-traces-audit?correlation=correlation',
  ])
    expect(html).toContain(text);
});

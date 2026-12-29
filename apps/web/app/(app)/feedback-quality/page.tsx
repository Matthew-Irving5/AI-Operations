import React from 'react';
import { reportSectionsWithCitations } from '../../../lib/report-citations';
import { feedbackData, feedbackEvaluations } from '../../../lib/platform-data';

export default async function FeedbackPage({
  searchParams,
}: {
  searchParams: Promise<{ report?: string | string[] }>;
}) {
  const { data: feedback, error } = await feedbackData((await searchParams).report);
  const [evaluations, sections] = await Promise.all([
    feedbackEvaluations(feedback.map((item) => item.id)),
    reportSectionsWithCitations(
      feedback.flatMap((item) => (item.report_id ? [item.report_id] : [])),
    ),
  ]);
  return (
    <>
      <h1>Feedback &amp; Quality</h1>
      <p className="notice">
        Feedback is versioned evidence for quality review; it cannot directly change a production
        prompt.
      </p>
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      {error ? null : feedback.length === 0 ? (
        <p className="card">No feedback has been submitted.</p>
      ) : (
        <section className="stack" aria-label="Feedback">
          {feedback.map((item) => {
            const results = evaluations.data
              .filter((row) => row.feedback_id === item.id)
              .map((row) => (row.passed ? 'Passed' : 'Failed'));
            const evidence = sections.data
              .filter((section) => section.report_id === item.report_id)
              .flatMap((section) => section.citations);
            return (
              <article className="card" key={item.id}>
                <div className="label">
                  {item.status} ·{' '}
                  {new Date(item.created_at).toLocaleString('en-GB', { timeZone: 'Europe/London' })}
                </div>
                <h2>{item.reports?.title ?? 'Workflow feedback'}</h2>
                {item.reports ? <p>Report type: {item.reports.report_type}</p> : null}
                <p>
                  Capability:{' '}
                  {item.reports?.workflow_runs?.workflow_definitions?.code ?? 'Not linked'}
                </p>
                <p>
                  Prompt evaluation:{' '}
                  {evaluations.error ?? (results.join(', ') || 'No recorded result')}
                </p>
                {sections.error ? (
                  <p role="alert">Evidence could not be loaded.</p>
                ) : evidence.length ? (
                  <ul>
                    {evidence.map((citation, i) => (
                      <li key={citation.id + i}>
                        <a href={citation.href}>{citation.title}</a>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No linked evidence.</p>
                )}
                {item.reports?.workflow_runs ? (
                  <p>
                    <a
                      href={`/ai-traces-audit?correlation=${item.reports.workflow_runs.correlation_id}`}
                    >
                      View workflow trace
                    </a>
                  </p>
                ) : null}
                <p>
                  {item.positive ? 'Helpful' : 'Needs improvement'} ·{' '}
                  {item.categories.join(', ') || 'No categories'}
                </p>
              </article>
            );
          })}
        </section>
      )}
    </>
  );
}

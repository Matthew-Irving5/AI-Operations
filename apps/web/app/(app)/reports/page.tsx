import Link from 'next/link';
import { deliveryStateData, feedbackCategoriesData, reportsData } from '../../../lib/platform-data';
import { reportSectionsWithCitations } from '../../../lib/report-citations';
import { FeedbackForm } from './feedback-form';

export default async function ReportsPage({
  searchParams,
}: { searchParams?: Promise<{ report?: string | string[] }> } = {}) {
  const reportId = (await searchParams)?.report;
  const [{ data: reports, error }, { data: categories }, deliveries] = await Promise.all([
    reportsData(reportId),
    feedbackCategoriesData(),
    deliveryStateData(),
  ]);
  const sections = await reportSectionsWithCitations(reports.map((report) => report.id));
  return (
    <>
      <h1>Reports</h1>
      {reportId ? <Link href="/reports">All reports</Link> : null}
      <p className="notice">
        Validated reports retain their correlation, prompt, model, evidence, and feedback context.
      </p>
      {deliveries.error ? <p role="alert">{deliveries.error}</p> : null}{' '}
      {sections.error ? <p role="alert">{sections.error}</p> : null}
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      {reports.length === 0 ? (
        <p className="card">No validated reports are available yet.</p>
      ) : (
        <section className="stack" aria-label="Reports">
          {reports.map((report) => (
            <article className="card" key={report.id}>
              <div className="label">
                {report.status} ·{' '}
                {new Date(report.created_at).toLocaleString('en-GB', { timeZone: 'Europe/London' })}
              </div>
              <h2>{report.title}</h2>
              <p>
                <a href={'/feedback-quality?report=' + report.id}>View feedback</a>
                {report.run_id ? (
                  <>
                    {' '}
                    · <a href={'/ai-traces-audit?run=' + report.run_id}>View run trace</a>
                  </>
                ) : null}
              </p>
              <p>{report.summary}</p>
              {sections.data
                .filter((section) => section.report_id === report.id)
                .map((section) => (
                  <section key={section.id}>
                    <h3>{section.title}</h3>
                    <p>{section.content}</p>
                    {section.citations.length > 0 ? (
                      <ul aria-label="Supporting sources">
                        {section.citations.map((citation) => (
                          <li key={citation.id}>
                            <a href={citation.href} rel="noreferrer">
                              {citation.title}
                            </a>
                            {citation.expiresAt && Date.parse(citation.expiresAt) <= Date.now()
                              ? ' · Source expired'
                              : null}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </section>
                ))}
              {!sections.error &&
              sections.data.some((section) => section.report_id === report.id) &&
              !sections.data.some(
                (section) => section.report_id === report.id && section.citations.length > 0,
              ) ? (
                <p>No linked external sources available for this report.</p>
              ) : null}
              {deliveries.data
                .filter((row) => row.report_id === report.id)
                .map((row) => (
                  <p key={row.notification_id}>
                    Email delivery · {row.delivery_status} ·{' '}
                    {new Date(row.sent_at ?? row.recorded_at).toLocaleString('en-GB', {
                      timeZone: 'Europe/London',
                    })}
                    {row.actionHref ? (
                      <>
                        {' '}
                        · <Link href={row.actionHref}>View action</Link>
                      </>
                    ) : null}
                  </p>
                ))}
              <FeedbackForm
                reportId={report.id}
                categories={categories
                  .filter((category) => category.workflow_code === report.report_type)
                  .map((category) => category.label)}
              />
            </article>
          ))}
        </section>
      )}
    </>
  );
}

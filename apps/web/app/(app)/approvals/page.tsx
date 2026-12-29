import { approvalsData } from '../../../lib/platform-data';
import { approvalPreviewEnabled, approvalPreviewRows } from './approval-preview';
import { ApprovalDecisionForm } from './decision-form';

export default async function ApprovalsPage({
  searchParams,
}: Readonly<{ searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  const preview = approvalPreviewEnabled((await searchParams).qa, process.env);
  const { data: approvals, error } = preview
    ? { data: approvalPreviewRows, error: null }
    : await approvalsData();
  return (
    <>
      <h1>Approvals</h1>
      {preview ? (
        <p className="notice">
          Staging preview. These synthetic approvals cannot submit decisions.
        </p>
      ) : (
        <p className="notice">
          Approving or rejecting a sensitive action requires MFA completed within the last five
          minutes.
        </p>
      )}
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : null}
      {approvals.length === 0 ? (
        <p className="card">No approvals are waiting for a decision.</p>
      ) : (
        <section className="stack" aria-label="Approvals">
          {approvals.map((approval) => (
            <article className="card" key={approval.id}>
              <div className="label">
                {approval.decision} · expires{' '}
                {new Date(approval.expires_at).toLocaleString('en-GB', {
                  timeZone: 'Europe/London',
                })}
              </div>
              <h2>{approval.actions?.title ?? 'Sensitive action'}</h2>
              <p>
                Risk: {approval.actions?.risk_class ?? 'unknown'} · Required assurance:{' '}
                {approval.required_aal}
              </p>
              {approval.decision === 'pending' ? (
                <ApprovalDecisionForm
                  approvalId={approval.id}
                  title={approval.actions?.title ?? 'Sensitive action'}
                  previewOnly={preview}
                />
              ) : null}
            </article>
          ))}
        </section>
      )}
    </>
  );
}

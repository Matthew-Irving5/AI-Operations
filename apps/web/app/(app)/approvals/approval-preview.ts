import { stagingTarget } from '../../../lib/live-e2e-safety';

export function approvalPreviewEnabled(
  query: string | string[] | undefined,
  env: Record<string, string | undefined>,
): boolean {
  return (
    query === 'approvals' &&
    env.APP_ENV === 'staging' &&
    env.PUBLIC_APP_ORIGIN === stagingTarget.origin &&
    env.NEXT_PUBLIC_SUPABASE_URL === stagingTarget.supabaseUrl
  );
}

// These records exist only in the rendered preview. They have no backing actions.
export const approvalPreviewRows = [
  {
    id: 'preview-report',
    decision: 'pending',
    required_aal: 'aal2',
    expires_at: '2099-01-01T12:00:00Z',
    actions: { title: 'Review synthetic report', risk_class: 'low' },
  },
  {
    id: 'preview-schedule',
    decision: 'pending',
    required_aal: 'aal2',
    expires_at: '2099-01-02T12:00:00Z',
    actions: { title: 'Review synthetic schedule', risk_class: 'low' },
  },
];

import { describe, expect, it } from 'vitest';
import { stagingTarget } from '../../../lib/live-e2e-safety';
import { approvalPreviewEnabled, approvalPreviewRows } from './approval-preview';

const staging = {
  APP_ENV: 'staging',
  PUBLIC_APP_ORIGIN: stagingTarget.origin,
  NEXT_PUBLIC_SUPABASE_URL: stagingTarget.supabaseUrl,
};

describe('approval preview', () => {
  it('requires explicit opt-in and the fixed staging deployment', () => {
    expect(approvalPreviewEnabled('approvals', staging)).toBe(true);
    expect(approvalPreviewEnabled(undefined, staging)).toBe(false);
    expect(approvalPreviewEnabled(['approvals'], staging)).toBe(false);
    expect(approvalPreviewEnabled('approvals', { ...staging, APP_ENV: 'production' })).toBe(false);
    expect(approvalPreviewEnabled('approvals', { ...staging, PUBLIC_APP_ORIGIN: '' })).toBe(false);
    expect(approvalPreviewEnabled('approvals', { ...staging, NEXT_PUBLIC_SUPABASE_URL: '' })).toBe(
      false,
    );
  });

  it('provides distinct pending synthetic subjects', () => {
    expect(approvalPreviewRows.map((row) => row.decision)).toEqual(['pending', 'pending']);
    expect(new Set(approvalPreviewRows.map((row) => row.actions.title)).size).toBe(2);
    expect(new Set(approvalPreviewRows.map((row) => row.id)).size).toBe(2);
  });
});

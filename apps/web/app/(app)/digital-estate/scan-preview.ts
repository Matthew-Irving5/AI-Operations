import type { digitalEstateData } from '../../../lib/platform-data';
import { stagingTarget } from '../../../lib/live-e2e-safety';
export type Estate = Awaited<ReturnType<typeof digitalEstateData>>;
export function scanPreviewEnabled(
  query: string | string[] | undefined,
  env: Record<string, string | undefined>,
) {
  const local = /^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/;
  return (
    query === 'scan' &&
    ((env.APP_ENV === 'staging' &&
      env.PUBLIC_APP_ORIGIN === stagingTarget.origin &&
      env.NEXT_PUBLIC_SUPABASE_URL === stagingTarget.supabaseUrl) ||
      (env.APP_ENV === 'local' &&
        local.test(env.PUBLIC_APP_ORIGIN ?? '') &&
        local.test(env.NEXT_PUBLIC_SUPABASE_URL ?? '')))
  );
}
export function scanPreview(now: number, filtered: boolean): Estate {
  const date = new Date(now - 3600000).toISOString();
  const id = (n: number) => 'aaaaaaaa-aaaa-4aaa-8aaa-' + String(n).padStart(12, '0');
  return {
    generatedAt: now,
    devices: {
      error: null,
      data: [
        {
          id: id(1),
          label: 'Synthetic laptop',
          state: 'offline',
          paired_at: date,
          revoked_at: null,
          public_key_b64: '',
          last_heartbeat_at: date,
          health_error: false,
          health: {
            received_at: date,
            worker_version: '1.0.0',
            status: {
              capabilities: ['scan'],
              compatibility: {
                compatible: true,
                minimumVersion: '1.0.0',
                actualVersion: '1.0.0',
                requiredCapabilities: ['scan'],
                actualCapabilities: ['scan'],
              },
            },
          },
        },
      ],
    },
    scans: {
      error: null,
      data: [
        {
          id: id(2),
          device_id: id(1),
          scan_kind: 'deep',
          status: filtered ? 'cancelled' : 'complete',
          progress: 100,
          result_verified_at: filtered ? null : date,
          created_at: date,
          completed_at: date,
        },
      ],
    },
    summary: { pairedDevices: 1, totalScans: 1, last30DaysScans: 1, pendingScans: 0 },
    evidence: {
      results: filtered
        ? []
        : [
            {
              id: id(2),
              run_id: id(3),
              bytes: 5242880,
              duplicates: 2,
              findings: ['storage / low'],
            },
          ],
      actions: filtered
        ? []
        : ['proposed', 'approved', 'queued', 'quarantined', 'restored'].map((state, i) => ({
            id: id(10 + i),
            scan_id: id(2),
            task: i >= 2 ? id(20 + i) : null,
            operation: i >= 2 ? 'quarantine' : null,
            state,
            consumed_at: i >= 3 ? date : null,
            restored_by: i === 4 ? id(30) : null,
            purge_after: i >= 3 ? new Date(now + 30 * 86400000).toISOString() : null,
          })),
    },
  };
}

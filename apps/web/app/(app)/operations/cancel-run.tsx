'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

export async function requestCancellation(runId: string, refresh: () => void) {
  try {
    const response = await fetch('/api/workflows/cancel', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ runId }),
    });
    if (response.status === 409) {
      refresh();
      return 'The run changed and can no longer be cancelled.';
    }
    if (response.ok && (await response.json())?.cancelled === true) {
      refresh();
      return 'Cancelled.';
    }
    return 'Cancellation was not confirmed. Check the latest run state.';
  } catch {
    return 'Cancellation was not confirmed. Check your connection and refresh.';
  }
}
export function CancelRun({ runId, workflow }: Readonly<{ runId: string; workflow: string }>) {
  const [status, setStatus] = useState('');
  const pending = useRef(false);
  const router = useRouter();
  async function cancel() {
    if (pending.current) return;
    pending.current = true;
    setStatus('Cancelling…');
    const result = await requestCancellation(runId, () => router.refresh());
    pending.current = !result.startsWith('Cancellation was not confirmed');
    setStatus(result);
  }
  return (
    <div>
      <p>Cancelling stops this queued run. Completed outputs are kept.</p>
      <button
        type="button"
        disabled={status !== '' && !status.startsWith('Cancellation was not confirmed')}
        aria-label={`Cancel run ${workflow} (${runId})`}
        onClick={cancel}
      >
        Cancel run
      </button>
      <span role="status"> {status}</span>
    </div>
  );
}

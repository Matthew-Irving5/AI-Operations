import React from 'react';
import type { WorkerDevice } from '../../../lib/platform-data';

export function WorkerVersion({
  health,
  healthError,
}: Readonly<{ health: WorkerDevice['health']; healthError: boolean }>): React.ReactElement {
  const version = healthError
    ? 'unavailable (health lookup failed)'
    : health?.worker_version || 'not reported';

  return <p>Worker version: {version}</p>;
}

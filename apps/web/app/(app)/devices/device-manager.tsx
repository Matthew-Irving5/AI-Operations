'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { confirmsDeviceRevocation } from '../../../lib/device-revocation-result';
import { startDeviceStatusRefresh } from '../../../lib/device-status-refresh';
import type { WorkerDevice } from '../../../lib/platform-data';
import { titleCase, workerDisplayState } from '../../../lib/worker-state';
import { WorkerVersion } from './worker-version';

type Device = WorkerDevice;
type ApiResult = {
  code?: string;
  stage?: string;
  requestId?: string;
  diagnostic?: {
    code?: string;
    stage?: string;
    httpStatus?: number;
    requestId?: string;
    detail?: string;
    remediation?: string;
  };
  device?: { id: string; pairingExpiresAt: string };
  pairingCode?: string;
};

const registerKey = 'worker_device_register_intent';
const revokeKey = 'worker_device_revoke_intent';
const gateKey = 'mfa_job_gate';

function storageStores(): Storage[] {
  const stores: Storage[] = [];
  for (const name of ['sessionStorage', 'localStorage'] as const) {
    try {
      stores.push(window[name]);
    } catch {
      // Try the other storage backend.
    }
  }
  return stores;
}

function setHandoff(key: string, value: string) {
  for (const storage of storageStores()) {
    try {
      storage.setItem(key, value);
    } catch {
      // The resumed page below reports a precise handoff error if storage is
      // unavailable. Never put the pairing code or private key in storage.
    }
  }
}

function readHandoff(key: string): string | null {
  for (const storage of storageStores()) {
    try {
      const value = storage.getItem(key);
      if (value) return value;
    } catch {
      // Try the other storage backend.
    }
  }
  return null;
}

function clearHandoff(key: string) {
  for (const storage of storageStores()) {
    try {
      storage.removeItem(key);
    } catch {
      // Best-effort cleanup only.
    }
  }
}

function errorText(body: ApiResult | null, status: number, stage: string) {
  const diagnostic = body?.diagnostic;
  const code = diagnostic?.code ?? body?.code ?? `http_${status}`;
  const boundary = diagnostic?.stage ?? body?.stage ?? stage.toLowerCase();
  const requestId = diagnostic?.requestId ?? body?.requestId ?? 'unavailable';
  return [
    `${stage} failed: ${code}`,
    `stage=${boundary}`,
    `status=${diagnostic?.httpStatus ?? status}`,
    `requestId=${requestId}`,
    diagnostic?.detail,
    diagnostic?.remediation,
  ]
    .filter(Boolean)
    .join(' | ');
}

export function DeviceManager({
  devices,
  currentTimeMs,
  workerStartCommand,
}: Readonly<{
  devices: Device[];
  currentTimeMs: number;
  workerStartCommand: string;
}>) {
  const router = useRouter();
  const [isRefreshing, startRefresh] = useTransition();
  const [label, setLabel] = useState('Windows PC');
  const [publicKey, setPublicKey] = useState('');
  const [message, setMessage] = useState('');
  const [controlState, setControlState] = useState<Record<string, string>>({});
  const [controlTargets, setControlTargets] = useState<
    Record<string, 'active' | 'online' | 'offline'>
  >({});
  const [pairing, setPairing] = useState<{
    deviceId: string;
    code: string;
    expiresAt: string;
  } | null>(null);
  const [pairingSeconds, setPairingSeconds] = useState<number | null>(null);

  useEffect(() => {
    if (!pairing) {
      window.setTimeout(() => setPairingSeconds(null), 0);
      return;
    }
    const update = () =>
      setPairingSeconds(
        Math.max(0, Math.ceil((Date.parse(pairing.expiresAt) - Date.now()) / 1000)),
      );
    const initial = window.setTimeout(update, 0);
    const interval = window.setInterval(update, 1000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }, [pairing]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const resume = params.get('resume');
    if (resume !== 'worker_register' && resume !== 'worker_revoke') return;
    const intentKey = resume === 'worker_register' ? registerKey : revokeKey;
    const rawGate = readHandoff(gateKey);
    const rawIntent = readHandoff(intentKey);
    if (!rawGate || !rawIntent) {
      window.setTimeout(
        () =>
          setMessage(
            `MFA succeeded, but the ${!rawGate ? 'one-time gate' : 'device registration intent'} was not available when Devices resumed (handoff_missing). The registration request was not sent. Start registration again in this same browser.`,
          ),
        0,
      );
      return;
    }
    try {
      const gate = JSON.parse(rawGate) as { job?: string; id?: string };
      const intent = JSON.parse(rawIntent) as {
        label?: string;
        publicKeyB64?: string;
        deviceId?: string;
      };
      const expected =
        resume === 'worker_register' ? 'worker_device_register' : 'worker_device_revoke';
      if (gate.job !== expected || !gate.id) throw new Error('invalid_gate');
      void (async () => {
        const endpoint =
          resume === 'worker_register' ? '/api/devices/register' : '/api/devices/revoke';
        const body =
          resume === 'worker_register'
            ? { label: intent.label, publicKeyB64: intent.publicKeyB64, mfaGateId: gate.id }
            : { deviceId: intent.deviceId, mfaGateId: gate.id };
        const clientRequestId = crypto.randomUUID();
        try {
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-client-request-id': clientRequestId,
            },
            body: JSON.stringify(body),
          });
          const result = (await response.json().catch(() => null)) as ApiResult | null;
          if (!response.ok) {
            const requestId =
              result?.requestId ?? response.headers.get('x-request-id') ?? undefined;
            setMessage(
              errorText(
                requestId ? { ...(result ?? {}), requestId } : result,
                response.status,
                resume === 'worker_register' ? 'Registration' : 'Revocation',
              ),
            );
            return;
          }
          clearHandoff(gateKey);
          clearHandoff(intentKey);
          if (resume === 'worker_revoke' && !confirmsDeviceRevocation(result, intent.deviceId)) {
            setMessage(
              'Revocation could not be confirmed. Refresh device status before trying again.',
            );
            return;
          }
          if (resume === 'worker_register' && result?.device && result.pairingCode) {
            setPairing({
              deviceId: result.device.id,
              code: result.pairingCode,
              expiresAt: result.device.pairingExpiresAt,
            });
            setMessage(
              'Registration succeeded. Pair the worker locally before the code expires, then refresh this page.',
            );
          } else if (resume === 'worker_revoke') {
            setMessage('Device revoked. The worker will be rejected on its next request.');
            router.refresh();
          } else {
            setMessage(
              'Registration could not be confirmed. Refresh device status before trying again.',
            );
          }
        } catch {
          setMessage(
            `${resume === 'worker_register' ? 'Registration' : 'Revocation'} request failed (network_error). Request ID: ${clientRequestId}. The one-time gate was preserved; refresh this page once to retry.`,
          );
        }
      })();
    } catch {
      window.setTimeout(
        () => setMessage('The saved device operation was invalid. Start again.'),
        0,
      );
    }
  }, [router]);

  function startRegistration() {
    if (!label.trim() || !publicKey.trim()) return;
    setHandoff(registerKey, JSON.stringify({ label, publicKeyB64: publicKey.trim() }));
    window.location.assign(
      '/mfa?returnTo=%2Fdevices%3Fresume%3Dworker_register&job=worker_device_register',
    );
  }

  function startRevoke(deviceId: string) {
    setHandoff(revokeKey, JSON.stringify({ deviceId }));
    window.location.assign(
      '/mfa?returnTo=%2Fdevices%3Fresume%3Dworker_revoke&job=worker_device_revoke',
    );
  }

  function checkConnection() {
    startRefresh(() => router.refresh());
  }

  const hasVisibleDevices = devices.some((device) => device.state !== 'revoked');

  useEffect(() => {
    if (!hasVisibleDevices || Object.keys(controlTargets).length > 0) return;
    return startDeviceStatusRefresh(() => router.refresh());
  }, [controlTargets, hasVisibleDevices, router]);

  useEffect(() => {
    const waitingForControl = Object.keys(controlTargets).length > 0;
    if (!waitingForControl) return;
    const interval = window.setInterval(() => {
      startRefresh(() => router.refresh());
    }, 10000);
    return () => window.clearInterval(interval);
  }, [controlTargets, router, startRefresh]);

  useEffect(() => {
    const confirmed = Object.entries(controlTargets).filter(([deviceId, target]) => {
      const device = devices.find((candidate) => candidate.id === deviceId);
      return device ? workerDisplayState(device, currentTimeMs) === target : false;
    });
    if (confirmed.length === 0) return;
    const timer = window.setTimeout(() => {
      setControlTargets((current) => {
        const next = { ...current };
        for (const [deviceId] of confirmed) delete next[deviceId];
        return next;
      });
      setControlState((current) => {
        const next = { ...current };
        for (const [deviceId] of confirmed) delete next[deviceId];
        return next;
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [controlTargets, currentTimeMs, devices]);

  async function controlWorker(deviceId: string, action: 'online' | 'active' | 'offline') {
    const pending =
      action === 'active'
        ? 'Resumed — queued…'
        : action === 'online'
          ? 'Paused — queued…'
          : 'Stopped — queued…';
    setControlTargets((current) => ({ ...current, [deviceId]: action }));
    setControlState((current) => ({ ...current, [deviceId]: pending }));
    try {
      const response = await fetch('/api/devices/control', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ deviceId, desiredState: action }),
      });
      if (!response.ok) throw new Error('control_request_failed');
      router.refresh();
    } catch {
      setControlTargets((current) => {
        const next = { ...current };
        delete next[deviceId];
        return next;
      });
      setControlState((current) => ({ ...current, [deviceId]: 'Unable to update worker state.' }));
    }
  }

  async function startWorker(deviceId: string) {
    setControlTargets((current) => ({ ...current, [deviceId]: 'active' }));
    setControlState((current) => ({ ...current, [deviceId]: 'Started — queued…' }));
    try {
      const response = await fetch('/api/devices/control', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ deviceId, desiredState: 'active' }),
      });
      if (!response.ok) throw new Error('control_request_failed');
      await navigator.clipboard.writeText(workerStartCommand);
      setControlState((current) => ({
        ...current,
        [deviceId]: 'Started — command copied; queued…',
      }));
      router.refresh();
    } catch {
      setControlTargets((current) => {
        const next = { ...current };
        delete next[deviceId];
        return next;
      });
      setControlState((current) => ({
        ...current,
        [deviceId]: 'Could not copy the start command.',
      }));
    }
  }

  return (
    <section className="stack" aria-label="Windows worker management">
      <article className="card">
        <h2>Register Windows worker</h2>
        <p>
          Generate the key locally with the signed worker release. Paste only its public key here.
        </p>
        <label>
          Device label
          <input value={label} maxLength={100} onChange={(event) => setLabel(event.target.value)} />
        </label>
        <label>
          Ed25519 public key (base64)
          <textarea
            value={publicKey}
            rows={3}
            onChange={(event) => setPublicKey(event.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={!label.trim() || !publicKey.trim()}
          onClick={startRegistration}
        >
          Register after fresh MFA
        </button>
        {pairing && (
          <div role="status">
            <p>
              <strong>One-time pairing code:</strong> <code>{pairing.code}</code>
            </p>
            <p>
              Device ID: <code>{pairing.deviceId}</code>
            </p>
            <p>
              Expires:{' '}
              {new Date(pairing.expiresAt).toLocaleString('en-GB', { timeZone: 'Europe/London' })}.
            </p>
            <p aria-live="polite">
              {pairingSeconds === null
                ? 'Calculating expiry…'
                : pairingSeconds > 0
                  ? `${Math.floor(pairingSeconds / 60)}m ${pairingSeconds % 60}s remaining.`
                  : 'Expired. Generate a new registration to pair.'}
            </p>
            <p role="status">Waiting for pairing. Enter the code in the local worker command.</p>
            <p>
              Enter this code with the worker&apos;s local pair command. It is not stored in the
              browser.
            </p>
          </div>
        )}
        <p aria-live="polite">{message}</p>
      </article>
      {devices
        .filter((device) => device.state !== 'revoked')
        .map((device) => (
          <article className="card" key={device.id}>
            <h2>{device.label}</h2>
            {(() => {
              const mode = workerDisplayState(device, currentTimeMs);
              const pending = Boolean(controlState[device.id]?.endsWith('…'));
              return (
                <>
                  <p className={`worker-status worker-status-${mode}`}>
                    <strong>{titleCase(mode)}</strong>; last heartbeat{' '}
                    {device.last_heartbeat_at
                      ? new Date(device.last_heartbeat_at).toLocaleString('en-GB', {
                          timeZone: 'Europe/London',
                        })
                      : 'not received'}
                    .
                  </p>
                  <WorkerVersion health={device.health} healthError={device.health_error} />
                  <div className="button-row" aria-label={`${mode} worker controls`}>
                    {mode === 'offline' && (
                      <button
                        type="button"
                        onClick={() => void startWorker(device.id)}
                        disabled={pending}
                      >
                        Start
                      </button>
                    )}
                    {mode === 'active' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void controlWorker(device.id, 'online')}
                          disabled={pending}
                        >
                          Pause
                        </button>
                        <button
                          type="button"
                          onClick={() => void controlWorker(device.id, 'offline')}
                          disabled={pending}
                        >
                          Stop
                        </button>
                      </>
                    )}
                    {mode === 'online' && (
                      <button
                        type="button"
                        onClick={() => void controlWorker(device.id, 'active')}
                        disabled={pending}
                      >
                        Resume
                      </button>
                    )}
                    <button
                      className="button-danger"
                      type="button"
                      onClick={() => startRevoke(device.id)}
                      disabled={pending}
                    >
                      Revoke
                    </button>
                  </div>
                  {controlState[device.id] ? (
                    <p aria-live="polite">{controlState[device.id]}</p>
                  ) : null}
                </>
              );
            })()}
          </article>
        ))}
      <button
        type="button"
        onClick={checkConnection}
        disabled={isRefreshing}
        aria-busy={isRefreshing}
      >
        {isRefreshing ? 'Checking…' : 'Refresh worker status'}
      </button>
    </section>
  );
}

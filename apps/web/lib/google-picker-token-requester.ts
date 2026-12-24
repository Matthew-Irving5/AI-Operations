import { preparePickerTokenClient } from './google-picker-gis';
import { createPickerTokenMemory } from './google-picker-token-memory';

type TokenMemory = ReturnType<typeof createPickerTokenMemory>;
type TokenRequest = ReturnType<TokenMemory['beginRequest']>;
type TokenResponse = ReturnType<TokenRequest['acceptResponse']>;

export type PickerRequestEvent =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'denied'
        | 'revoked'
        | 'scope_denied'
        | 'invalid_response'
        | 'provider_error'
        | 'expired'
        | 'popup_blocked'
        | 'cancelled';
    };

/** Prepare before the gesture, then start each client at most once during the gesture. */
export function createPickerTokenRequester(browser: Window = window) {
  const memory = createPickerTokenMemory();
  let disposed = false;

  async function prepare(clientId: string, onResult: (event: PickerRequestEvent) => void) {
    if (disposed) throw new Error('picker_requester_disposed');
    let request: TokenRequest | undefined;
    let cancelled = false;
    const report = (result: TokenResponse) => {
      if (cancelled) return;
      if (result.ok) {
        onResult({ ok: true });
      } else if (result.reason !== 'stale_response') {
        onResult({ ok: false, reason: result.reason });
      }
    };
    const failPopup = (reason: 'popup_blocked' | 'cancelled' | 'provider_error') => {
      if (!request || cancelled) return;
      const result = request.acceptResponse({ error: 'unknown' });
      if (!result.ok && result.reason === 'stale_response') return;
      onResult({ ok: false, reason });
    };
    const client = await preparePickerTokenClient(
      {
        clientId,
        callback: (value) => {
          if (request && !cancelled) report(request.acceptResponse(value));
        },
        errorCallback: (error) => {
          failPopup(
            error.type === 'popup_failed_to_open'
              ? 'popup_blocked'
              : error.type === 'popup_closed'
                ? 'cancelled'
                : 'provider_error',
          );
        },
      },
      browser,
    );
    if (disposed) throw new Error('picker_requester_disposed');
    return {
      start(): boolean {
        if (disposed || cancelled || request) return false;
        request = memory.beginRequest();
        try {
          client.requestAccessToken();
        } catch {
          failPopup('provider_error');
        }
        return true;
      },
      cancel() {
        cancelled = true;
        request?.cancel();
      },
    };
  }

  return {
    prepare,
    take: memory.take,
    dispose() {
      disposed = true;
      memory.clear();
    },
  };
}

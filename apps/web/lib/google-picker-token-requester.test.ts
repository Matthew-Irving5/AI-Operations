import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { preparePickerTokenClient } from './google-picker-gis';
import { GOOGLE_DRIVE_FILE_SCOPE } from './google-picker-token';
import { createPickerTokenRequester } from './google-picker-token-requester';

vi.mock('./google-picker-gis', () => ({ preparePickerTokenClient: vi.fn() }));

type ClientInput = Parameters<typeof preparePickerTokenClient>[0];
let inputs: ClientInput[];
let starts: ReturnType<typeof vi.fn>[];

const response = {
  access_token: 'synthetic-token',
  token_type: 'Bearer',
  expires_in: 60,
  scope: GOOGLE_DRIVE_FILE_SCOPE,
};

beforeEach(() => {
  vi.useFakeTimers({ now: 1000 });
  inputs = [];
  starts = [];
  vi.mocked(preparePickerTokenClient).mockImplementation((input) => {
    inputs.push(input);
    const requestAccessToken = vi.fn();
    starts.push(requestAccessToken);
    return Promise.resolve({ requestAccessToken });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('Picker token request integration', () => {
  it('starts only on a gesture and binds each callback to one request', async () => {
    const requester = createPickerTokenRequester({} as Window);
    const oldResult = vi.fn();
    const currentResult = vi.fn();
    const old = await requester.prepare('public-client-id', oldResult);
    const current = await requester.prepare('public-client-id', currentResult);
    expect(starts[0]).not.toHaveBeenCalled();
    expect(old.start()).toBe(true);
    expect(current.start()).toBe(true);
    expect(current.start()).toBe(false);
    inputs[1]?.callback(response);
    inputs[0]?.errorCallback({ type: 'popup_closed' });
    inputs[0]?.callback({ ...response, access_token: 'stale' });
    old.cancel();
    expect(oldResult).not.toHaveBeenCalled();
    expect(currentResult).toHaveBeenCalledExactlyOnceWith({ ok: true });
    expect(requester.take()).toMatchObject({ accessToken: 'synthetic-token' });
    expect(requester.take()).toBeNull();
    requester.dispose();
  });

  it('maps popup failure and suppresses callbacks after cancellation', async () => {
    const requester = createPickerTokenRequester({} as Window);
    const result = vi.fn();
    const session = await requester.prepare('public-client-id', result);
    session.start();
    inputs[0]?.errorCallback({ type: 'popup_failed_to_open' });
    expect(result).toHaveBeenCalledExactlyOnceWith({ ok: false, reason: 'popup_blocked' });
    session.cancel();
    inputs[0]?.callback(response);
    expect(result).toHaveBeenCalledTimes(1);
    expect(requester.take()).toBeNull();
    requester.dispose();
  });

  it('rejects expired responses and prevents starts after disposal', async () => {
    const requester = createPickerTokenRequester({} as Window);
    const result = vi.fn();
    const session = await requester.prepare('public-client-id', result);
    const unused = await requester.prepare('public-client-id', result);
    session.start();
    vi.advanceTimersByTime(60_000);
    inputs[0]?.callback(response);
    expect(result).toHaveBeenCalledExactlyOnceWith({ ok: false, reason: 'expired' });
    requester.dispose();
    expect(unused.start()).toBe(false);
    await expect(requester.prepare('public-client-id', result)).rejects.toThrow(
      'picker_requester_disposed',
    );
  });
});

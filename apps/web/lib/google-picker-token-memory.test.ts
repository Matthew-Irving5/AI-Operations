import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPickerTokenMemory } from './google-picker-token-memory';
import { GOOGLE_DRIVE_FILE_SCOPE } from './google-picker-token';

const response = {
  access_token: 'synthetic-token',
  token_type: 'Bearer',
  expires_in: 60,
  scope: GOOGLE_DRIVE_FILE_SCOPE,
};

afterEach(() => {
  vi.useRealTimers();
});

describe('in-memory Picker token lifecycle', () => {
  it('discards a callback that arrives after cancellation', () => {
    vi.useFakeTimers({ now: 1000 });
    const memory = createPickerTokenMemory();
    const request = memory.beginRequest();
    memory.clear();
    expect(request.acceptResponse(response)).toEqual({ ok: false, reason: 'stale_response' });
    expect(memory.take()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores older responses and cancellation after a newer request succeeds', () => {
    vi.useFakeTimers({ now: 1000 });
    const memory = createPickerTokenMemory();
    const old = memory.beginRequest();
    const current = memory.beginRequest();
    expect(current.acceptResponse({ ...response, access_token: 'synthetic-new' })).toEqual({
      ok: true,
    });
    expect(old.acceptResponse({ error: 'invalid_grant' })).toEqual({
      ok: false,
      reason: 'stale_response',
    });
    old.cancel();
    expect(current.acceptResponse(response)).toEqual({ ok: false, reason: 'stale_response' });
    expect(memory.take()).toMatchObject({ accessToken: 'synthetic-new' });
    expect(memory.take()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the request start for expiry and rejects a delayed expired response', () => {
    vi.useFakeTimers({ now: 1000 });
    const memory = createPickerTokenMemory();
    const request = memory.beginRequest();
    vi.advanceTimersByTime(30_000);
    expect(request.acceptResponse(response)).toEqual({ ok: true });
    vi.advanceTimersByTime(30_000);
    expect(memory.take()).toBeNull();
    const delayed = memory.beginRequest();
    vi.advanceTimersByTime(60_000);
    expect(delayed.acceptResponse(response)).toEqual({ ok: false, reason: 'expired' });
    expect(memory.take()).toBeNull();
  });

  it('rejects a response when the clock moves before the request start', () => {
    vi.useFakeTimers({ now: 1000 });
    const memory = createPickerTokenMemory();
    const request = memory.beginRequest();
    vi.setSystemTime(999);
    expect(request.acceptResponse(response)).toEqual({ ok: false, reason: 'expired' });
    expect(memory.take()).toBeNull();
  });

  it('returns a validated token once and clears the expiry timer', () => {
    vi.useFakeTimers({ now: 1000 });
    const memory = createPickerTokenMemory();
    expect(memory.beginRequest().acceptResponse(response)).toEqual({ ok: true });
    expect(vi.getTimerCount()).toBe(1);
    expect(memory.take()).toEqual({ ok: true, accessToken: 'synthetic-token', expiresAt: 61_000 });
    expect(memory.take()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('discards expired tokens when the timer is delayed', () => {
    vi.useFakeTimers({ now: 1000 });
    const memory = createPickerTokenMemory();
    memory.beginRequest().acceptResponse(response);
    vi.setSystemTime(61_000);
    expect(memory.take()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('disposes of a token on expiry without a consumer', () => {
    vi.useFakeTimers({ now: 1000 });
    const memory = createPickerTokenMemory();
    memory.beginRequest().acceptResponse(response);
    vi.advanceTimersByTime(60_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(memory.take()).toBeNull();
  });

  it('clears previous tokens on cancellation or a rejected replacement', () => {
    vi.useFakeTimers({ now: 1000 });
    const memory = createPickerTokenMemory();
    const request = memory.beginRequest();
    request.acceptResponse(response);
    request.cancel();
    expect(memory.take()).toBeNull();
    memory.beginRequest().acceptResponse(response);
    expect(memory.beginRequest().acceptResponse({ error: 'invalid_grant' })).toEqual({
      ok: false,
      reason: 'revoked',
    });
    expect(memory.take()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps a replacement until its own expiry', () => {
    vi.useFakeTimers({ now: 1000 });
    const memory = createPickerTokenMemory();
    memory.beginRequest().acceptResponse(response);
    vi.advanceTimersByTime(30_000);
    memory.beginRequest().acceptResponse({ ...response, access_token: 'synthetic-replacement' });
    vi.advanceTimersByTime(30_000);
    expect(memory.take()).toMatchObject({
      accessToken: 'synthetic-replacement',
      expiresAt: 91_000,
    });
  });
});

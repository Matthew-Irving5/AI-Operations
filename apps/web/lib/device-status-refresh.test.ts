import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDeviceStatusRefresh } from './device-status-refresh';

class TestDocument extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
}

describe('device status refresh', () => {
  let page: TestDocument;
  beforeEach(() => {
    vi.useFakeTimers();
    page = new TestDocument();
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', { setInterval, clearInterval });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('refreshes visible pages periodically and immediately when returning to view', () => {
    const refresh = vi.fn();
    const stop = startDeviceStatusRefresh(refresh);
    vi.advanceTimersByTime(60_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    page.visibilityState = 'hidden';
    page.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(120_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
    expect(refresh).toHaveBeenCalledTimes(2);
    stop();
    vi.advanceTimersByTime(120_000);
    page.dispatchEvent(new Event('visibilitychange'));
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});

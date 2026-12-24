const DEVICE_STATUS_REFRESH_MS = 60_000;

export function startDeviceStatusRefresh(refresh: () => void): () => void {
  const refreshWhenVisible = () => {
    if (document.visibilityState === 'visible') refresh();
  };
  const interval = window.setInterval(refreshWhenVisible, DEVICE_STATUS_REFRESH_MS);
  document.addEventListener('visibilitychange', refreshWhenVisible);
  return () => {
    window.clearInterval(interval);
    document.removeEventListener('visibilitychange', refreshWhenVisible);
  };
}

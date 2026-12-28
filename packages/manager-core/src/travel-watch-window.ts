export type TravelWatchWindow = Readonly<{
  startsAt: string;
  endsAt: string;
  expiresAt: string;
  enabled: boolean;
  tripCompleted: boolean;
}>;

/** Decide whether a watch may research at an explicit instant. */
export function evaluateTravelWatchWindow(watch: TravelWatchWindow, asOf: string) {
  const instant = (value: string) =>
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
      ? Date.parse(value)
      : NaN;
  const start = instant(watch.startsAt);
  const end = instant(watch.endsAt);
  const expiry = instant(watch.expiresAt);
  const now = instant(asOf);
  if (![start, end, expiry, now].every(Number.isFinite) || end <= start || expiry <= start)
    return 'invalid_window' as const;
  if (!watch.enabled) return 'disabled' as const;
  if (watch.tripCompleted) return 'trip_completed' as const;
  if (now >= end || now >= expiry) return 'expired' as const;
  if (now < start) return 'not_started' as const;
  return 'eligible' as const;
}

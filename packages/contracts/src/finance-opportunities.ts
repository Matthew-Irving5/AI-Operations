import { z } from 'zod';

const openingSchema = z.strictObject({
  id: z.uuid(),
  date: z.iso.date(),
  kind: z.enum(['new_current', 'new_credit', 'donor_switch']),
  verification: z.enum(['user_verified', 'unverified']),
});

/** Evaluate the two-opening limit over (six calendar months ago, asOf]. */
export function evaluateAccountOpeningWindow(
  history: unknown,
  asOf: string,
  historyComplete: boolean,
) {
  const events = z.array(openingSchema).parse(history);
  const end = z.iso.date().parse(asOf);
  z.boolean().parse(historyComplete);
  const [year, month, day] = end.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined || year < 2) {
    throw new Error('account_window_date_invalid');
  }
  const target = new Date(0);
  target.setUTCFullYear(year, month - 1 - 6, 1);
  const last = new Date(target);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  target.setUTCDate(Math.min(day, last.getUTCDate()));
  const start = target.toISOString().slice(0, 10);
  const ids = new Set<string>();
  for (const event of events) {
    if (ids.has(event.id)) throw new Error('duplicate_account_opening');
    ids.add(event.id);
  }
  const relevant = events.filter(
    (event) => event.date > start && event.date <= end && event.kind !== 'donor_switch',
  );
  const verified = relevant.filter((event) => event.verification === 'user_verified');
  const uncertain =
    !historyComplete || relevant.some((event) => event.verification === 'unverified');
  return Object.freeze({
    windowStartExclusive: start,
    windowEndInclusive: end,
    verifiedCount: verified.length,
    state:
      verified.length >= 2
        ? ('limit_reached' as const)
        : uncertain
          ? ('unknown' as const)
          : ('within_limit' as const),
    evidenceIds: Object.freeze(verified.map((event) => event.id).sort()),
  });
}

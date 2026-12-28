import { expect, it } from 'vitest';
import { evaluateTravelWatchWindow } from './travel-watch-window';

const watch = {
  startsAt: '2026-12-01T09:00:00+01:00',
  endsAt: '2026-12-02T09:00:00+01:00',
  expiresAt: '2026-12-02T07:30:00Z',
  enabled: true,
  tripCompleted: false,
};

it('allows research only inside the offset-aware window before expiry', () => {
  expect(evaluateTravelWatchWindow(watch, '2026-12-01T07:59:59Z')).toBe('not_started');
  expect(evaluateTravelWatchWindow(watch, '2026-12-01T08:00:00Z')).toBe('eligible');
  expect(evaluateTravelWatchWindow(watch, '2026-12-02T07:30:00Z')).toBe('expired');
  expect(
    evaluateTravelWatchWindow(
      { ...watch, expiresAt: '2026-12-03T08:00:00Z' },
      '2026-12-02T08:00:00Z',
    ),
  ).toBe('expired');
});

it('stops disabled and completed trips and rejects ambiguous windows', () => {
  const now = '2026-12-01T09:00:00Z';
  expect(evaluateTravelWatchWindow({ ...watch, enabled: false }, now)).toBe('disabled');
  expect(evaluateTravelWatchWindow({ ...watch, tripCompleted: true }, now)).toBe('trip_completed');
  expect(evaluateTravelWatchWindow({ ...watch, startsAt: '2026-12-01T09:00:00' }, now)).toBe(
    'invalid_window',
  );
  expect(evaluateTravelWatchWindow({ ...watch, expiresAt: watch.startsAt }, now)).toBe(
    'invalid_window',
  );
});

import { expect, it } from 'vitest';
import type { TravelConstraint, TravelSegment } from '@ai-operations/contracts';
import { evaluateTravelTransfers } from './travel-optimizer';

const segment = (id: string, departureAt: string, arrivalAt: string): TravelSegment => ({
  id,
  tripId: '00000000-0000-4000-8000-000000000001',
  tripRevision: 1,
  mode: 'rail',
  origin: 'A',
  destination: 'B',
  departureAt,
  arrivalAt,
});
const first = segment('a', '2026-08-01T09:00:00+01:00', '2026-08-01T10:00:00+01:00');
const transfer: TravelConstraint = {
  id: 'transfer',
  tripId: first.tripId,
  tripRevision: 1,
  type: 'minimum_transfer',
  fromSegmentId: 'a',
  toSegmentId: 'b',
  minutes: 30,
};

it('compares offset-aware instants at the exact transfer boundary', () => {
  const next = segment('b', '2026-08-01T09:30:00Z', '2026-08-01T11:00:00Z');
  expect(evaluateTravelTransfers([first, next], [transfer])).toEqual([]);
  expect(
    evaluateTravelTransfers([first, { ...next, departureAt: '2026-08-01T09:29:00Z' }], [transfer]),
  ).toEqual(['transfer_too_short:transfer']);
});

it('rejects overlapping segments and missing transfer references', () => {
  const next = segment('b', '2026-08-01T08:59:00Z', '2026-08-01T11:00:00Z');
  expect(evaluateTravelTransfers([first, next], [transfer])).toEqual([
    'segment_overlap:a:b',
    'transfer_too_short:transfer',
  ]);
  expect(evaluateTravelTransfers([first], [transfer])).toEqual([
    'transfer_reference_invalid:transfer',
  ]);
});

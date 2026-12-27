import { expect, it } from 'vitest';
import type { TravelActivity, TravelConstraint, TravelSegment } from '@ai-operations/contracts';
import { evaluateTravelTimeConstraints } from './travel-time-constraints';

const ref = { tripId: 'trip', tripRevision: 1 };
const activity: TravelActivity = {
  ...ref,
  id: 'activity',
  title: 'Visit',
  location: 'A',
  startsAt: '2026-08-01T09:00:00+01:00',
  endsAt: '2026-08-01T09:00:00Z',
};
const segment: TravelSegment = {
  ...ref,
  id: 'segment',
  mode: 'rail',
  origin: 'A',
  destination: 'B',
  departureAt: '2026-08-01T09:00:00+01:00',
  arrivalAt: '2026-08-01T09:00:00Z',
};
const constraints: TravelConstraint[] = [
  {
    ...ref,
    id: 'duration',
    type: 'minimum_activity_duration',
    activityId: 'activity',
    minutes: 60,
  },
  {
    ...ref,
    id: 'earliest',
    type: 'earliest_departure',
    segmentId: 'segment',
    at: '2026-08-01T08:00:00Z',
  },
  {
    ...ref,
    id: 'latest',
    type: 'latest_arrival',
    segmentId: 'segment',
    at: '2026-08-01T09:00:00Z',
  },
];

it('accepts exact duration and offset-aware time boundaries', () => {
  expect(evaluateTravelTimeConstraints([segment], [activity], constraints)).toEqual([]);
});

it('reports short activities and violated or missing segment bounds', () => {
  expect(
    evaluateTravelTimeConstraints(
      [segment],
      [{ ...activity, endsAt: '2026-08-01T08:59:00Z' }],
      [
        {
          ...ref,
          id: 'duration',
          type: 'minimum_activity_duration',
          activityId: 'activity',
          minutes: 60,
        },
        {
          ...ref,
          id: 'earliest',
          type: 'earliest_departure',
          segmentId: 'segment',
          at: '2026-08-01T08:01:00Z',
        },
        {
          ...ref,
          id: 'latest',
          type: 'latest_arrival',
          segmentId: 'segment',
          at: '2026-08-01T08:59:00Z',
        },
      ],
    ),
  ).toEqual([
    'activity_too_short:duration',
    'departure_too_early:earliest',
    'arrival_too_late:latest',
  ]);
  expect(evaluateTravelTimeConstraints([], [], constraints)).toEqual([
    'activity_reference_invalid:duration',
    'segment_reference_invalid:earliest',
    'segment_reference_invalid:latest',
  ]);
});

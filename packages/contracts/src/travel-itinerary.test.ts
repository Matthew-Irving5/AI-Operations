import { describe, expect, it } from 'vitest';
import { travelConstraintSchema, travelItinerarySchema } from './travel-itinerary.ts';

const ids = [
  '11c0d04b-9514-4ad8-983f-aaf4c21f32f2',
  'fd24dd6f-e6da-482a-81c9-dcc7c5279906',
  '52f1a55e-67bc-44e2-8cfe-779343c17002',
];
const reference = { id: ids[0], tripId: ids[1], tripRevision: 1 };
const itinerary = {
  ...reference,
  groupId: ids[2],
  segmentIds: [ids[1], ids[2]],
  lodgingIds: [],
  activityIds: [],
  constraintIds: [ids[0]],
};

describe('travel itinerary constraints', () => {
  it('preserves ordered planning references without claiming booking', () => {
    expect(travelItinerarySchema.parse(itinerary)).toEqual(itinerary);
    expect(travelItinerarySchema.safeParse({ ...itinerary, booked: true }).success).toBe(false);
    expect(
      travelItinerarySchema.safeParse({ ...itinerary, segmentIds: [ids[1], ids[1]] }).success,
    ).toBe(false);
    expect(travelItinerarySchema.safeParse({ ...itinerary, segmentIds: [] }).success).toBe(false);
  });

  it('validates transfer and activity durations and deadline offsets', () => {
    const transfer = {
      ...reference,
      type: 'minimum_transfer',
      fromSegmentId: ids[1],
      toSegmentId: ids[2],
      minutes: 45,
    };
    expect(travelConstraintSchema.parse(transfer)).toEqual(transfer);
    expect(travelConstraintSchema.safeParse({ ...transfer, toSegmentId: ids[1] }).success).toBe(
      false,
    );
    expect(travelConstraintSchema.safeParse({ ...transfer, minutes: -1 }).success).toBe(false);
    const activity = {
      ...reference,
      type: 'minimum_activity_duration',
      activityId: ids[1],
      minutes: 60,
    };
    expect(travelConstraintSchema.parse(activity)).toEqual(activity);
    expect(travelConstraintSchema.safeParse({ ...activity, minutes: 0 }).success).toBe(false);
    for (const type of ['earliest_departure', 'latest_arrival']) {
      const deadline = { ...reference, type, segmentId: ids[1], at: '2026-12-01T12:00:00+01:00' };
      expect(travelConstraintSchema.parse(deadline)).toEqual(deadline);
      expect(
        travelConstraintSchema.safeParse({ ...deadline, at: '2026-12-01T12:00:00' }).success,
      ).toBe(false);
    }
  });
});

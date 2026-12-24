import { describe, expect, it } from 'vitest';
import { travelActivitySchema, travelLodgingSchema } from './travel-stay.ts';

const ids = [
  '11c0d04b-9514-4ad8-983f-aaf4c21f32f2',
  'fd24dd6f-e6da-482a-81c9-dcc7c5279906',
  '52f1a55e-67bc-44e2-8cfe-779343c17002',
  '0c9ed783-4273-4e38-9e57-8c1ce869d906',
];
const reference = { id: ids[0], tripId: ids[1], tripRevision: 1 };
const room = {
  id: ids[0],
  permittedOccupancy: 4,
  beds: ids.map((id) => ({ id, capacity: 1, travellerIds: [id] })),
};
const lodging = { ...reference, location: 'Example lodging', rooms: [room] };

describe('planned lodging and activities', () => {
  it('records four individually assigned beds', () => {
    expect(travelLodgingSchema.parse(lodging)).toEqual(lodging);
  });

  it('rejects room and bed overcapacity and repeated assignments', () => {
    expect(
      travelLodgingSchema.safeParse({ ...lodging, rooms: [{ ...room, permittedOccupancy: 3 }] })
        .success,
    ).toBe(false);
    expect(
      travelLodgingSchema.safeParse({
        ...lodging,
        rooms: [{ ...room, beds: [{ id: ids[0], capacity: 1, travellerIds: ids }] }],
      }).success,
    ).toBe(false);
    expect(
      travelLodgingSchema.safeParse({
        ...lodging,
        rooms: [
          { ...room, beds: [room.beds[0], { id: ids[1], capacity: 1, travellerIds: [ids[0]] }] },
        ],
      }).success,
    ).toBe(false);
  });

  it('rejects duplicate room and bed identities', () => {
    expect(travelLodgingSchema.safeParse({ ...lodging, rooms: [room, room] }).success).toBe(false);
    expect(
      travelLodgingSchema.safeParse({
        ...lodging,
        rooms: [{ ...room, beds: [room.beds[0], room.beds[0]] }],
      }).success,
    ).toBe(false);
  });

  it('requires positive activity duration using offset-aware times', () => {
    const activity = {
      ...reference,
      title: 'Museum',
      location: 'Example',
      startsAt: '2026-12-01T10:00:00+02:00',
      endsAt: '2026-12-01T09:00:00Z',
    };
    expect(travelActivitySchema.parse(activity)).toEqual(activity);
    expect(
      travelActivitySchema.safeParse({ ...activity, endsAt: '2026-12-01T08:00:00Z' }).success,
    ).toBe(false);
    expect(travelActivitySchema.safeParse({ ...activity, booked: true }).success).toBe(false);
  });
});

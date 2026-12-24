import { z } from 'zod';

const id = z.string().uuid();
const timestamp = z.string().datetime({ offset: true });
const label = z.string().trim().min(1).max(300);
const tripReference = { tripId: id, tripRevision: z.int().positive() };

const bedSchema = z.strictObject({
  id,
  capacity: z.int().positive(),
  travellerIds: z.array(id),
});
const roomSchema = z.strictObject({
  id,
  permittedOccupancy: z.int().positive(),
  beds: z.array(bedSchema).min(1),
});

/** Planned assignments record capacity and individual occupancy without claiming a booking. */
export const travelLodgingSchema = z
  .strictObject({ id, ...tripReference, location: label, rooms: z.array(roomSchema).min(1) })
  .superRefine(({ rooms }, context) => {
    const roomIds = new Set<string>();
    const bedIds = new Set<string>();
    const travellerIds = new Set<string>();
    for (const [roomIndex, room] of rooms.entries()) {
      const roomPath = ['rooms', roomIndex];
      if (roomIds.has(room.id)) {
        context.addIssue({ code: 'custom', path: [...roomPath, 'id'], message: 'Duplicate room' });
      }
      roomIds.add(room.id);
      let occupants = 0;
      for (const [bedIndex, bed] of room.beds.entries()) {
        const bedPath = [...roomPath, 'beds', bedIndex];
        if (bedIds.has(bed.id)) {
          context.addIssue({ code: 'custom', path: [...bedPath, 'id'], message: 'Duplicate bed' });
        }
        bedIds.add(bed.id);
        if (bed.travellerIds.length > bed.capacity) {
          context.addIssue({ code: 'custom', path: bedPath, message: 'Bed capacity exceeded' });
        }
        occupants += bed.travellerIds.length;
        for (const [index, travellerId] of bed.travellerIds.entries()) {
          if (travellerIds.has(travellerId)) {
            context.addIssue({
              code: 'custom',
              path: [...bedPath, 'travellerIds', index],
              message: 'Traveller assigned more than once',
            });
          }
          travellerIds.add(travellerId);
        }
      }
      if (occupants > room.permittedOccupancy) {
        context.addIssue({ code: 'custom', path: roomPath, message: 'Room occupancy exceeded' });
      }
    }
  });

export const travelActivitySchema = z
  .strictObject({
    id,
    ...tripReference,
    title: label,
    location: label,
    startsAt: timestamp,
    endsAt: timestamp,
  })
  .refine(({ startsAt, endsAt }) => Date.parse(endsAt) > Date.parse(startsAt), {
    path: ['endsAt'],
    message: 'Activity must end after it starts',
  });

export type TravelLodging = z.infer<typeof travelLodgingSchema>;
export type TravelActivity = z.infer<typeof travelActivitySchema>;

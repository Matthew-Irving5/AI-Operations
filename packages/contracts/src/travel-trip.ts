import { z } from 'zod';

const timestamp = z.string().datetime({ offset: true });
const location = z.string().trim().min(1).max(300);

/** A chosen itinerary is a planning selection and does not imply booking. */
export const travelTripRevisionSchema = z.strictObject({
  tripId: z.string().uuid(),
  userId: z.string().uuid(),
  revision: z.int().positive(),
  title: z.string().trim().min(1).max(200),
  chosenItineraryId: z.string().uuid().nullable(),
});

/** Times carry offsets so cross-zone and overnight journeys compare correctly. */
export const travelSegmentSchema = z
  .strictObject({
    id: z.string().uuid(),
    tripId: z.string().uuid(),
    tripRevision: z.int().positive(),
    mode: z.enum(['flight', 'rail', 'road']),
    origin: location,
    destination: location,
    departureAt: timestamp,
    arrivalAt: timestamp,
  })
  .refine(({ departureAt, arrivalAt }) => Date.parse(arrivalAt) > Date.parse(departureAt), {
    path: ['arrivalAt'],
    message: 'Arrival must follow departure',
  });

export type TravelTripRevision = z.infer<typeof travelTripRevisionSchema>;
export type TravelSegment = z.infer<typeof travelSegmentSchema>;

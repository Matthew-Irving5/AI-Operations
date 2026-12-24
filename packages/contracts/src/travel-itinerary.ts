import { z } from 'zod';

const id = z.string().uuid();
const timestamp = z.string().datetime({ offset: true });
const reference = { id, tripId: id, tripRevision: z.int().positive() };
const uniqueIds = z.array(id).refine((ids) => new Set(ids).size === ids.length, {
  message: 'References must be unique',
});

/** User-supplied constraints for deterministic itinerary evaluation. */
export const travelConstraintSchema = z
  .discriminatedUnion('type', [
    z.strictObject({
      ...reference,
      type: z.literal('minimum_transfer'),
      fromSegmentId: id,
      toSegmentId: id,
      minutes: z.int().nonnegative(),
    }),
    z.strictObject({
      ...reference,
      type: z.literal('minimum_activity_duration'),
      activityId: id,
      minutes: z.int().positive(),
    }),
    z.strictObject({
      ...reference,
      type: z.literal('earliest_departure'),
      segmentId: id,
      at: timestamp,
    }),
    z.strictObject({
      ...reference,
      type: z.literal('latest_arrival'),
      segmentId: id,
      at: timestamp,
    }),
  ])
  .refine(
    (value) => value.type !== 'minimum_transfer' || value.fromSegmentId !== value.toSegmentId,
    {
      path: ['toSegmentId'],
      message: 'A transfer requires distinct segments',
    },
  );

/** Ordered planning references. A chosen itinerary does not establish a reservation. */
export const travelItinerarySchema = z
  .strictObject({
    ...reference,
    groupId: id,
    segmentIds: uniqueIds,
    lodgingIds: uniqueIds,
    activityIds: uniqueIds,
    constraintIds: uniqueIds,
  })
  .refine(
    (value) => value.segmentIds.length + value.lodgingIds.length + value.activityIds.length > 0,
    {
      message: 'An itinerary requires at least one planned component',
    },
  );

export type TravelConstraint = z.infer<typeof travelConstraintSchema>;
export type TravelItinerary = z.infer<typeof travelItinerarySchema>;

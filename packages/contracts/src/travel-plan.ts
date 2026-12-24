import { z } from 'zod';
import { travelConstraintSchema, travelItinerarySchema } from './travel-itinerary.ts';
import { travelActivitySchema, travelLodgingSchema } from './travel-stay.ts';
import { travelGroupSchema } from './travel-travellers.ts';
import { travelSegmentSchema, travelTripRevisionSchema } from './travel-trip.ts';

/** A complete planning snapshot with references checked against its owner and revision. */
export const travelPlanSchema = z
  .strictObject({
    trip: travelTripRevisionSchema,
    group: travelGroupSchema,
    segments: z.array(travelSegmentSchema),
    lodgings: z.array(travelLodgingSchema),
    activities: z.array(travelActivitySchema),
    constraints: z.array(travelConstraintSchema),
    itineraries: z.array(travelItinerarySchema),
  })
  .superRefine((plan, context) => {
    const issue = (path: (string | number)[], message: string) =>
      context.addIssue({ code: 'custom', path, message });
    const { trip, group } = plan;
    if (
      group.tripId !== trip.tripId ||
      group.userId !== trip.userId ||
      group.revision !== trip.revision
    ) {
      issue(['group'], 'Group must belong to the trip owner and revision');
    }
    const collections = [
      'segments',
      'lodgings',
      'activities',
      'constraints',
      'itineraries',
    ] as const;
    for (const collection of collections) {
      const seen = new Set<string>();
      for (const [index, item] of plan[collection].entries()) {
        if (seen.has(item.id)) issue([collection, index, 'id'], 'Duplicate component ID');
        seen.add(item.id);
        if (item.tripId !== trip.tripId || item.tripRevision !== trip.revision) {
          issue([collection, index], 'Component must belong to the trip revision');
        }
      }
    }
    const segmentIds = new Set(plan.segments.map((item) => item.id));
    const lodgingIds = new Set(plan.lodgings.map((item) => item.id));
    const activityIds = new Set(plan.activities.map((item) => item.id));
    const constraintIds = new Set(plan.constraints.map((item) => item.id));
    const itineraryIds = new Set(plan.itineraries.map((item) => item.id));
    const travellers = new Map(group.travellers.map((person) => [person.id, person]));
    for (const [index, lodging] of plan.lodgings.entries()) {
      for (const room of lodging.rooms) {
        for (const bed of room.beds) {
          for (const travellerId of bed.travellerIds) {
            const traveller = travellers.get(travellerId);
            if (!traveller) issue(['lodgings', index], 'Assigned traveller is outside the group');
            else if (traveller.separateBedRequired && bed.travellerIds.length > 1) {
              issue(['lodgings', index], 'A required separate bed cannot be shared');
            }
          }
        }
      }
    }
    for (const [index, constraint] of plan.constraints.entries()) {
      const valid =
        constraint.type === 'minimum_transfer'
          ? segmentIds.has(constraint.fromSegmentId) && segmentIds.has(constraint.toSegmentId)
          : constraint.type === 'minimum_activity_duration'
            ? activityIds.has(constraint.activityId)
            : segmentIds.has(constraint.segmentId);
      if (!valid) issue(['constraints', index], 'Constraint references a missing component');
    }
    for (const [index, itinerary] of plan.itineraries.entries()) {
      if (itinerary.groupId !== group.id) issue(['itineraries', index, 'groupId'], 'Unknown group');
      for (const [key, ids] of [
        ['segmentIds', segmentIds],
        ['lodgingIds', lodgingIds],
        ['activityIds', activityIds],
        ['constraintIds', constraintIds],
      ] as const) {
        if (itinerary[key].some((id) => !ids.has(id))) {
          issue(['itineraries', index, key], 'Itinerary references a missing component');
        }
      }
    }
    if (trip.chosenItineraryId !== null && !itineraryIds.has(trip.chosenItineraryId)) {
      issue(['trip', 'chosenItineraryId'], 'Chosen itinerary is missing');
    }
  });

export type TravelPlan = z.infer<typeof travelPlanSchema>;

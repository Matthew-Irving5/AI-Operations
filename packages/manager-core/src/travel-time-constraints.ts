import type { TravelActivity, TravelConstraint, TravelSegment } from '@ai-operations/contracts';

/** Evaluate explicit activity durations and segment time bounds on validated components. */
export function evaluateTravelTimeConstraints(
  segments: readonly TravelSegment[],
  activities: readonly TravelActivity[],
  constraints: readonly TravelConstraint[],
): readonly string[] {
  const reasons: string[] = [];
  const segmentById = new Map(segments.map((segment) => [segment.id, segment]));
  const activityById = new Map(activities.map((activity) => [activity.id, activity]));
  for (const constraint of constraints) {
    if (constraint.type === 'minimum_transfer') continue;
    if (constraint.type === 'minimum_activity_duration') {
      const activity = activityById.get(constraint.activityId);
      if (!activity) reasons.push(`activity_reference_invalid:${constraint.id}`);
      else if (
        Date.parse(activity.endsAt) - Date.parse(activity.startsAt) <
        constraint.minutes * 60_000
      )
        reasons.push(`activity_too_short:${constraint.id}`);
    } else {
      const segment = segmentById.get(constraint.segmentId);
      if (!segment) reasons.push(`segment_reference_invalid:${constraint.id}`);
      else if (
        constraint.type === 'earliest_departure' &&
        Date.parse(segment.departureAt) < Date.parse(constraint.at)
      )
        reasons.push(`departure_too_early:${constraint.id}`);
      else if (
        constraint.type === 'latest_arrival' &&
        Date.parse(segment.arrivalAt) > Date.parse(constraint.at)
      )
        reasons.push(`arrival_too_late:${constraint.id}`);
    }
  }
  return reasons;
}

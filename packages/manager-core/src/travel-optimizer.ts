import type { TravelConstraint, TravelSegment } from '@ai-operations/contracts';
export { evaluateTravelTimeConstraints } from './travel-time-constraints';

/** Evaluate ordered segment instants and explicit minimum-transfer constraints. */
export function evaluateTravelTransfers(
  segments: readonly TravelSegment[],
  constraints: readonly TravelConstraint[],
): readonly string[] {
  const reasons: string[] = [];
  const positions = new Map(segments.map((segment, index) => [segment.id, index]));
  if (positions.size !== segments.length) reasons.push('duplicate_segment');
  for (let index = 1; index < segments.length; index += 1) {
    const previous = segments[index - 1]!;
    const next = segments[index]!;
    if (Date.parse(next.departureAt) < Date.parse(previous.arrivalAt)) {
      reasons.push(`segment_overlap:${previous.id}:${next.id}`);
    }
  }
  for (const constraint of constraints) {
    if (constraint.type !== 'minimum_transfer') continue;
    const from = positions.get(constraint.fromSegmentId);
    const to = positions.get(constraint.toSegmentId);
    if (from === undefined || to === undefined || to !== from + 1) {
      reasons.push(`transfer_reference_invalid:${constraint.id}`);
      continue;
    }
    const gap = Date.parse(segments[to]!.departureAt) - Date.parse(segments[from]!.arrivalAt);
    if (gap < constraint.minutes * 60_000) reasons.push(`transfer_too_short:${constraint.id}`);
  }
  return reasons;
}

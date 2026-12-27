import type { TravelGroup, TravelLodging } from '@ai-operations/contracts';

/** Check that a planned lodging assignment accommodates every group member. */
export function evaluateTravelLodging(
  group: TravelGroup,
  lodging: TravelLodging,
): readonly string[] {
  if (group.tripId !== lodging.tripId || group.revision !== lodging.tripRevision) {
    return ['lodging_revision_mismatch'];
  }
  const travellers = new Map(group.travellers.map((traveller) => [traveller.id, traveller]));
  const assigned = new Set<string>();
  const reasons: string[] = [];
  for (const room of lodging.rooms) {
    let occupancy = 0;
    for (const bed of room.beds) {
      occupancy += bed.travellerIds.length;
      if (bed.travellerIds.length > bed.capacity) reasons.push(`bed_capacity_exceeded:${bed.id}`);
      for (const id of bed.travellerIds) {
        const traveller = travellers.get(id);
        if (!traveller) reasons.push(`traveller_unknown:${id}`);
        else if (traveller.separateBedRequired && bed.travellerIds.length > 1)
          reasons.push(`separate_bed_required:${id}`);
        if (assigned.has(id)) reasons.push(`traveller_duplicate:${id}`);
        assigned.add(id);
      }
    }
    if (occupancy > room.permittedOccupancy) reasons.push(`room_occupancy_exceeded:${room.id}`);
  }
  for (const id of travellers.keys()) {
    if (!assigned.has(id)) reasons.push(`traveller_unassigned:${id}`);
  }
  return reasons;
}

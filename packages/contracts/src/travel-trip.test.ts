import { describe, expect, it } from 'vitest';
import { travelSegmentSchema, travelTripRevisionSchema } from './travel-trip.ts';

const tripId = 'da5289af-dffe-4b50-8d88-fc94178f7e1a';
const trip = {
  tripId,
  userId: 'cc32e836-bc4f-4f65-b35c-14be094189f4',
  revision: 1,
  title: 'Example journey',
  chosenItineraryId: null,
};
const segment = {
  id: '97212a80-f17e-426f-a6ed-095e50d942ec',
  tripId,
  tripRevision: 1,
  mode: 'flight',
  origin: 'Origin',
  destination: 'Destination',
  departureAt: '2026-12-01T10:00:00+02:00',
  arrivalAt: '2026-12-01T09:30:00Z',
};

describe('trip revisions and transport segments', () => {
  it('keeps an unselected itinerary distinct from a booking', () => {
    expect(travelTripRevisionSchema.parse(trip)).toEqual(trip);
    expect(travelTripRevisionSchema.safeParse({ ...trip, booked: true }).success).toBe(false);
    expect(travelTripRevisionSchema.safeParse({ ...trip, revision: 0 }).success).toBe(false);
  });

  it.each(['flight', 'rail', 'road'])('accepts a %s segment with explicit offsets', (mode) => {
    expect(travelSegmentSchema.parse({ ...segment, mode })).toEqual({ ...segment, mode });
  });

  it.each([
    { arrivalAt: '2026-12-01T08:00:00Z' },
    { arrivalAt: '2026-12-01T07:59:00Z' },
    { departureAt: '2026-12-01T10:00:00' },
    { tripRevision: 0 },
    { mode: 'booked' },
    { origin: '' },
  ])('rejects invalid segment data %#', (patch) => {
    expect(travelSegmentSchema.safeParse({ ...segment, ...patch }).success).toBe(false);
  });
});

import { expect, it } from 'vitest';
import { rankTravelPlan } from './travel-plan-ranking';
const ids = [
  '11c0d04b-9514-4ad8-983f-aaf4c21f32f2',
  'fd24dd6f-e6da-482a-81c9-dcc7c5279906',
  '52f1a55e-67bc-44e2-8cfe-779343c17002',
  '0c9ed783-4273-4e38-9e57-8c1ce869d906',
  '97212a80-f17e-426f-a6ed-095e50d942ec',
  'da5289af-dffe-4b50-8d88-fc94178f7e1a',
  'cc32e836-bc4f-4f65-b35c-14be094189f4',
  '6056f246-3a7d-4d81-9a7d-c7005c914967',
] as const;
const [tripId, userId, groupId, personId, segmentId, lodgingId, itineraryId, bedId] = ids;
const reference = { tripId, tripRevision: 1 };
const plan = {
  trip: { tripId, userId, revision: 1, title: 'Example', chosenItineraryId: itineraryId },
  group: {
    id: groupId,
    userId,
    tripId,
    revision: 1,
    travellers: [
      {
        id: personId,
        category: 'adult',
        ageYears: null,
        separateBedRequired: true,
        checkedBaggageGrams: 20_000,
      },
    ],
  },
  segments: [
    {
      ...reference,
      id: segmentId,
      mode: 'rail',
      origin: 'A',
      destination: 'B',
      departureAt: '2026-12-01T08:00:00Z',
      arrivalAt: '2026-12-01T09:00:00Z',
    },
  ],
  lodgings: [
    {
      ...reference,
      id: lodgingId,
      location: 'B',
      rooms: [
        {
          id: lodgingId,
          permittedOccupancy: 2,
          beds: [{ id: bedId, capacity: 2, travellerIds: [personId] }],
        },
      ],
    },
  ],
  activities: [],
  constraints: [],
  itineraries: [
    {
      ...reference,
      id: itineraryId,
      groupId,
      segmentIds: [segmentId],
      lodgingIds: [lodgingId],
      activityIds: [],
      constraintIds: [],
    },
  ],
};

it('evaluates selected components before ranking a validated plan', () => {
  const constraint = {
    ...reference,
    id: bedId,
    type: 'latest_arrival',
    segmentId,
    at: '2026-12-01T08:30:00+00:00',
  };
  const snapshot = {
    ...plan,
    constraints: [constraint],
    itineraries: [{ ...plan.itineraries[0], constraintIds: [bedId] }],
  };
  const pricing = [{ itineraryId, transferIds: [], vehicleCounts: {}, quotes: [] }];
  const [result] = rankTravelPlan('GBP', snapshot, pricing);
  expect(result).toMatchObject({
    rejectionReasons: [`arrival_too_late:${bedId}`],
    totalMinor: null,
    unknownCostIds: [`fare:${segmentId}`, `lodging:${lodgingId}`],
    provenCheapest: false,
  });
  expect(() => rankTravelPlan('GBP', snapshot, [])).toThrow('travel_itinerary_pricing_missing');
  expect(() => rankTravelPlan('GBP', { ...snapshot, segments: [] }, pricing)).toThrow();
});

it('rejects incomplete group accommodation before comparing costs', () => {
  const lodging = plan.lodgings[0];
  const room = lodging!.rooms[0];
  const snapshot = {
    ...plan,
    lodgings: [
      { ...lodging, rooms: [{ ...room, beds: [{ ...room!.beds[0], travellerIds: [] }] }] },
    ],
  };
  const [result] = rankTravelPlan('GBP', snapshot, [
    { itineraryId, transferIds: [], vehicleCounts: {}, quotes: [] },
  ]);
  expect(result?.rejectionReasons).toEqual([`traveller_unassigned:${personId}`]);
});

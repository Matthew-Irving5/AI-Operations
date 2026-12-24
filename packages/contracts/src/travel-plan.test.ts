import { describe, expect, it } from 'vitest';
import { travelPlanSchema, travelQuoteSchema } from './index.ts';

const ids = [
  '11c0d04b-9514-4ad8-983f-aaf4c21f32f2',
  'fd24dd6f-e6da-482a-81c9-dcc7c5279906',
  '52f1a55e-67bc-44e2-8cfe-779343c17002',
  '0c9ed783-4273-4e38-9e57-8c1ce869d906',
  '97212a80-f17e-426f-a6ed-095e50d942ec',
  'da5289af-dffe-4b50-8d88-fc94178f7e1a',
  'cc32e836-bc4f-4f65-b35c-14be094189f4',
  '6056f246-3a7d-4d81-9a7d-c7005c914967',
];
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

describe('travel plan integration', () => {
  it('exports a valid planning snapshot and the quote contract', () => {
    expect(travelPlanSchema.parse(plan)).toEqual(plan);
    expect(
      travelQuoteSchema.parse({
        status: 'unknown',
        currency: 'GBP',
        priceMinor: null,
        baggageMinor: null,
        mandatoryFeesMinor: null,
        evidence: null,
      }).status,
    ).toBe('unknown');
  });

  it('rejects cross-owner, cross-revision and missing references', () => {
    expect(
      travelPlanSchema.safeParse({ ...plan, group: { ...plan.group, userId: tripId } }).success,
    ).toBe(false);
    expect(
      travelPlanSchema.safeParse({ ...plan, segments: [{ ...plan.segments[0], tripRevision: 2 }] })
        .success,
    ).toBe(false);
    expect(travelPlanSchema.safeParse({ ...plan, segments: [] }).success).toBe(false);
    expect(travelPlanSchema.safeParse({ ...plan, itineraries: [] }).success).toBe(false);
    expect(
      travelPlanSchema.safeParse({ ...plan, segments: [...plan.segments, ...plan.segments] })
        .success,
    ).toBe(false);
  });

  it('rejects unknown occupants and sharing a required separate bed', () => {
    const lodging = plan.lodgings[0];
    const withOccupants = (travellerIds: (string | undefined)[]) => ({
      ...plan,
      lodgings: [
        {
          ...lodging,
          rooms: [
            {
              id: lodgingId,
              permittedOccupancy: 2,
              beds: [{ id: bedId, capacity: 2, travellerIds }],
            },
          ],
        },
      ],
    });
    expect(travelPlanSchema.safeParse(withOccupants([userId])).success).toBe(false);
    const second = { ...plan.group.travellers[0], id: userId, separateBedRequired: false };
    expect(
      travelPlanSchema.safeParse({
        ...withOccupants([personId, userId]),
        group: { ...plan.group, travellers: [...plan.group.travellers, second] },
      }).success,
    ).toBe(false);
  });
});

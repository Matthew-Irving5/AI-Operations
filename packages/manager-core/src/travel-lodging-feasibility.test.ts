import { expect, it } from 'vitest';
import type { TravelGroup, TravelLodging } from '@ai-operations/contracts';
import { evaluateTravelLodging } from './travel-lodging-feasibility';

const group: TravelGroup = {
  id: 'group',
  userId: 'user',
  tripId: 'trip',
  revision: 1,
  travellers: [
    {
      id: 'a',
      category: 'adult',
      ageYears: null,
      separateBedRequired: true,
      checkedBaggageGrams: null,
    },
    {
      id: 'b',
      category: 'child',
      ageYears: null,
      separateBedRequired: false,
      checkedBaggageGrams: null,
    },
  ],
};
const lodging: TravelLodging = {
  id: 'lodging',
  tripId: 'trip',
  tripRevision: 1,
  location: 'A',
  rooms: [
    {
      id: 'room',
      permittedOccupancy: 2,
      beds: [
        { id: 'bed-a', capacity: 1, travellerIds: ['a'] },
        { id: 'bed-b', capacity: 1, travellerIds: ['b'] },
      ],
    },
  ],
};

it('accepts a complete assignment within room and bed limits', () => {
  expect(evaluateTravelLodging(group, lodging)).toEqual([]);
});

it('explains missing beds, shared required beds and excess occupancy', () => {
  expect(
    evaluateTravelLodging(group, {
      ...lodging,
      rooms: [
        {
          id: 'room',
          permittedOccupancy: 1,
          beds: [{ id: 'shared', capacity: 1, travellerIds: ['a', 'b'] }],
        },
      ],
    }),
  ).toEqual([
    'bed_capacity_exceeded:shared',
    'separate_bed_required:a',
    'room_occupancy_exceeded:room',
  ]);
  expect(evaluateTravelLodging(group, { ...lodging, rooms: [] })).toEqual([
    'traveller_unassigned:a',
    'traveller_unassigned:b',
  ]);
});

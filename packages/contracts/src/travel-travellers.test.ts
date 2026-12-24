import { describe, expect, it } from 'vitest';
import { travelGroupSchema, travelTravellerSchema } from './travel-travellers.ts';

const traveller = {
  id: '0c9ed783-4273-4e38-9e57-8c1ce869d906',
  category: 'adult',
  ageYears: null,
  separateBedRequired: true,
  checkedBaggageGrams: 20_000,
};
const group = {
  id: '97212a80-f17e-426f-a6ed-095e50d942ec',
  userId: 'cc32e836-bc4f-4f65-b35c-14be094189f4',
  tripId: 'da5289af-dffe-4b50-8d88-fc94178f7e1a',
  revision: 1,
  travellers: [traveller],
};

describe('travel group requirements', () => {
  it('retains separate beds and baggage for each of four travellers', () => {
    const ids = [
      traveller.id,
      '52f1a55e-67bc-44e2-8cfe-779343c17002',
      '11c0d04b-9514-4ad8-983f-aaf4c21f32f2',
      'fd24dd6f-e6da-482a-81c9-dcc7c5279906',
    ];
    const input = { ...group, travellers: ids.map((id) => ({ ...traveller, id })) };
    expect(travelGroupSchema.parse(input)).toEqual(input);
  });

  it('preserves unknown requirements without assuming shared beds or no baggage', () => {
    const input = { ...traveller, separateBedRequired: null, checkedBaggageGrams: null };
    expect(travelTravellerSchema.parse(input)).toEqual(input);
    expect(
      travelTravellerSchema.parse({ ...input, checkedBaggageGrams: 0 }).checkedBaggageGrams,
    ).toBe(0);
  });

  it('rejects duplicate members, empty groups and invalid revisions', () => {
    expect(
      travelGroupSchema.safeParse({ ...group, travellers: [traveller, traveller] }).success,
    ).toBe(false);
    expect(travelGroupSchema.safeParse({ ...group, travellers: [] }).success).toBe(false);
    expect(travelGroupSchema.safeParse({ ...group, revision: 0 }).success).toBe(false);
  });

  it.each([
    { ageYears: -1 },
    { checkedBaggageGrams: -1 },
    { checkedBaggageGrams: 1.5 },
    { category: 'booked' },
    { reservationStatus: 'confirmed' },
  ])('rejects invalid or unsupported traveller data %#', (patch) => {
    expect(travelTravellerSchema.safeParse({ ...traveller, ...patch }).success).toBe(false);
  });
});

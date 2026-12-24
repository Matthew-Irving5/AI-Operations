import { z } from 'zod';

/** Requirements are supplied by the user and do not imply a reservation. */
export const travelTravellerSchema = z.strictObject({
  id: z.string().uuid(),
  category: z.enum(['adult', 'child', 'infant', 'unspecified']),
  ageYears: z.int().min(0).max(120).nullable(),
  separateBedRequired: z.boolean().nullable(),
  checkedBaggageGrams: z.int().nonnegative().nullable(),
});

/** The complete membership of one trip group at a given revision. */
export const travelGroupSchema = z
  .strictObject({
    id: z.string().uuid(),
    userId: z.string().uuid(),
    tripId: z.string().uuid(),
    revision: z.int().positive(),
    travellers: z.array(travelTravellerSchema).min(1),
  })
  .superRefine(({ travellers }, context) => {
    const seen = new Set<string>();
    for (const [index, traveller] of travellers.entries()) {
      if (seen.has(traveller.id)) {
        context.addIssue({
          code: 'custom',
          path: ['travellers', index, 'id'],
          message: 'Traveller IDs must be unique within a group',
        });
      }
      seen.add(traveller.id);
    }
  });

export type TravelTraveller = z.infer<typeof travelTravellerSchema>;
export type TravelGroup = z.infer<typeof travelGroupSchema>;

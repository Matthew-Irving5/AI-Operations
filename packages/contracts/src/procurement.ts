import { z } from 'zod';

const requirement = {
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  label: z.string().trim().min(1).max(300),
};

export const procurementRequirementSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...requirement, kind: z.literal('hard') }),
  z.strictObject({
    ...requirement,
    kind: z.literal('preference'),
    weight: z.number().int().min(1).max(100),
  }),
]);

export type ProcurementRequirement = z.infer<typeof procurementRequirementSchema>;

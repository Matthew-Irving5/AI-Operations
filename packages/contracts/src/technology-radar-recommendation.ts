import { z } from 'zod';
import { technologyRadarObservationSchema } from './technology-radar.ts';

// A plan describes required isolation. It grants no authority to execute code.
export const frontierSandboxPlanSchema = z.strictObject({
  disposable: z.literal(true),
  productionCredentials: z.literal(false),
  personalData: z.literal(false),
  userMachineAccess: z.literal(false),
  cpuLimit: z.number().int().positive(),
  memoryMiBLimit: z.number().int().positive(),
  timeoutSeconds: z.number().int().positive(),
  network: z.literal('deny'),
  captureArtifacts: z.literal(true),
  destroyAfterRun: z.literal(true),
});

export const technologyRadarRecommendationInputSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('recommendation'),
    observation: technologyRadarObservationSchema,
  }),
  z.strictObject({
    mode: z.literal('isolated_sandbox_plan'),
    observation: technologyRadarObservationSchema,
    plan: frontierSandboxPlanSchema,
  }),
]);

export function assessTechnologyRadarRecommendation(input: unknown) {
  const parsed = technologyRadarRecommendationInputSchema.parse(input);
  if (parsed.observation.status === 'uncertain') {
    return { kind: 'watch', reason: 'evidence_unconfirmed' } as const;
  }
  if (parsed.mode === 'isolated_sandbox_plan') {
    return { kind: 'sandbox_plan', plan: parsed.plan } as const;
  }
  return { kind: 'recommendation' } as const;
}

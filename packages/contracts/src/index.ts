import { z } from 'zod';
export * from './agents.ts';
export * from './action-policy.ts';
export * from './conversations.ts';
export * from './evidence.ts';
export * from './execution.ts';
export * from './observability.ts';
export * from './technology-radar.ts';
export * from './technology-radar-recommendation.ts';

export const capabilitySchema = z.enum([
  'view_sensitive_data',
  'configure_managers',
  'change_budget',
  'launch_on_demand_run',
  'approve_local_plan',
  'export_data',
  'manage_connections',
  'manage_devices',
]);
export const actionRequestSchema = z.object({
  idempotencyKey: z.string().uuid(),
  actionType: z.string().min(1).max(100),
  targetId: z.string().uuid(),
  reason: z.string().max(1000),
});
export const budgetCategorySchema = z.enum(['recurring', 'on_demand']);
export const aiOutputSchema = z
  .object({
    summary: z.string().min(1),
    findings: z.array(
      z
        .object({ claim: z.string().min(1), evidenceIds: z.array(z.string().min(1)).min(1) })
        .strict(),
    ),
    recommendations: z.array(z.string()),
    actions: z.array(
      z
        .object({
          type: z.string().min(1),
          title: z.string().min(1),
          risk: z.enum(['low', 'medium', 'high', 'critical']),
        })
        .strict(),
    ),
    alerts: z.array(z.string()),
    evidence: z.array(z.object({ id: z.string().min(1), source: z.string().min(1) }).strict()),
    uncertainties: z.array(z.string()),
    report_sections: z.array(
      z.object({ code: z.string().min(1), title: z.string().min(1), content: z.string() }).strict(),
    ),
  })
  .strict();
export type AiOutput = z.infer<typeof aiOutputSchema>;
export const notificationRequestSchema = z.object({
  type: z.string().min(1),
  subject: z.string().min(1).max(200),
  body: z.string().min(1),
  dedupeKey: z.string().min(8).max(200),
  correlationId: z.string().uuid(),
});
export * from './career-opportunity.ts';
export * from './career-opportunity-fit.ts';
export * from './procurement.ts';
export * from './travel.ts';
export * from './travel-travellers.ts';
export * from './travel-trip.ts';
export * from './travel-stay.ts';
export * from './travel-itinerary.ts';
export * from './travel-plan.ts';
export * from './health-plan.ts';
export * from './finance-opportunities.ts';
export * from './finance-offer.ts';
export * from './finance-offer-source.ts';
export * from './finance-account-eligibility.ts';
export * from './finance-offer-decision.ts';
export * from './travel-research-revision.ts';
export * from './travel-specialist-handoff.ts';
export * from './travel-research-result.ts';
export * from './procurement-watch.ts';
export * from './planner-actions.ts';

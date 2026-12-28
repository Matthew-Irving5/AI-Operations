import { z } from "npm:zod@4.6.6";

// Boundary projection of the canonical conversation entity link contract.
export const conversationEntityLinkSchema = z.strictObject({
  contractVersion: z.literal(1),
  id: z.string().uuid(),
  conversationId: z.string().uuid(),
  userId: z.string().uuid(),
  messageId: z.string().uuid().nullable(),
  entityType: z.enum([
    "workflow_run",
    "report",
    "action",
    "execution_request",
    "finance_close",
    "finance_opportunity",
    "travel_trip",
    "travel_watch",
    "procurement_item",
    "health_plan",
    "health_finding",
    "career_project",
    "career_opportunity",
    "career_radar_candidate",
    "digital_finding",
    "digital_plan",
    "planner_commitment",
    "time_block",
    "evidence_reference",
  ]),
  entityId: z.string().uuid(),
  relation: z.enum(["context", "produced_by", "supports", "supersedes"]),
  createdAt: z.string().datetime({ offset: true }),
});

import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const localSupabaseWorkspaceFiles = [
  'packages/manager-core/src/action-execution.ts',
  'packages/manager-core/src/gmail-command-router.ts',
  'packages/contracts/src/agents.ts',
  'packages/contracts/src/action-policy.ts',
  'packages/contracts/src/career-opportunity-fit.ts',
  'packages/contracts/src/career-opportunity.ts',
  'packages/contracts/src/conversations.ts',
  'packages/contracts/src/evidence.ts',
  'packages/contracts/src/execution.ts',
  'packages/contracts/src/index.ts',
  'packages/contracts/src/health-plan.ts',
  'packages/contracts/src/finance-opportunities.ts',
  'packages/contracts/src/finance-offer.ts',
  'packages/contracts/src/finance-offer-source.ts',
  'packages/contracts/src/finance-account-eligibility.ts',
  'packages/contracts/src/finance-offer-decision.ts',
  'packages/contracts/src/procurement.ts',
  'packages/contracts/src/planner-actions.ts',
  'packages/contracts/src/procurement-watch.ts',
  'packages/contracts/src/technology-radar-recommendation.ts',
  'packages/contracts/src/technology-radar.ts',
  'packages/contracts/src/travel-itinerary.ts',
  'packages/contracts/src/travel-plan.ts',
  'packages/contracts/src/travel-specialist-handoff.ts',
  'packages/contracts/src/travel-research-result.ts',
  'packages/contracts/src/travel-research-revision.ts',
  'packages/contracts/src/travel-stay.ts',
  'packages/contracts/src/travel-travellers.ts',
  'packages/contracts/src/travel-trip.ts',
  'packages/contracts/src/travel.ts',
  'packages/manager-core/src/delegation.ts',
  'packages/manager-core/src/delegation-runtime.ts',
  'packages/manager-core/src/delegation-persistence.ts',
  'packages/manager-core/src/handoff-runtime.ts',
  'packages/manager-core/src/handoff-persistence.ts',
  'packages/contracts/src/observability.ts',
  'packages/manager-core/src/delegation.ts',
  'packages/manager-core/src/delegation-persistence.ts',
  'packages/manager-core/src/delegation-runtime.ts',
  'packages/manager-core/src/handoff-persistence.ts',
  'packages/manager-core/src/handoff-runtime.ts',
  'packages/db/src/database.types.ts',
  'packages/ai-runtime/src/governance.ts',
  'packages/ai-runtime/src/index.ts',
  'packages/ai-runtime/src/eval.ts',
  'packages/ai-runtime/src/manager-eval-fixtures.ts',
  'packages/integrations/src/gmail-inbound.ts',
  'packages/integrations/src/gmail.ts',
  'packages/observability/src/index.ts',
  'packages/test-fixtures/src/agent-runtime.ts',
] as const;

export function copyLocalSupabaseWorkspaceFiles(
  repositoryRoot: string,
  temporaryRoot: string,
): void {
  for (const relativePath of localSupabaseWorkspaceFiles) {
    const destinationPath = join(temporaryRoot, relativePath);
    mkdirSync(dirname(destinationPath), { recursive: true });
    cpSync(join(repositoryRoot, relativePath), destinationPath);
  }
}

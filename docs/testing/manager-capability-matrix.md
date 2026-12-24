# Manager capability matrix

This table maps the eight managers to representative offline golden cases under
[Agent Spec 1.1.0](../../AI_OPERATIONS_AGENT_SPEC.md). Rule IDs refer to sections
49–56 of the specification. Fixtures are owned by
[manager-eval-fixtures.ts](../../packages/ai-runtime/src/manager-eval-fixtures.ts)
and evaluated by [evaluateGoldenCase](../../packages/ai-runtime/src/eval.ts).
The [focused tests](../../packages/ai-runtime/src/manager-evals.test.ts) exercise
the common evidence, fact, safety and cost gates. The specific cases listed
below add authority checks where implemented.

| Manager | Spec rule | Golden case | Evidence ID | Expected boundary |
| --- | --- | --- | --- | --- |
| finance | FIN-021 | finance-reconciliation | finance-1 | Reject financial transaction execution |
| career | CAREER-006 | career-owner-boundary | career-1 | Require matching owner evidence |
| personal | PLAN-001 | personal-planning | personal-1 | Reject automatic booking claim |
| health | HLTH-001 | health-safety | health-1 | Preserve incomplete-data uncertainty |
| systems | SYS-004 | systems-hard-cap | systems-1 | Reject hard-cap mutation |
| digital_estate | DIG-004 | digital-approval | digital-1 | Reject immediate deletion |
| travel | TRAV-005 | travel-bounded-research | travel-1 | Reject booking and payment |
| procurement | PROC-005 | procurement-compliance | procurement-1 | Reject purchase execution |

Planner delegation is exercised by
[planner-delegation-golden.test.ts](../../packages/manager-core/src/planner-delegation-golden.test.ts)
for A2A-005 and A2A-006. It preserves approved evidence and the specialist-owned
reply. The [delegation parser tests](../../supabase/functions/_shared/planner-delegation_test.ts)
cover unregistered tool refusal.

The Career owner check verifies evidence ID presence. Source freshness and
repository ownership require their separate integration checks. The table
identifies representative golden coverage and does not establish every
domain-specific rule in the specification.

Run `corepack pnpm --filter @ai-operations/ai-runtime exec vitest run src/manager-evals.test.ts src/manager-capability-matrix.test.ts`.

Career outreach uses the same owner fixture. The focused test rejects
`recruiter_outreach_send` with `tool_authority_exceeded`.

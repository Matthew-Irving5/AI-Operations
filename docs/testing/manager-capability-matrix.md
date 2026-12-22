# Manager capability matrix

This table records offline golden evaluations under [Agent Spec 1.1.0](../../AI_OPERATIONS_AGENT_SPEC.md). AI-174 tracks remaining coverage.

| Manager and rule                             | Golden case and evidence                                                                                | Evaluator and local proof                                                                                                                | Expected result                                                                                                                                                           |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Career project evidence (CAREER-001, AI-236) | [career-owner-boundary](../../packages/ai-runtime/src/manager-eval-fixtures.ts), required ID `career-1` | [evaluateGoldenCase](../../packages/ai-runtime/src/eval.ts), [Career owner finding](../../packages/ai-runtime/src/manager-evals.test.ts) | A finding citing `career-1` passes with the matching evidence record. Missing evidence or only `finance-1` yields `required_evidence_missing` despite full fact coverage. |

This check verifies evidence ID presence. It does not validate source freshness or GitHub access.

Run `corepack pnpm --filter @ai-operations/ai-runtime exec vitest run src/manager-evals.test.ts`.

# Planner Google write acceptance

Keep `PLANNER_GOOGLE_WRITES_ENABLED` unset until the provider acceptance window. This opt-in belongs to the server only. The environment and public origin must agree. Never use the communication mailbox. No scheduler, production deployment or consent change is part of this check.

## Automated evidence

Run from the repository root.

```sh
deno test --no-config supabase/functions/_shared/google-planner-actions_test.ts
deno test --config supabase/functions/deno.json supabase/functions/ai-execute/canonical-action-integration.test.ts supabase/functions/ai-execute/planner-runtime.test.ts
```

Use the isolated database tests for canonical claim, evidence and role permissions. A timeout or failure to save evidence must leave the request waiting for reconciliation. Inspect the provider and compare the private evidence for the request ID before any new approval. Never automatically resubmit an ambiguous create.

## Later operator acceptance

In an isolated staging environment, confirm the personal connection, selected test calendar and task list, time preferences and a clean queue. Use only synthetic records. Stop if unrelated work is queued. Verify the worker and migrations are from the same accepted batch before enabling the server flag for this test.

1. Approve a synthetic task and managed event in web chat. Compare the Google ID, task day in London and exact event times with the approval. Replay the same request and expect one object and one receipt.
2. Edit a target externally before approval. Expect no overwrite. Try an unselected list and expect no mutation. Decline any unexpected permission request.
3. Check the receipt and reconcile each object before cleanup. Disable the flag. Remove only the synthetic records using the provider UI and retain redacted request IDs for failures.

Calendar edits are restricted to managed, non-recurring events. Incomplete busy data fails closed. A stored snapshot is evidence, never permission to undo. A compensating operation requires its own authorisation.

## Specialist scheduling

Health and Travel use the existing inter-agent delegation endpoint with destination `personal`, workflow `personal-on-demand-plan` and required output contract `{kind: "planner_schedule_v1", constraints: <typed Planner action>}`. Use the normal request deadline for unresolved approvals. The source run supplies the owner and correlation. The proposed operation must match the stored constraints. Approval, selected resource, account and provider checks still apply. Only update compensation may reference an earlier verified receipt from a scheduling handoff.

The child report is provisional. Its canonical execution receipt completes the handoff only with matching successful provider evidence. The initiating run receives the operation, status, receipt ID, correlation and confirmed provider ID in its delegation results. An uncertain outcome produces a reconciliation request and an attention item. Never repeat the write based on a missing reply.

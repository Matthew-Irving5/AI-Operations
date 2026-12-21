# AI Operations

## Active workflow for Codex and Instant

This overrides older delivery instructions in tickets, skills and pass documents. Keep product scope and security requirements intact. Use the current client model. No pass prompt, committed readback, universal doctor, browser suite or separate approval ceremony per ticket.

1. The parent session owns the queue. Check Linear AI Operations Production Completion (P-AI-2), open PRs and active worktrees. Take failed reviews first, then the first explicitly prioritised ticket, then independent unblocked Todo work. Skip tracking parents and tickets with open children. If Todo runs low, check blockers and the actual merged interfaces, then promote ready work from Backlog. Split broad work into linked children first. Preserve parent acceptance and dependencies until every outcome is verified.
2. One small observable change with a focused check, typically 5-20 minutes. Escalate hard reasoning to Codex. Assign one owner per ticket. Set In Progress, record branch and shared files in Linear, recheck ownership before editing. Give each parallel agent an isolated git worktree from origin/main and a distinct branch. Never reuse another checkout, race on generated types or share mutable fixtures. Serialise only the contended step (local DB reset, preview build or shared file).
3. Read the ticket and direct contracts. Implement, inspect diff and run focused tests using corepack pnpm or the relevant native runner. Exercise real roles, denied paths and affected callers for DB, API and service changes. Use ai-operations-integrate for those boundaries. Start Docker or browsers only when needed. Fix failures at source.
4. Push a focused PR with issue, tests, results and remaining checks. Parent handles CI, conflicts and protected merges using docs/testing/release-promotion.md. Keep manual tickets open across merge. After automatic verification and merge record SHA and mark Done. For user journeys, subjective AI behaviour or interactive providers, move to In Review only after successful staging and send Matthew the steps, pass and fail examples. Only his pass closes manual work. Reopen failed tickets, preserve his report and assign a fix with a regression check.
5. Immediately refill free slots after handoff, completion or external wait. Continue independent branches during acceptance. Recheck waiting PRs, failures and feedback between assignments. Stop only when the session is stopped or no safe work remains. Summarise completed, awaiting review and blocked items with resume details. No background polling is implied after the session ends.

## Repository identity

- Product: **AI Operations**
- Allowed GitHub owner: **Matthew-Irving5**
- This repository and any runtime GitHub source must be owned by `Matthew-Irving5`.
- Never inspect, search, clone, query, modify, or interact with any repository owned by `BrightSG`.
- If repository ownership cannot be verified, stop before reading further repository content.

## Authoritative files

Before editing, read the complete Linear ticket and its exact named interfaces. The ticket author must already have reconciled the applicable specifications and dependencies. Consult the relevant sections of the three authoritative root specifications when the ticket touches their domain or a contract mismatch is discovered; do not load all three entire documents for every small implementation:

1. `AI_OPERATIONS_AGENT_SPEC.md` - authoritative for manager identities, responsibilities, ownership, communication, command authority, handoffs, and agent capabilities.
2. `AI_OPERATIONS_BUILD_SPEC.md` - authoritative for platform/product architecture, infrastructure, security, data, integrations, testing, and delivery.
3. `AI_OPERATIONS_FRONTEND_DESIGN_CONSTITUTION.md` - authoritative for visual design, interaction, accessibility, frontend architecture, and frontend review.
4. `CODEX_PASS_PROMPTS.md` and `docs/build/PASS_LEDGER.md` when working on a historical build pass.
5. Relevant ADRs, architecture documents, tests, and workflows for the changed area.

Apply authority by subject: the Agent Spec controls agent behavior and provider ownership; the Build Spec controls platform, security, data, integrations, and delivery; the Frontend Constitution controls visual and interaction quality. Current code and deployed infrastructure are evidence of implementation, not authority to change these contracts. Preserve each specification's authority within its subject; where a cross-domain conflict remains, identify it in the issue evidence and follow the explicit issue/project decision rather than silently changing a contract. Do not reduce scope, replace locked architecture, or create an MVP.

## Safety boundaries

Never:

- access BrightSG;
- commit secrets;
- place production personal data in source or tests;
- weaken authentication, RLS, MFA, budget controls, action approvals, or local-file safety;
- expose a service-role or API key to browser code;
- add arbitrary remote command execution to the Windows worker;
- make local deletion immediate;
- use unsupported/private Apple APIs;
- send email to a model-generated address;
- allow AI output to change hard spending caps;
- mark tests skipped or loosen assertions merely to pass CI.

## Engineering standards

- TypeScript strict; avoid `any`.
- Python typed and linted.
- Zod schemas at every boundary.
- Database constraints enforce important invariants.
- RLS on every exposed table.
- All privileged operations through authenticated Edge Functions.
- Idempotency for schedules, webhooks, ingestion, notifications, and actions.
- Deterministic calculations must not be delegated to AI.
- AI output must use strict Structured Outputs and validation.
- Sensitive trace payloads must be redacted and separately protected.
- All dates use `timestamptz`; user planning uses `Europe/London`.
- Currency values use decimal/numeric or integer minor units, never binary floating point.
- Migrations are forward-safe and tested from an empty database.
- Every external integration has fixtures and failure-path tests.
- Every UI state has loading, empty, error, and permission-denied handling.
- Mobile Safari and desktop Chromium are required targets.


## Limited site MFA change

Only the explicitly authorised temporary site MFA work may alter MFA enforcement. Keep provider accounts, authentication, owner scope, authorisation and all other controls intact. Follow docs/security/mfa-restoration.md and record every new checkpoint. Never use the exception to fix a failing test.

## Operator-owned production setup

Codex may validate configuration and provide guided steps, but the operator must
perform real-account actions: Supabase user/password creation, Microsoft
Authenticator TOTP enrollment, Google OAuth consent, the Gmail delivery test,
Apple Shortcut and Health Export authorization, Windows worker installation and
pairing, personal/finance configuration, backup/restore acceptance, schedule
review, and final production acceptance. These actions must be recorded in the
guided onboarding checklist before spend or email schedules are enabled.

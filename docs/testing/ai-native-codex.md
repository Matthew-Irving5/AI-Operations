# Codex and Instant

Linear remains the work queue. Follow [AGENTS.md](../../AGENTS.md) for continuous pickup. Use the same ownership rules for Remote Desktop sessions.

## Installed on the authorized Windows Codex host

- Ponytail Codex plugin 5.2.0: simplify diffs and favour existing abstractions; never replace feature completeness with less code.
- Selected P-Stack 0.9.30 Codex-port skills (`how`, `blast-radius`, `fix-ci`, `deslop`, `babysit`) are installed at the user skill scope. The full plugin was removed because it crowded the Codex skill-description budget; the existing Superpowers skill covers TDD. No `arena`/`swarm` by default.
- Serena 2.0.0 MCP server: semantically navigate symbols and references. The Codex Desktop app may need to explicitly activate the AI Operations checkout at conversation start. Fallback: built-in language tooling, `rg`, TypeScript and `repo:map`.
- Context7 Codex plugin 1.0.2: consult current third-party library docs **only** when necessary. An OAuth login or network access may be required; never treat installed as proof of authenticated readiness. Fallback: official docs and installed type definitions.
- Existing Superpowers plugin: available, but don't combine whole-methodology workflows with P-Stack. Existing QA, release and auth controls remain authoritative.

These are per-user Codex tools on one machine. They do **not** automatically configure Codex Cloud or unattended jobs on an independent host. To use cloud-run agents, provision safe infrastructure and verify environment parity separately. No new subscription or always-running Symphony daemon was enabled.

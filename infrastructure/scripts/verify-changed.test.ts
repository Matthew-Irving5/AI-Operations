import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildImpactPlan,
  buildPrChecks,
  edgeTestArgs,
  prettierFiles,
  runChecks,
  shellSafeArguments,
  webTestArgs,
  verificationLane,
  selectedChecks,
  explainChecks,
  ticketTestFiles,
  workerTestArgs,
  sqlTestArgs,
} from './verify-changed';

test('isolated SQL test changes target pgTAP locally and preserve full CI and migration proof', () => {
  const first = 'supabase/tests/finance_account_boundary.sql';
  const second = 'supabase/tests/finance_transaction_provenance.sql';
  assert.deepEqual(sqlTestArgs([second, first, first], false), [
    'pnpm',
    'exec',
    'supabase',
    'test',
    'db',
    '--local',
    first,
    second,
  ]);
  assert.equal(sqlTestArgs([first], true), null);
  for (const extra of [
    'supabase/migrations/example.sql',
    'supabase/fixtures/local_application_role_acl_baseline.sql',
    'supabase/tests/missing.sql',
  ]) {
    assert.equal(sqlTestArgs([first, extra], false), null);
  }
  assert.ok(
    selectedChecks(buildImpactPlan([first]), 'boundary').some(
      ({ command }) => command.includes('supabase test db') || command.includes('test:db'),
    ),
  );
});

test('observability source changes select its Edge import-map consumers', () => {
  const plan = buildImpactPlan(['packages/observability/src/index.ts']);
  assert.equal(plan.edge, true);
  assert.ok(
    selectedChecks(plan, 'pr').some(({ name }) => name === 'Edge import graph compatibility'),
  );
  assert.ok(selectedChecks(plan, 'boundary').some(({ name }) => name === 'Edge contract tests'));
  assert.equal(buildImpactPlan(['packages/observability/src/example.test.ts']).edge, false);
});

test('shared contract source changes select workspace and Edge consumers', () => {
  const plan = buildImpactPlan(['packages/contracts/src/index.ts']);
  assert.equal(plan.edge, true);
  assert.deepEqual(plan.packages, [
    'ai-runtime',
    'contracts',
    'manager-core',
    'observability',
    'test-fixtures',
  ]);
  const core = selectedChecks(plan, 'core');
  const pr = selectedChecks(plan, 'pr');
  for (const directory of ['ai-runtime', 'manager-core', 'observability', 'test-fixtures']) {
    const filter = `@ai-operations/${directory} `;
    assert.ok(
      core.some(({ command }) => command.includes(filter) && command.endsWith('typecheck')),
    );
    assert.ok(pr.some(({ command }) => command.includes(filter) && command.endsWith('typecheck')));
  }
  assert.ok(pr.some(({ name }) => name === 'Edge import graph compatibility'));
  assert.ok(selectedChecks(plan, 'boundary').some(({ name }) => name === 'Edge contract tests'));
  assert.equal(buildImpactPlan(['packages/contracts/src/example.test.ts']).edge, false);
});

test('isolated Windows worker test changes target pytest files locally', () => {
  const first = 'apps/windows-worker/tests/test_config.py';
  const second = 'apps/windows-worker/tests/test_inventory.py';
  const full = ['-m', 'pytest', '-p', 'no:cacheprovider'];
  assert.deepEqual(workerTestArgs([second, first, first]), [
    ...full,
    'tests/test_config.py',
    'tests/test_inventory.py',
  ]);
  for (const extra of [
    'apps/windows-worker/src/worker.py',
    'apps/windows-worker/tests/test_missing.py',
    'packages/contracts/src/index.ts',
  ]) {
    assert.deepEqual(workerTestArgs([first, extra]), full);
  }
});

test('database fixtures select database verification', () => {
  const plan = buildImpactPlan(['supabase/fixtures/local_application_role_acl_baseline.sql']);
  assert.deepEqual(plan.unclassifiedFiles, []);
  assert.equal(plan.db, true);
  assert.ok(selectedChecks(plan, 'boundary').some((check) => check.name.includes('Database')));
});

test('ticket web tests can be selected explicitly without bypassing other boundaries', () => {
  const testFile = 'apps/web/lib/google-picker-token.test.ts';
  const args = ticketTestFiles(['--test-file', testFile, `--test-file=${testFile}`, '--plan']);
  const plan = buildImpactPlan(['apps/web/lib/google-picker-token.ts'], args);
  assert.deepEqual(plan.webTestFiles, [testFile]);
  assert.deepEqual(webTestArgs(plan), [
    'pnpm',
    '--filter',
    '@ai-operations/web',
    'exec',
    'vitest',
    'run',
    'lib/google-picker-token.test.ts',
  ]);
  assert.ok(selectedChecks(plan, 'core').some(({ name }) => name === 'Web typecheck'));
  assert.throws(() => buildImpactPlan(['apps/web/lib/auth.ts'], [testFile]), /non-security/);
  assert.throws(
    () => buildImpactPlan(['packages/contracts/src/index.ts'], [testFile]),
    /non-security/,
  );
  assert.throws(
    () => buildImpactPlan(['apps/web/lib/example.ts'], ['apps/web/../bad.test.ts']),
    /Invalid ticket/,
  );
  assert.throws(
    () => buildImpactPlan(['apps/web/lib/example.ts'], ['apps/web/missing.test.ts']),
    /Invalid ticket/,
  );
  assert.throws(() => ticketTestFiles(['--test-file']), /Missing value/);
});

test('unclassified paths block every verification lane, including mixed changes', () => {
  const plan = buildImpactPlan([
    'apps/web/app/page.tsx',
    'unknown-runtime.ts',
    'packages/not-registered/src/index.ts',
  ]);
  assert.deepEqual(plan.unclassifiedFiles, [
    'unknown-runtime.ts',
    'packages/not-registered/src/index.ts',
  ]);
  for (const lane of ['all', 'core', 'boundary', 'pr'] as const) {
    assert.throws(() => selectedChecks(plan, lane), /Unclassified verification impact/);
  }
  assert.deepEqual(
    buildImpactPlan(['README.md', 'docs/testing/example.md', 'packages/contracts/src/index.ts'])
      .unclassifiedFiles,
    [],
  );
});

test('isolated Picker token tests select only their Vitest files without browser or service setup', () => {
  const plan = buildImpactPlan([
    'apps/web/lib/google-picker-token.test.ts',
    'apps/web/lib/google-picker-token-memory.test.ts',
    'apps/web/lib/google-picker-token.test.ts',
  ]);
  assert.deepEqual(webTestArgs(plan), [
    'pnpm',
    '--filter',
    '@ai-operations/web',
    'exec',
    'vitest',
    'run',
    'lib/google-picker-token-memory.test.ts',
    'lib/google-picker-token.test.ts',
  ]);
  assert.equal(plan.browser, false);
  assert.equal(plan.workerPreview, false);
  assert.equal(plan.db, false);
  assert.equal(plan.edge, false);
  assert.equal(plan.security, false);
});

test('mixed, unknown and security-sensitive web changes retain conservative routing', () => {
  for (const extra of [
    'apps/web/lib/google-picker-token.ts',
    'apps/web/lib/unknown.test.ts',
    'apps/web/lib/auth.ts',
  ]) {
    const plan = buildImpactPlan(['apps/web/lib/google-picker-token.test.ts', extra]);
    assert.equal(plan.browser, true);
    assert.deepEqual(plan.webTestFiles, []);
    assert.deepEqual(webTestArgs(plan), ['pnpm', '--filter', '@ai-operations/web', 'test']);
    if (extra.endsWith('/auth.ts')) assert.equal(plan.security, true);
  }
});

test('browser and Worker preview impact never schedules unattended browser checks', () => {
  const plan = buildImpactPlan(['apps/web/middleware.ts', 'tests/e2e/example.spec.ts']);
  assert.equal(plan.browser, true);
  assert.equal(plan.workerPreview, true);
  for (const lane of ['all', 'core', 'boundary', 'pr'] as const) {
    const checks = selectedChecks(plan, lane);
    if (lane === 'all' || lane === 'core') {
      assert.ok(checks.some(({ name }) => name === 'Web test'));
    }
    assert.ok(
      !checks.some(({ command }) => /playwright|chromium|run-e2e|worker-preview/i.test(command)),
    );
  }
});

test('release-only changes do not pay browser E2E', () => {
  const plan = buildImpactPlan(['infrastructure/scripts/release-gate.ts']);
  assert.equal(plan.browser, false);
  assert.equal(plan.fullCore, false);
});

test('frontend changes select browser proof', () => {
  const plan = buildImpactPlan(['apps/web/app/page.tsx']);
  assert.equal(plan.browser, true);
  assert.ok(plan.profiles.includes('frontend'));
});

test('auth session boundary changes select production Worker browser proof', () => {
  const plan = buildImpactPlan(['apps/web/middleware.ts']);
  assert.equal(plan.workerPreview, true);
  assert.equal(plan.browser, true);
  assert.equal(plan.security, true);
  assert.ok(plan.profiles.includes('worker-preview'));
});

test('web runtime dependency changes select production Worker browser proof', () => {
  const plan = buildImpactPlan(['apps/web/package.json']);
  assert.equal(plan.workerPreview, true);
  assert.ok(plan.profiles.includes('worker-preview'));
});

test('database security changes select DB and security proof', () => {
  const plan = buildImpactPlan(['supabase/migrations/20261001_rls_policy.sql']);
  assert.equal(plan.db, true);
  assert.equal(plan.security, true);
});

test('Deno Edge files bypass Prettier and use the Edge formatter lane', () => {
  assert.deepEqual(prettierFiles(['supabase/functions/feedback-submit/index.ts']), []);
  assert.deepEqual(prettierFiles(['apps/web/app/page.tsx']), ['apps/web/app/page.tsx']);
});

test('Windows command arguments preserve route-group paths through cmd.exe', () => {
  const path = 'apps/web/app/(app)/design-system/page.tsx';

  assert.deepEqual(shellSafeArguments(['--check', path], 'win32'), [
    '--check',
    '"apps/web/app/(app)/design-system/page.tsx"',
  ]);
  assert.deepEqual(shellSafeArguments(['--check', path], 'linux'), ['--check', path]);
});

test('independent changed-surface checks continue and summarize failures without leaking secrets', () => {
  const invoked: string[] = [];
  const output: string[] = [];
  let clock = 0;
  const results = runChecks(
    [
      { name: 'lint', command: 'pnpm lint', execute: () => undefined },
      { name: 'database', command: 'pnpm test:db', execute: () => undefined },
      { name: 'edge tests', command: 'deno test', execute: () => undefined },
    ],
    {
      execute: (check) => {
        invoked.push(check.name);
        if (check.name === 'lint') throw new Error('api_key=very-secret-value');
      },
      now: () => (clock += 5),
      write: (text) => output.push(text),
    },
  );

  assert.deepEqual(invoked, ['lint', 'database', 'edge tests']);
  assert.deepEqual(
    results.map(({ name, status }) => [name, status]),
    [
      ['lint', 'failed'],
      ['database', 'passed'],
      ['edge tests', 'passed'],
    ],
  );
  assert.match(output.join(''), /Check summary: 2 passed, 1 failed, 0 skipped\./);
  assert.match(output.join(''), /pnpm lint/);
  assert.doesNotMatch(output.join(''), /very-secret-value/);
});

test('checks with failed prerequisites are explicitly skipped while unrelated checks still run', () => {
  const invoked: string[] = [];
  const results = runChecks(
    [
      { name: 'Supabase readiness', command: 'supabase start', execute: () => undefined },
      {
        name: 'database tests',
        command: 'pnpm test:db',
        dependencies: ['Supabase readiness'],
        execute: () => undefined,
      },
      { name: 'Edge tests', command: 'deno test', execute: () => undefined },
    ],
    {
      execute: (check) => {
        invoked.push(check.name);
        if (check.name === 'Supabase readiness') throw new Error('Docker engine unavailable');
      },
      write: () => undefined,
    },
  );

  assert.deepEqual(invoked, ['Supabase readiness', 'Edge tests']);
  assert.deepEqual(
    results.map(({ name, status }) => [name, status]),
    [
      ['Supabase readiness', 'failed'],
      ['database tests', 'skipped'],
      ['Edge tests', 'passed'],
    ],
  );
  assert.match(results[1]?.detail ?? '', /prerequisite "Supabase readiness" failed/);
});

test('fast PR lane never schedules formatting, Docker, browser or workspace-wide test commands', () => {
  const plans = [
    buildImpactPlan(['apps/web/app/(app)/overview/page.tsx']),
    buildImpactPlan(['supabase/migrations/20261111_new.sql']),
    buildImpactPlan(['supabase/functions/new-edge/index.ts']),
    buildImpactPlan(['package.json', '.github/workflows/ci.yml']),
  ];
  for (const plan of plans) {
    const commands = buildPrChecks(plan)
      .map((check) => check.command)
      .join('\n');
    assert.doesNotMatch(
      commands,
      /prettier|supabase (?:start|status)|run-e2e|playwright|qa:local|pnpm -r|pnpm build|workspace/i,
    );
  }
});

test('fast PR lane checks critical affected integration and role contracts', () => {
  const edge = buildPrChecks(buildImpactPlan(['supabase/functions/new-edge/index.ts']));
  assert.ok(edge.some((check) => check.name === 'Edge import graph compatibility'));
  const db = buildPrChecks(buildImpactPlan(['supabase/migrations/20261111_new.sql']));
  assert.ok(db.some((check) => check.name === 'Database schema and role contract checks'));
  const release = buildPrChecks(buildImpactPlan(['.github/workflows/deploy-production.yml']));
  assert.ok(release.some((check) => check.name === 'Release provenance contract'));
  const catalog = buildPrChecks(
    buildImpactPlan(['docs/testing/platform-live-role-catalog-20261111.json']),
  );
  assert.ok(catalog.some((check) => check.name === 'Dated role catalog contract'));
});

test('Edge contract runners grant environment access only to the site MFA mode', () => {
  const local = readFileSync(new URL('./verify-changed.ts', import.meta.url), 'utf8');
  const ci = readFileSync('.github/workflows/edge-functions.yml', 'utf8');
  assert.match(
    local,
    /'test',\s*'--no-config',\s*'--allow-env=AI_OPS_SITE_MFA_MODE',\s*\.\.\.tests/,
  );
  assert.match(ci, /deno test --no-config --allow-env=AI_OPS_SITE_MFA_MODE supabase\/functions/);
});

test('local Edge test-only diffs select each changed Deno suite once', () => {
  const google = 'supabase/functions/_shared/google-sync_test.ts';
  const worker = 'supabase/functions/_shared/worker-protocol_test.ts';
  const flags = ['test', '--no-config', '--allow-env=AI_OPS_SITE_MFA_MODE'];
  const single = buildImpactPlan([google.replaceAll('/', '\\')]);
  assert.equal(single.edge, true);
  assert.deepEqual(edgeTestArgs(single.files, false), [...flags, google]);
  assert.deepEqual(edgeTestArgs([google, worker, google], false), [...flags, google, worker]);
});

test('CI and uncertain Edge changes retain the full suite', () => {
  const google = 'supabase/functions/_shared/google-sync_test.ts';
  const full = edgeTestArgs([google], true);
  assert.ok(full.includes(google));
  assert.ok(full.includes('supabase/functions/_shared/worker-protocol_test.ts'));
  for (const path of [
    'supabase/functions/_shared/google-sync.ts',
    'supabase/functions/_shared/deleted_test.ts',
    'supabase/functions/deno.json',
    'supabase/functions/example/index.ts',
    'README.md',
  ]) {
    assert.deepEqual(edgeTestArgs([google, path], false), full);
  }
});

test('local Health parser changes select its contract without unrelated Edge suites', () => {
  const source = 'supabase/functions/_shared/health-ingest-contract.ts';
  const suite = 'supabase/functions/_shared/health-ingest-contract_test.ts';
  const unrelated = 'supabase/functions/_shared/google-sync_test.ts';
  const flags = ['test', '--no-config', '--allow-env=AI_OPS_SITE_MFA_MODE'];
  assert.deepEqual(edgeTestArgs([source, suite], false), [...flags, suite]);
  assert.ok(!edgeTestArgs([source, suite], false).includes(unrelated));
  const full = edgeTestArgs([source, suite], true);
  assert.ok(full.includes(unrelated));
  for (const files of [[source], [source, suite, unrelated], [source, suite, 'unknown.ts']]) {
    assert.deepEqual(edgeTestArgs(files, false), full);
  }
});

test('Health snapshot transport changes select their focused Edge contract', () => {
  const source = 'supabase/functions/_shared/health-snapshot-file.ts';
  const suite = 'supabase/functions/_shared/health-snapshot-file_test.ts';
  const unrelated = 'supabase/functions/_shared/google-sync_test.ts';
  const flags = ['test', '--no-config', '--allow-env=AI_OPS_SITE_MFA_MODE'];
  assert.deepEqual(edgeTestArgs([source, suite], false), [...flags, suite]);
  assert.ok(!edgeTestArgs([source, suite], false).includes(unrelated));
  const full = edgeTestArgs([source, suite], true);
  assert.ok(full.includes(unrelated));
  for (const files of [
    [source],
    [source, suite, unrelated],
    [source, suite, 'supabase/functions/mobile-snapshot-ingest/index.ts'],
  ]) {
    assert.deepEqual(edgeTestArgs(files, false), full);
  }
});

test('full local and scheduled Edge runs select the provider submission suite once', () => {
  const suite = 'supabase/functions/ai-execute/provider-submission.test.ts';
  const local = edgeTestArgs(['supabase/functions/ai-execute/index.ts'], false);
  assert.deepEqual(
    local.filter((arg) => arg === suite),
    [suite],
  );
  const workflow = readFileSync('.github/workflows/edge-functions.yml', 'utf8');
  const commands = workflow
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('- run: deno test '));
  assert.deepEqual(commands, [
    '- run: deno test --no-config --allow-env=AI_OPS_SITE_MFA_MODE supabase/functions/_shared/*_test.ts',
  ]);
  assert.ok(workflow.includes("-name '*.test.ts' -o -name '*_test.ts'"));
  assert.ok(workflow.includes("! -path 'supabase/functions/_shared/*'"));
  assert.ok(workflow.includes('deno test --config supabase/functions/deno.json "${suites[@]}"'));
});

test('verification lanes reject unknown values instead of passing without checks', () => {
  for (const lane of ['all', 'core', 'boundary', 'pr']) assert.equal(verificationLane(lane), lane);
  assert.equal(verificationLane(undefined), 'all');
  for (const lane of ['', 'unknown', 'PR']) {
    assert.throws(() => verificationLane(lane), /Unsupported verification lane/);
  }
});

test('dry-run reports the actual selected commands and their changed-file reasons', () => {
  const file = 'apps/web/lib/google-picker-token.test.ts';
  const plan = buildImpactPlan([file]);
  const checks = selectedChecks(plan, 'core');
  const report = explainChecks(plan, checks);
  assert.deepEqual(
    report.map(({ name, command }) => ({ name, command })),
    checks.map(({ name, command }) => ({ name, command })),
  );
  const web = report.find(({ name }) => name === 'Web test');
  assert.ok(web);
  assert.match(web.command, /vitest run lib\/google-picker-token\.test\.ts/);
  assert.deepEqual(web.changedFiles, [file]);
  assert.match(web.reason, /Frontend/);
  assert.ok(!report.some(({ name }) => /Chromium|Database|Edge/.test(name)));
  assert.deepEqual(selectedChecks(buildImpactPlan([]), 'all'), []);
});

test('dry-run explains database and Edge boundary selections without executing them', () => {
  const files = ['supabase/migrations/example.sql', 'supabase/functions/example/index.ts'];
  const plan = buildImpactPlan(files);
  const report = explainChecks(plan, selectedChecks(plan, 'boundary'));
  assert.deepEqual(report.find(({ name }) => name === 'Database/backfill tests')?.changedFiles, [
    files[0],
  ]);
  assert.deepEqual(report.find(({ name }) => name === 'Edge contract tests')?.changedFiles, [
    files[1],
  ]);
  assert.ok(report.every(({ reason, command }) => reason.length > 0 && command.length > 0));
});

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { localFunctionDirectories } from './edge-function-inventory.js';
import { sanitize } from './qa-debug.js';

export type CheckStatus = 'passed' | 'failed' | 'skipped';

export type CheckTask = {
  name: string;
  command: string;
  dependencies?: string[];
  execute: () => void;
};

export type CheckResult = {
  name: string;
  command: string;
  status: CheckStatus;
  durationMs: number;
  detail?: string;
};

export function runChecks(
  checks: CheckTask[],
  options: {
    execute?: (check: CheckTask) => void;
    now?: () => number;
    write?: (text: string) => void;
  } = {},
): CheckResult[] {
  const execute = options.execute ?? ((check: CheckTask) => check.execute());
  const now = options.now ?? Date.now;
  const write = options.write ?? ((text: string) => process.stdout.write(text));
  const resultByName = new Map<string, CheckResult>();

  for (const check of checks) {
    if (resultByName.has(check.name)) throw new Error(`Duplicate check name: ${check.name}`);
    const missingDependency = (check.dependencies ?? []).find((name) => !resultByName.has(name));
    if (missingDependency) {
      throw new Error(
        `Check ${check.name} depends on unknown or later check ${missingDependency}.`,
      );
    }

    const failedDependency = (check.dependencies ?? []).find(
      (name) => resultByName.get(name)?.status !== 'passed',
    );
    if (failedDependency) {
      const prerequisite = resultByName.get(failedDependency);
      const detail = `Skipped because prerequisite "${failedDependency}" ${prerequisite?.status ?? 'is missing'}.`;
      resultByName.set(check.name, {
        name: check.name,
        command: check.command,
        status: 'skipped',
        durationMs: 0,
        detail,
      });
      continue;
    }

    const started = now();
    try {
      execute(check);
      resultByName.set(check.name, {
        name: check.name,
        command: check.command,
        status: 'passed',
        durationMs: Math.max(0, now() - started),
      });
    } catch (error) {
      resultByName.set(check.name, {
        name: check.name,
        command: check.command,
        status: 'failed',
        durationMs: Math.max(0, now() - started),
        detail: sanitize(error instanceof Error ? error.message : String(error)),
      });
    }
  }

  const results = [...resultByName.values()];
  const counts = results.reduce(
    (total, result) => ({ ...total, [result.status]: total[result.status] + 1 }),
    { passed: 0, failed: 0, skipped: 0 },
  );
  write(
    `\nCheck summary: ${counts.passed} passed, ${counts.failed} failed, ${counts.skipped} skipped.\n`,
  );
  for (const result of results) {
    const duration = result.durationMs ? ` ${result.durationMs}ms` : '';
    const detail = result.detail ? ` — ${result.detail}` : '';
    write(
      `${result.status.toUpperCase()} ${result.name}${duration}${detail}\n  $ ${sanitize(result.command)}\n`,
    );
  }
  return results;
}

type ImpactPlan = {
  files: string[];
  unclassifiedFiles: string[];
  webTestFiles: string[];
  profiles: string[];
  packages: string[];
  fullCore: boolean;
  browser: boolean;
  workerPreview: boolean;
  db: boolean;
  edge: boolean;
  worker: boolean;
  security: boolean;
};

export function shellSafeArguments(args: string[], platform = process.platform): string[] {
  if (platform !== 'win32') return args;
  return args.map((argument) =>
    /[\s()&|<>^]/.test(argument) ? `"${argument.replaceAll('"', '""')}"` : argument,
  );
}

function run(
  command: string,
  args: string[],
  options: { cwd?: string; timeout?: number } = {},
): void {
  process.stdout.write(`\n$ ${[command, ...args].join(' ')}\n`);
  execFileSync(command, shellSafeArguments(args), {
    cwd: options.cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    timeout: options.timeout ?? 300_000,
  });
}

function output(command: string, args: string[]): string {
  return execFileSync(command, shellSafeArguments(args), {
    encoding: 'utf8',
    shell: process.platform === 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function changedFiles(base: string): string[] {
  const files = new Set<string>();
  const add = (text: string) => {
    for (const file of text.split(/\r?\n/).filter(Boolean)) files.add(file);
  };
  try {
    add(output('git', ['diff', '--name-only', `${base}...HEAD`]));
  } catch {
    try {
      add(output('git', ['diff', '--name-only', 'HEAD^', 'HEAD']));
    } catch {
      // A repository with no parent commit simply has no committed comparison yet.
    }
  }
  try {
    add(output('git', ['diff', '--name-only']));
    add(output('git', ['diff', '--name-only', '--cached']));
    add(output('git', ['ls-files', '--others', '--exclude-standard']));
  } catch {
    // Preserve any committed comparison gathered above.
  }
  return [...files].sort();
}
export function buildImpactPlan(files: string[], requestedWebTests: string[] = []): ImpactPlan {
  const normalized = files.map((file) => file.replaceAll('\\', '/'));
  const rootFiles = new Set([
    '.env.example',
    '.gitattributes',
    '.gitignore',
    '.gitleaks.toml',
    '.prettierignore',
    '.prettierrc.json',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'turbo.json',
    'tsconfig.base.json',
    'deno.lock',
    'playwright.config.ts',
    'playwright.live.config.ts',
    'playwright.visual.config.ts',
    'playwright.worker-preview.config.ts',
  ]);
  const unclassifiedFiles = normalized.filter((file) => {
    if (rootFiles.has(file) || (!file.includes('/') && file.endsWith('.md'))) return false;
    if (file.startsWith('packages/')) {
      const directory = file.split('/')[1];
      return !directory || !packageName(directory);
    }
    return (
      file !== 'supabase/config.toml' &&
      ![
        'apps/web/',
        'apps/windows-worker/',
        'supabase/functions/',
        'supabase/migrations/',
        'supabase/tests/',
        'supabase/fixtures/',
        'infrastructure/scripts/',
        'docs/',
        '.github/workflows/',
        '.agents/',
        'tests/e2e/',
        'tests/e2e-worker/',
      ].some((prefix) => file.startsWith(prefix))
    );
  });
  // These isolated token tests exercise pure helpers without a browser or service.
  // Any other path keeps the existing conservative boundary selection.
  const isolatedWebTests = new Set([
    'apps/web/lib/google-picker-token.test.ts',
    'apps/web/lib/google-picker-token-memory.test.ts',
  ]);
  let webTestFiles =
    normalized.length && normalized.every((file) => isolatedWebTests.has(file) && existsSync(file))
      ? [...new Set(normalized)].sort()
      : [];
  const rootRisk = new Set([
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'turbo.json',
    'tsconfig.base.json',
  ]);
  const routerRisk = normalized.some(
    (file) =>
      file === 'infrastructure/scripts/verify-changed.ts' ||
      file === 'infrastructure/scripts/run-e2e.ts' ||
      file === 'infrastructure/scripts/run-worker-preview-e2e.ts' ||
      file === 'infrastructure/scripts/local-worker-preview.sh' ||
      file === 'infrastructure/scripts/wsl-worker-preview.sh' ||
      file === 'playwright.worker-preview.config.ts' ||
      file === 'playwright.config.ts' ||
      file === '.github/workflows/ci.yml',
  );
  const fullCore = normalized.some((file) => rootRisk.has(file)) || routerRisk;
  const web = normalized.some(
    (file) => file.startsWith('apps/web/') || file.startsWith('packages/ui/'),
  );
  const db = normalized.some(
    (file) =>
      file.startsWith('supabase/migrations/') ||
      file.startsWith('supabase/tests/') ||
      file.startsWith('supabase/fixtures/') ||
      file.startsWith('packages/db/'),
  );
  const sharedContracts = normalized.some(
    (file) => file.startsWith('packages/contracts/src/') && !file.endsWith('.test.ts'),
  );
  const sharedObservability = normalized.some(
    (file) => file.startsWith('packages/observability/src/') && !file.endsWith('.test.ts'),
  );
  const edge =
    sharedContracts ||
    sharedObservability ||
    normalized.some(
      (file) => file.startsWith('supabase/functions/') || file === 'supabase/config.toml',
    );
  const worker = normalized.some((file) => file.startsWith('apps/windows-worker/'));
  const workerPreview = normalized.some(
    (file) =>
      [
        'apps/web/package.json',
        'apps/web/middleware.ts',
        'apps/web/lib/auth.ts',
        'apps/web/lib/supabase-server.ts',
        'apps/web/app/mfa/page.tsx',
        'apps/web/app/(app)/layout.tsx',
        'apps/web/next.config.ts',
        'apps/web/wrangler.jsonc',
        'apps/web/open-next.config.ts',
        'infrastructure/scripts/run-worker-preview-e2e.ts',
        'infrastructure/scripts/local-worker-preview.sh',
        'infrastructure/scripts/wsl-worker-preview.sh',
        'playwright.worker-preview.config.ts',
      ].includes(file) || file.startsWith('tests/e2e-worker/'),
  );
  const browser =
    (web && !webTestFiles.length) ||
    routerRisk ||
    workerPreview ||
    normalized.some((file) => file.startsWith('tests/e2e/'));
  const security =
    normalized.some(
      (file) =>
        file === 'package.json' ||
        file === 'pnpm-lock.yaml' ||
        /(?:auth|security|credential|rls|permission|secret)/i.test(file),
    ) || workerPreview;
  if (requestedWebTests.length) {
    if (security || fullCore || normalized.some((file) => !file.startsWith('apps/web/')) || !web) {
      throw new Error('Ticket web test selection requires exclusively non-security web changes.');
    }
    const tests = requestedWebTests.map((file) => file.replaceAll('\\', '/'));
    for (const file of tests) {
      if (!/^apps\/web\/(?:[^/.][^/]*\/)*[^/]+\.test\.tsx?$/.test(file) || !existsSync(file)) {
        throw new Error(`Invalid ticket web test file: ${file}`);
      }
    }
    webTestFiles = [...new Set(tests)].sort();
  }
  const packageDirs = new Set<string>();
  // These workspace packages and the Edge import map consume the shared contracts.
  if (sharedContracts) {
    for (const directory of ['ai-runtime', 'manager-core', 'observability', 'test-fixtures']) {
      packageDirs.add(directory);
    }
  }
  for (const file of normalized) {
    const match = file.match(/^packages\/([^/]+)\//);
    if (match?.[1]) packageDirs.add(match[1]);
  }
  const profiles = [
    web && 'frontend',
    db && 'db',
    edge && 'edge',
    worker && 'windows-worker',
    workerPreview && 'worker-preview',
    browser && 'browser',
    security && 'security',
    fullCore && 'full-core',
  ].filter((value): value is string => Boolean(value));
  if (!profiles.length) profiles.push('static');
  return {
    files: normalized,
    unclassifiedFiles,
    webTestFiles,
    profiles,
    packages: [...packageDirs].sort(),
    fullCore,
    browser,
    workerPreview,
    db,
    edge,
    worker,
    security,
  };
}

export function prettierFiles(files: string[]): string[] {
  return files.filter(
    (file) =>
      !file.startsWith('supabase/functions/') &&
      /\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|yml|yaml|css)$/i.test(file),
  );
}

function infrastructureTests(files: string[]): string[] {
  const tests = new Set<string>();
  for (const file of files) {
    if (!file.startsWith('infrastructure/scripts/') || !file.endsWith('.ts')) continue;
    if (file.endsWith('.test.ts')) {
      tests.add(file);
      continue;
    }
    const candidate = file.replace(/\.ts$/, '.test.ts');
    if (existsSync(candidate)) tests.add(candidate);
  }
  return [...tests].sort();
}

function packageName(directory: string): string | null {
  const file = join('packages', directory, 'package.json');
  if (!existsSync(file)) return null;
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { name?: string };
  return parsed.name ?? null;
}

export function webTestArgs(plan: ImpactPlan): string[] {
  return plan.webTestFiles.length
    ? [
        'pnpm',
        '--filter',
        '@ai-operations/web',
        'exec',
        'vitest',
        'run',
        ...plan.webTestFiles.map((file) => file.slice('apps/web/'.length)),
      ]
    : ['pnpm', '--filter', '@ai-operations/web', 'test'];
}

function ensureSupabase(): void {
  try {
    output('corepack', ['pnpm', 'exec', 'supabase', 'status']);
  } catch {
    run('corepack', [
      'pnpm',
      'exec',
      'supabase',
      'start',
      '--exclude',
      'studio,mailpit,logflare,supavisor,vector',
    ]);
  }
}

export function buildCoreChecks(plan: ImpactPlan): CheckTask[] {
  const checks: CheckTask[] = [];
  const add = (name: string, command: string, args: string[], options?: { cwd?: string }) => {
    checks.push({
      name,
      command: [command, ...args].join(' '),
      execute: () => run(command, args, options),
    });
  };

  const formatted = prettierFiles(plan.files);
  if (formatted.length && !plan.fullCore) {
    add('Changed-file formatting', 'corepack', [
      'pnpm',
      'exec',
      'prettier',
      '--check',
      ...formatted,
    ]);
  }
  if (plan.fullCore) {
    add('Workspace formatting', 'corepack', ['pnpm', 'format:check']);
    add('Workspace lint', 'corepack', ['pnpm', '-r', '--if-present', '--no-bail', 'run', 'lint']);
    add('Workspace typecheck', 'corepack', [
      'pnpm',
      '-r',
      '--if-present',
      '--no-bail',
      'run',
      'typecheck',
    ]);
    add('Workspace package tests', 'corepack', [
      'pnpm',
      '-r',
      '--if-present',
      '--no-bail',
      'run',
      'test',
    ]);
    const infraTests = readdirSync('infrastructure/scripts')
      .filter((entry) => entry.endsWith('.test.ts'))
      .map((entry) => join('infrastructure/scripts', entry));
    if (infraTests.length) {
      add('Infrastructure tests', 'corepack', ['pnpm', 'exec', 'tsx', '--test', ...infraTests]);
    }
    add('Web build', 'corepack', ['pnpm', '--filter', '@ai-operations/web', 'build']);
    return checks;
  }
  const infraTests = infrastructureTests(plan.files);
  if (infraTests.length) {
    add('Affected infrastructure tests', 'corepack', [
      'pnpm',
      'exec',
      'tsx',
      '--test',
      ...infraTests,
    ]);
  }
  if (plan.profiles.includes('frontend')) {
    for (const script of ['lint', 'typecheck', 'test', 'build']) {
      const args =
        script === 'test' ? webTestArgs(plan) : ['pnpm', '--filter', '@ai-operations/web', script];
      add(`Web ${script}`, 'corepack', args);
    }
  }
  for (const directory of plan.packages) {
    if (directory === 'ui' && plan.profiles.includes('frontend')) continue;
    const name = packageName(directory);
    if (!name) continue;
    for (const script of ['lint', 'typecheck', 'test']) {
      add(`${name} ${script}`, 'corepack', ['pnpm', '--filter', name, '--if-present', script]);
    }
  }
  if (plan.worker && !process.env.CI) {
    add('Windows worker lint', 'python', ['-m', 'ruff', 'check', 'src', 'tests'], {
      cwd: 'apps/windows-worker',
    });
  }
  return checks;
}

/**
 * Small independent GitHub PR gate. Functional and full-boundary proofs run locally,
 * with hosted acceptance owned by release tickets. This lane deliberately avoids
 * Docker, browser setup, workspace-wide tests and builds.
 */
export function buildPrChecks(plan: ImpactPlan): CheckTask[] {
  const checks: CheckTask[] = [];
  const add = (name: string, command: string, args: string[]) => {
    checks.push({
      name,
      command: [command, ...args].join(' '),
      execute: () => run(command, args),
    });
  };

  const infraTests = infrastructureTests(plan.files);
  if (infraTests.length) {
    add('Affected infrastructure contracts', 'corepack', [
      'pnpm',
      'exec',
      'tsx',
      '--test',
      ...infraTests,
    ]);
  }

  if (plan.edge) {
    add('Edge import graph compatibility', 'corepack', [
      'pnpm',
      'exec',
      'tsx',
      '--test',
      'infrastructure/scripts/edge-function-import-maps.test.ts',
    ]);
  }

  if (plan.db) {
    add('Database schema and role contract checks', 'corepack', [
      'pnpm',
      'exec',
      'tsx',
      '--test',
      'infrastructure/scripts/environment-drift.test.ts',
    ]);
  }

  if (plan.files.some((file) => file.startsWith('packages/contracts/'))) {
    add('Shared contract types', 'corepack', [
      'pnpm',
      '--filter',
      '@ai-operations/contracts',
      'typecheck',
    ]);
  }
  if (plan.packages.includes('contracts') && plan.edge) {
    for (const directory of ['ai-runtime', 'manager-core', 'observability', 'test-fixtures']) {
      const name = packageName(directory);
      if (!name) throw new Error(`Missing shared contract consumer package: ${directory}`);
      add(`${name} contract consumer types`, 'corepack', ['pnpm', '--filter', name, 'typecheck']);
    }
  }

  if (plan.files.some((file) => file.startsWith('packages/db/'))) {
    add('Database client types', 'corepack', [
      'pnpm',
      '--filter',
      '@ai-operations/db',
      'typecheck',
    ]);
  }

  if (
    plan.files.some((file) =>
      ['.github/workflows/deploy-staging.yml', '.github/workflows/deploy-production.yml'].includes(
        file,
      ),
    )
  ) {
    add('Release provenance contract', 'corepack', ['pnpm', 'test:release-gate']);
  }

  if (
    plan.files.some((file) =>
      [
        'docs/testing/platform-live-role-catalog-20261111.json',
        'infrastructure/scripts/platform-role-lookup.mjs',
      ].includes(file),
    )
  ) {
    add('Dated role catalog contract', 'node', [
      '--test',
      'infrastructure/scripts/platform-role-lookup.test.mjs',
    ]);
  }

  return checks;
}

export function edgeTestArgs(files: string[], ci = Boolean(process.env.CI)): string[] {
  const directory = 'supabase/functions/_shared';
  const suites = readdirSync(directory)
    .filter((entry) => entry.endsWith('_test.ts'))
    .map((entry) => directory + '/' + entry);
  // The standalone Health file parser has one direct contract suite and no
  // runtime consumers yet. Require the exact pair; other changes use the sweep.
  const focusedPairs = ['health-ingest-contract', 'health-snapshot-file'].map((name) => ({
    source: `${directory}/${name}.ts`,
    test: `${directory}/${name}_test.ts`,
  }));
  const uniqueFiles = new Set(files);
  const focusedPair =
    !ci && uniqueFiles.size === 2
      ? focusedPairs.find(
          ({ source, test }) =>
            uniqueFiles.has(source) && uniqueFiles.has(test) && suites.includes(test),
        )
      : undefined;
  const focused = !ci && files.length > 0 && files.every((file) => suites.includes(file));
  const tests = focusedPair
    ? [focusedPair.test]
    : focused
      ? new Set(files)
      : [...suites, 'supabase/functions/ai-execute/provider-submission.test.ts'];
  return ['test', '--no-config', '--allow-env=AI_OPS_SITE_MFA_MODE', ...tests];
}

export function sqlTestArgs(files: string[], ci = Boolean(process.env.CI)): string[] | null {
  if (
    ci ||
    !files.length ||
    !files.every((file) => /^supabase\/tests\/[^/]+\.sql$/.test(file) && existsSync(file))
  ) {
    return null;
  }
  return ['pnpm', 'exec', 'supabase', 'test', 'db', '--local', ...[...new Set(files)].sort()];
}

export function workerTestArgs(files: string[]): string[] {
  const prefix = 'apps/windows-worker/';
  const focused =
    files.length > 0 &&
    files.every(
      (file) => /^apps\/windows-worker\/tests\/test_[^/]+\.py$/.test(file) && existsSync(file),
    );
  return [
    '-m',
    'pytest',
    '-p',
    'no:cacheprovider',
    ...(focused ? [...new Set(files)].sort().map((file) => file.slice(prefix.length)) : []),
  ];
}

export function buildBoundaryChecks(plan: ImpactPlan): CheckTask[] {
  const checks: CheckTask[] = [];
  const add = (
    name: string,
    command: string,
    args: string[],
    options?: { cwd?: string; timeout?: number },
    dependencies?: string[],
  ) => {
    checks.push({
      name,
      command: [command, ...args].join(' '),
      dependencies,
      execute: () => run(command, args, options),
    });
  };

  if (plan.db) {
    checks.push({
      name: 'Local Supabase readiness',
      command: 'corepack pnpm exec supabase status (start if needed)',
      execute: ensureSupabase,
    });
    add(
      'Database/backfill tests',
      'corepack',
      sqlTestArgs(plan.files) ?? ['pnpm', 'test:db'],
      undefined,
      ['Local Supabase readiness'],
    );
  }
  if (plan.edge) {
    const indexes = localFunctionDirectories().map((name) =>
      join('supabase/functions', name, 'index.ts'),
    );
    add('Edge formatting', 'deno', ['fmt', '--check', 'supabase/functions']);
    add('Edge lint', 'deno', ['lint', '--rules-exclude=no-import-prefix', 'supabase/functions']);
    add('Edge typecheck', 'deno', [
      'check',
      '--config',
      'supabase/functions/deno.json',
      ...indexes,
    ]);
    add('Edge contract tests', 'deno', edgeTestArgs(plan.files));
  }
  if (plan.worker && !process.env.CI) {
    add('Windows worker tests', 'python', workerTestArgs(plan.files), {
      cwd: 'apps/windows-worker',
    });
  }
  // Browser and Worker preview checks require an attended walkthrough.
  if (plan.security) add('Dependency audit', 'corepack', ['pnpm', 'audit', '--audit-level=high']);
  return checks;
}

export function verificationLane(value: string | undefined): 'all' | 'core' | 'boundary' | 'pr' {
  if (value === undefined) return 'all';
  if (value === 'all' || value === 'core' || value === 'boundary' || value === 'pr') return value;
  throw new Error('Unsupported verification lane. Use all, core, boundary or pr.');
}

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index >= 0) {
    const value = process.argv[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${name}.`);
    return value;
  }
  const inline = process.argv.find((value) => value.startsWith(`${name}=`));
  return inline?.slice(name.length + 1);
}

export function ticketTestFiles(args: string[]): string[] {
  const files: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--test-file') {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error('Missing value for --test-file.');
      files.push(value);
    } else if (arg.startsWith('--test-file=')) {
      const value = arg.slice('--test-file='.length);
      if (!value) throw new Error('Missing value for --test-file.');
      files.push(value);
    }
  }
  return files;
}

export function selectedChecks(
  plan: ImpactPlan,
  lane: 'all' | 'core' | 'boundary' | 'pr',
): CheckTask[] {
  if (plan.unclassifiedFiles.length) {
    throw new Error(
      `Unclassified verification impact. Investigate routing for: ${plan.unclassifiedFiles.join(', ')}`,
    );
  }
  if (!plan.files.length) return [];
  return [
    ...(lane === 'all' || lane === 'core' ? buildCoreChecks(plan) : []),
    ...(lane === 'pr' ? buildPrChecks(plan) : []),
    ...(lane === 'all' || lane === 'boundary' ? buildBoundaryChecks(plan) : []),
  ];
}

export function explainChecks(plan: ImpactPlan, checks: CheckTask[]) {
  return checks.map(({ name, command, dependencies }) => {
    let reason: string;
    let matches: (file: string) => boolean;
    if (
      plan.fullCore &&
      (name.startsWith('Workspace') || name === 'Web build' || name === 'Infrastructure tests')
    ) {
      reason = 'Central configuration or verification routing selects broad core checks.';
      matches = (file) =>
        !file.includes('/') ||
        file.startsWith('.github/workflows/') ||
        file === 'infrastructure/scripts/verify-changed.ts' ||
        file.includes('run-e2e') ||
        file.includes('worker-preview') ||
        file.includes('worker_preview') ||
        file.endsWith('playwright.config.ts');
    } else if (name === 'Release provenance contract') {
      reason = 'Deployment workflow changes select release provenance checks.';
      matches = (file) => file.startsWith('.github/workflows/deploy-');
    } else if (name === 'Dated role catalog contract') {
      reason = 'Role catalog changes select the dated role contract.';
      matches = (file) =>
        file.includes('platform-role-lookup') || file.includes('platform-live-role-catalog');
    } else if (name === 'OpenNext Worker MFA E2E') {
      reason = 'Authentication or Worker preview files select the Worker boundary proof.';
      matches = (file) =>
        plan.workerPreview &&
        (file.startsWith('apps/web/') ||
          file.startsWith('tests/e2e-worker/') ||
          file.includes('worker-preview') ||
          file.includes('worker_preview'));
    } else if (
      name.startsWith('Web ') ||
      name === 'Local Chromium E2E' ||
      name === 'Chromium browser setup'
    ) {
      reason = 'Frontend changes select web checks or the browser boundary.';
      matches = (file) =>
        file.startsWith('apps/web/') ||
        file.startsWith('packages/ui/') ||
        file.startsWith('tests/e2e/');
    } else if (
      name.includes('Database') ||
      name.includes('Supabase') ||
      name.includes('database')
    ) {
      reason = 'Database, migration or shared database changes select database proof.';
      matches = (file) =>
        file.startsWith('supabase/migrations/') ||
        file.startsWith('supabase/tests/') ||
        file.startsWith('packages/db/');
    } else if (name.startsWith('Edge ')) {
      reason = 'Edge function or configuration changes select Edge checks.';
      matches = (file) => file.startsWith('supabase/functions/') || file === 'supabase/config.toml';
    } else if (name.startsWith('Windows worker')) {
      reason = 'Windows worker changes select worker checks.';
      matches = (file) => file.startsWith('apps/windows-worker/');
    } else if (name.includes('audit') || name.includes('security') || name.includes('Security')) {
      reason = 'Security-sensitive changes select security checks.';
      matches = (file) =>
        /auth|security|credential|rls|permission|secret|package\.json|pnpm-lock/i.test(file);
    } else if (name.includes('formatting') || name.includes('Formatting')) {
      reason = 'Changed files select formatting checks.';
      matches = (file) => prettierFiles([file]).length > 0;
    } else if (name.includes('Workspace') || plan.fullCore) {
      reason = 'Central configuration or verification routing selects broad core checks.';
      matches = (file) =>
        plan.fullCore &&
        (!file.includes('/') ||
          file.startsWith('.github/workflows/') ||
          file.startsWith('infrastructure/scripts/'));
    } else if (name.includes('infrastructure') || name.includes('Infrastructure')) {
      reason = 'Changed infrastructure scripts select their matching contract tests.';
      matches = (file) => file.startsWith('infrastructure/scripts/');
    } else {
      reason = 'Changed package or explicit contract boundary selects this check.';
      const packageDirectory = plan.packages.find((directory) => {
        const packageLabel = name.split(' ')[0];
        return packageName(directory) === packageLabel;
      });
      matches = (file) =>
        packageDirectory
          ? file.startsWith(`packages/${packageDirectory}/`)
          : file.startsWith('packages/') &&
            plan.packages.some((directory) => file.startsWith(`packages/${directory}/`));
    }
    return {
      name,
      command,
      reason,
      changedFiles: plan.files.filter(matches),
      ...(dependencies?.length ? { dependencies } : {}),
    };
  });
}

function main(): void {
  const base =
    argValue('--base') ??
    (process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : 'origin/main');
  const lane = verificationLane(argValue('--lane'));
  const plan = buildImpactPlan(changedFiles(base), ticketTestFiles(process.argv.slice(2)));
  process.stdout.write(
    `Impact plan: ${plan.profiles.join(', ')}\nChanged files: ${plan.files.length}\n`,
  );
  if (process.argv.includes('--plan')) {
    process.stdout.write(
      `${JSON.stringify({ ...plan, lane, blocked: plan.unclassifiedFiles.length > 0, checks: plan.unclassifiedFiles.length ? [] : explainChecks(plan, selectedChecks(plan, lane)) }, null, 2)}\n`,
    );
    return;
  }
  if (!plan.files.length) {
    process.stdout.write('No changed files; nothing to verify.\n');
    return;
  }
  if (plan.unclassifiedFiles.length) {
    process.stderr.write(
      `Verification blocked. Investigate routing for: ${plan.unclassifiedFiles.join(', ')}\n`,
    );
    process.exitCode = 1;
    return;
  }
  const results = runChecks(selectedChecks(plan, lane));
  const failures = results.filter((result) => result.status === 'failed');
  if (failures.length) {
    process.stderr.write(
      `Changed-surface verification failed: ${failures.length} required check(s) failed.\n`,
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`Changed-surface verification passed (${lane}).\n`);
}

if (process.argv[1]?.replaceAll('\\', '/').endsWith('/verify-changed.ts')) main();

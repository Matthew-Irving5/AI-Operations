import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localFunctionDirectories } from './edge-function-inventory.js';
import {
  compareInventory,
  compareWorkerToExpected,
  compareMigrations,
  missingAppliedMigrationVersions,
  compareSourceAttestations,
  compareSourceDigests,
  migrationInventoryFromFilenames,
  migrationVersionFromFilename,
  parseAuthManifest,
  parseFunctionAuth,
  validateAuthManifest,
  sourceFileDigests,
  validateConfig,
  missingGitHubEnvironmentNames,
  validateStagingSnapshot,
  inventoryFromWrangler,
  generatedTypesMatch,
  parseColumnTypeMetadata,
  parseLocalColumnMetadataOutput,
  localMetadataQueryArguments,
  safeLocalMetadataCommandFailure,
  type FunctionInventory,
  type WorkerInventory,
} from './environment-drift.js';

function hashValue(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

test('generated database types normalize only catalog-proven generator differences', () => {
  const generated = `export type Database = {
    __InternalSupabase: { PostgrestVersion: '14.5' };
    public: {
      Tables: {
        records: {
          Row: { required_json: Json; optional_json: Json | null; amount: number | null };
          Insert: { required_json?: Json; optional_json?: Json | null; amount?: number | null };
          Update: { required_json?: Json; optional_json?: Json | null; amount?: number | null };
        };
      };
      Views: {};
      Functions: {
        is_allowed_aal2: { Args: never; Returns: boolean };
        list_records: {
          Args: Record<PropertyKey, never>;
          Returns: { required_json: Json }[];
          SetofOptions: { to: 'records' };
        };
      };
      Enums: { state: 'ready' | 'done' };
      CompositeTypes: {};
    };
  };
`;
  const checkedIn = `export type Database = {
    public: {
      Tables: {
        records: {
          Row: { required_json: NonNullable<Json>; optional_json: Json | null; amount: number | null };
          Insert: { required_json?: NonNullable<Json>; optional_json?: Json | null; amount?: never };
          Update: { required_json?: NonNullable<Json>; optional_json?: Json | null; amount?: never };
        };
      };
      Views: {};
      Functions: {
        is_allowed_aal2: { Args: Record<PropertyKey, never>; Returns: boolean };
        list_records: {
          Args: Record<PropertyKey, never>;
          Returns: { required_json: NonNullable<Json> }[];
          SetofOptions: { to: 'records' };
        };
      };
      Enums: { state: 'ready' | 'done' };
      CompositeTypes: {};
    };
  };
`.replaceAll('\n', '\r\n');
  const metadata = [
    {
      table_name: 'records',
      column_name: 'required_json',
      data_type: 'jsonb',
      is_nullable: 'NO',
      is_generated: 'NEVER',
    },
    {
      table_name: 'records',
      column_name: 'optional_json',
      data_type: 'jsonb',
      is_nullable: 'YES',
      is_generated: 'NEVER',
    },
    {
      table_name: 'records',
      column_name: 'amount',
      data_type: 'numeric',
      is_nullable: 'YES',
      is_generated: 'ALWAYS',
    },
  ];

  assert.equal(generatedTypesMatch(generated, checkedIn, metadata), true);
  assert.equal(generatedTypesMatch(generated, checkedIn, []), false);
  const marker = 'ComputedFields: never;';
  const next = generated.replace('records: {', `records: { ${marker}`);
  assert.equal(generatedTypesMatch(next, checkedIn, metadata), true);
  assert.equal(generatedTypesMatch(checkedIn, next, metadata), true);
  const view = (field: string) =>
    generated.replace('Views: {};', `Views: { summary: { Row: {}; ${field} } };`);
  assert.equal(generatedTypesMatch(view(marker), view(''), metadata), true);
  for (const actual of [
    'ComputedFields: { total: number };',
    'ComputedFields?: never;',
    'Other: never;',
  ]) {
    assert.equal(generatedTypesMatch(next.replace(marker, actual), checkedIn, metadata), false);
    assert.equal(generatedTypesMatch(view(actual), view(''), metadata), false);
  }
  const column = generated.replace('Row: {', `Row: { ${marker}`);
  assert.equal(
    generatedTypesMatch(column, checkedIn, [
      ...metadata,
      { ...metadata[0]!, column_name: 'ComputedFields' },
    ]),
    false,
  );
});

test('generated database type parity canonicalizes equivalent table-returning RPC shapes', () => {
  const generated = `export type Database = { public: {
    Tables: { handoffs: { Row: { id: string; status: string }; Insert: { id: string; status: string }; Update: { id?: string; status?: string } } };
    Views: {};
    Functions: { transition_handoff: {
      Args: { p_handoff_id: string };
      Returns: { id: string; status: string }[];
      SetofOptions: { from: '*'; isOneToOne: false; isSetofReturn: true; to: 'handoffs' };
    } };
    Enums: {};
    CompositeTypes: {};
  } };`;
  const checkedIn = `export type Database = { public: {
    Tables: { handoffs: { Row: { id: string; status: string }; Insert: { id: string; status: string }; Update: { id?: string; status?: string } } };
    Views: {};
    Functions: { transition_handoff: {
      Args: { p_handoff_id: string };
      Returns: Database['public']['Tables']['handoffs']['Row'][];
    } };
    Enums: {};
    CompositeTypes: {};
  } };`;
  const metadata = [
    {
      table_name: 'handoffs',
      column_name: 'id',
      data_type: 'uuid',
      is_nullable: 'NO',
      is_generated: 'NEVER',
    },
    {
      table_name: 'handoffs',
      column_name: 'status',
      data_type: 'text',
      is_nullable: 'NO',
      is_generated: 'NEVER',
    },
  ];

  assert.equal(generatedTypesMatch(generated, checkedIn, metadata), true);
  assert.equal(
    generatedTypesMatch(
      generated.replace(
        'Returns: { id: string; status: string }[]',
        'Returns: { id: string; status: number }[]',
      ),
      checkedIn,
      metadata,
    ),
    false,
  );
});

test('generated database type parity retains real nullable-column, enum, and RPC drift', () => {
  const generated = `export type Database = { public: {
    Tables: { records: { Row: { optional_json: Json | null; amount: number | null }; Insert: { optional_json?: Json | null; amount?: number | null }; Update: { optional_json?: Json | null; amount?: number | null } } };
    Views: {};
    Functions: { run_record: { Args: { id: string }; Returns: boolean }; is_allowed_aal2: { Args: never; Returns: boolean } };
    Enums: { state: 'ready' | 'done' };
    CompositeTypes: {};
  } };`;
  const metadata = [
    {
      table_name: 'records',
      column_name: 'optional_json',
      data_type: 'jsonb',
      is_nullable: 'YES',
      is_generated: 'NEVER',
    },
    {
      table_name: 'records',
      column_name: 'amount',
      data_type: 'numeric',
      is_nullable: 'YES',
      is_generated: 'NEVER',
    },
  ];
  const base = (columnType: string, enumValues: string, returnType: string) =>
    `export type Database = { public: {
      Tables: { records: { Row: { optional_json: Json | null; amount: ${columnType} }; Insert: { optional_json?: Json | null; amount?: ${columnType} }; Update: { optional_json?: Json | null; amount?: ${columnType} } } };
      Views: {};
      Functions: { run_record: { Args: { id: string }; Returns: ${returnType} }; is_allowed_aal2: { Args: Record<PropertyKey, never>; Returns: boolean } };
      Enums: { state: ${enumValues} };
      CompositeTypes: {};
    } };`;

  assert.equal(
    generatedTypesMatch(generated, base('number | null', "'ready' | 'done'", 'boolean'), metadata),
    true,
  );
  assert.equal(
    generatedTypesMatch(
      generated,
      base('number | null', "'ready' | 'done'", 'boolean')
        .replaceAll('optional_json: Json | null', 'optional_json: Json')
        .replaceAll('optional_json?: Json | null', 'optional_json?: Json'),
      metadata,
    ),
    false,
  );
  assert.equal(
    generatedTypesMatch(generated, base('string | null', "'ready' | 'done'", 'boolean'), metadata),
    false,
  );
  assert.equal(
    generatedTypesMatch(
      generated,
      base('number | null', "'ready' | 'done' | 'failed'", 'boolean'),
      metadata,
    ),
    false,
  );
  assert.equal(
    generatedTypesMatch(generated, base('number | null', "'ready' | 'done'", 'string'), metadata),
    false,
  );
  assert.equal(
    generatedTypesMatch(
      generated,
      base('number | null', "'ready' | 'done'", 'boolean').replace('id: string', 'id: number'),
      metadata,
    ),
    false,
  );
});

test('generated type parity ignores object property order but preserves enum order', () => {
  const generated = `export type Database = { public: {
    Tables: { records: { Row: { id: string; payload: Json | null }; Insert: { id: string; payload?: Json | null }; Update: { id?: string; payload?: Json | null } } };
    Views: {};
    Functions: { is_allowed_aal2: { Args: never; Returns: boolean } };
    Enums: { state: 'ready' | 'done' };
    CompositeTypes: {};
  } };`;
  const reordered = `export type Database = { public: {
    Tables: { records: { Row: { payload: Json | null; id: string }; Insert: { payload?: Json | null; id: string }; Update: { payload?: Json | null; id?: string } } };
    Views: {};
    Functions: { is_allowed_aal2: { Returns: boolean; Args: Record<PropertyKey, never> } };
    Enums: { state: 'ready' | 'done' };
    CompositeTypes: {};
  } };`;
  const metadata = [
    {
      table_name: 'records',
      column_name: 'id',
      data_type: 'text',
      is_nullable: 'NO',
      is_generated: 'NEVER',
    },
    {
      table_name: 'records',
      column_name: 'payload',
      data_type: 'jsonb',
      is_nullable: 'YES',
      is_generated: 'NEVER',
    },
  ];

  assert.equal(generatedTypesMatch(generated, reordered, metadata), true);
  assert.equal(
    generatedTypesMatch(
      generated,
      reordered.replace("'ready' | 'done'", "'done' | 'ready'"),
      metadata,
    ),
    false,
  );
});

test('generated type parity compares overloaded RPC argument and return signatures', () => {
  const generated = `export type Database = { public: {
    Tables: { records: { Row: { id: string }; Insert: { id: string }; Update: { id?: string } } };
    Views: {};
    Functions: { run_record:
      | { Args: { id: string }; Returns: boolean }
      | { Args: { id: number }; Returns: boolean };
      is_allowed_aal2: { Args: never; Returns: boolean } };
    Enums: {};
    CompositeTypes: {};
  } };`;
  const combined = `export type Database = { public: {
    Tables: { records: { Row: { id: string }; Insert: { id: string }; Update: { id?: string } } };
    Views: {};
    Functions: { run_record: { Args: { id: number } | { id: string }; Returns: boolean };
      is_allowed_aal2: { Args: Record<PropertyKey, never>; Returns: boolean } };
    Enums: {};
    CompositeTypes: {};
  } };`;
  const metadata = [
    {
      table_name: 'records',
      column_name: 'id',
      data_type: 'text',
      is_nullable: 'NO',
      is_generated: 'NEVER',
    },
  ];

  assert.equal(generatedTypesMatch(generated, combined, metadata), true);
  assert.equal(
    generatedTypesMatch(
      generated,
      combined.replace('{ id: number } | { id: string }', '{ id: string }'),
      metadata,
    ),
    false,
  );
  assert.equal(
    generatedTypesMatch(
      generated,
      combined.replace('Returns: boolean', 'Returns: string'),
      metadata,
    ),
    false,
  );
});

test('column metadata contract rejects incomplete catalog responses without echoing values', () => {
  assert.deepEqual(
    parseColumnTypeMetadata([
      {
        table_name: 'records',
        column_name: 'payload',
        data_type: 'jsonb',
        is_nullable: 'NO',
        is_generated: 'NEVER',
      },
    ]),
    [
      {
        table_name: 'records',
        column_name: 'payload',
        data_type: 'jsonb',
        is_nullable: 'NO',
        is_generated: 'NEVER',
      },
    ],
  );
  assert.throws(() => parseColumnTypeMetadata([{ table_name: 'records', column_name: 'payload' }]));
});

test('local metadata command diagnostics keep useful failures and redact connection secrets', () => {
  const diagnostic = safeLocalMetadataCommandFailure({
    status: 1,
    stderr: Buffer.from(
      'connection failed at postgresql://postgres:local-password@127.0.0.1/db Bearer eyJheader.payload.signature',
    ),
  });

  assert.match(diagnostic, /exit status 1/);
  assert.match(diagnostic, /connection failed/);
  assert.match(diagnostic, /\[REDACTED_DATABASE_URL\]/);
  assert.match(diagnostic, /Bearer \[REDACTED\]/);
  assert.doesNotMatch(diagnostic, /local-password|eyJheader/);
});

test('local metadata query forces the same structured CLI response in CI and agent shells', () => {
  assert.deepEqual(localMetadataQueryArguments('columns.sql'), [
    'db',
    'query',
    '--local',
    '--output-format',
    'json',
    '--agent',
    'yes',
    '--file',
    'columns.sql',
  ]);
});

test('local database metadata parser selects the complete query object around CLI output', () => {
  const output = [
    'Connecting to local database...',
    JSON.stringify({
      boundary: 'fixture',
      rows: [
        {
          table_name: 'handoffs',
          column_name: 'id',
          data_type: 'uuid',
          is_nullable: 'NO',
          is_generated: 'NEVER',
        },
      ],
      warning: 'untrusted result text containing } and { characters',
    }),
    'Supabase CLI status: {this is trailing non-JSON output}',
  ].join('\n');

  assert.deepEqual(parseLocalColumnMetadataOutput(output), [
    {
      table_name: 'handoffs',
      column_name: 'id',
      data_type: 'uuid',
      is_nullable: 'NO',
      is_generated: 'NEVER',
    },
  ]);
  assert.throws(() =>
    parseLocalColumnMetadataOutput('query returned no metadata object {still not JSON}'),
  );
  assert.throws(
    () => parseLocalColumnMetadataOutput('{"rows":{"items":[]}}'),
    /received object keys=items/,
  );
});

const functions: FunctionInventory = [
  { slug: 'manager-list', verify_jwt: true, version: 10, ezbr_sha256: 'sha-a' },
  { slug: 'job-worker', verify_jwt: false, version: 11, ezbr_sha256: 'sha-b' },
];
const worker: WorkerInventory = {
  vars: {
    APP_ENV: 'staging',
    PUBLIC_APP_ORIGIN: 'https://ai-operations-staging.ai-operations.workers.dev',
  },
  bindings: [
    'assets:ASSETS',
    'r2:ARCHIVE_BUCKET:ai-operations-staging',
    'secret:FINANCE_ARCHIVE_GATEWAY_SECRET',
  ],
};
const inventory = {
  migrations: ['20260101000000_initial', '20260102000000_policy'],
  schemaDigest: 'schema-a',
  functions,
  sourceDigest: 'a'.repeat(64),
  secrets: ['FINANCE_ARCHIVE_GATEWAY_SECRET', 'PUBLIC_APP_ORIGIN'],
  worker,
};

test('names only changed provider bundles when source digests are stable', () => {
  const staging = {
    ...inventory,
    functions: [
      { slug: 'unchanged', verify_jwt: true, version: 1, ezbr_sha256: 'a'.repeat(64) },
      { slug: 'changed-b', verify_jwt: false, version: 1, ezbr_sha256: 'b'.repeat(64) },
      { slug: 'changed-a', verify_jwt: true, version: 1, ezbr_sha256: 'c'.repeat(64) },
    ],
  };
  const production = {
    ...staging,
    functions: staging.functions.map((entry) => ({
      ...entry,
      ezbr_sha256: entry.slug === 'unchanged' ? entry.ezbr_sha256 : 'd'.repeat(64),
    })),
  };
  const mismatches = compareInventory(staging, production, ['staging', 'production']);
  assert.deepEqual(mismatches, [
    'staging ↔ production: Edge Function changed-a deployed bundle attestation differs',
    'staging ↔ production: Edge Function changed-b deployed bundle attestation differs',
  ]);
  for (const hash of [
    'a'.repeat(64),
    'b'.repeat(64),
    'c'.repeat(64),
    'd'.repeat(64),
    staging.sourceDigest,
  ]) {
    assert.ok(!JSON.stringify(mismatches).includes(hash));
  }
});

test('accepts same release bundle attestations while ignoring deployment versions', () => {
  const production = {
    ...inventory,
    functions: functions.map((entry) => ({
      ...entry,
      version: entry.version + 20,
    })),
    worker: {
      ...worker,
      vars: { APP_ENV: 'prod-hash', PUBLIC_APP_ORIGIN: 'production-origin-hash' },
      bindings: [
        'assets:ASSETS',
        'r2:ARCHIVE_BUCKET:production-bucket',
        'secret:FINANCE_ARCHIVE_GATEWAY_SECRET',
      ],
    },
  };
  assert.deepEqual(compareInventory(inventory, production, ['staging', 'production']), []);
});

test('permits only the documented staging-only secret exceptions', () => {
  const withoutWorkerSecret = {
    ...inventory,
    secrets: inventory.secrets.filter(
      (name) =>
        !['WORKER_SECRET', 'GOOGLE_CLOUD_PROJECT_NUMBER', 'GOOGLE_PICKER_API_KEY'].includes(name),
    ),
  };
  const approved = {
    stagingOnly: ['GOOGLE_CLOUD_PROJECT_NUMBER', 'GOOGLE_PICKER_API_KEY', 'WORKER_SECRET'],
    productionOnly: [],
  };
  assert.deepEqual(
    compareInventory(
      {
        ...inventory,
        secrets: [
          ...inventory.secrets,
          'GOOGLE_CLOUD_PROJECT_NUMBER',
          'GOOGLE_PICKER_API_KEY',
          'WORKER_SECRET',
        ],
      },
      withoutWorkerSecret,
      ['staging', 'production'],
      approved,
    ),
    [],
  );
  assert.ok(
    compareInventory(
      { ...inventory, secrets: [...inventory.secrets, 'UNEXPECTED_SECRET'] },
      withoutWorkerSecret,
      ['staging', 'production'],
      approved,
    ).some((mismatch) => mismatch.includes('outside the approved environment-specific exception')),
  );
  assert.ok(
    compareInventory(
      inventory,
      { ...withoutWorkerSecret, secrets: [...withoutWorkerSecret.secrets, 'WORKER_SECRET'] },
      ['staging', 'production'],
      approved,
    ).some((mismatch) => mismatch.includes('outside the approved environment-specific exception')),
  );
});

test('detects migration expectation drift before deployment', () => {
  assert.deepEqual(
    compareMigrations(
      ['20260101000000_initial', '20260102000000_policy', '20260103000000_new'],
      ['20260101000000_initial', '20260102000000_policy'],
      'repo ↔ staging',
    ),
    ['repo ↔ staging: applied migration versions differ'],
  );
});

test('staging migration preflight requires every applied version in the candidate checkout', () => {
  assert.deepEqual(
    missingAppliedMigrationVersions(
      ['20261022180901', '20261021155524', '20261021155521'],
      ['20261021155521', '20261021155524', '20261022180901', '20261023120000'],
    ),
    [],
  );
  assert.deepEqual(
    missingAppliedMigrationVersions(
      ['20261022180901', '20261021155524', '20261021155521'],
      ['20261021155521'],
    ),
    ['20261021155524', '20261022180901'],
  );
});

test('normalizes repository migration filenames to provider version identifiers', () => {
  assert.equal(migrationVersionFromFilename('202608020001_foundation.sql'), '202608020001');
  assert.equal(
    migrationVersionFromFilename('20260927160301_allow_locked_owner_for_gmail_test.sql'),
    '20260927160301',
  );
  assert.throws(() => migrationVersionFromFilename('foundation.sql'));
});

test('rejects duplicate migration versions before local database reset', () => {
  assert.throws(
    () =>
      migrationInventoryFromFilenames([
        '20261015210000_ai15_allow_empty_report_sections.sql',
        '20261015210000_ai19_observability.sql',
      ]),
    /Duplicate Supabase migration versions exist in the repository\./,
  );
});

test('maps every local Edge Function to configured or default JWT verification', () => {
  const directories = localFunctionDirectories();
  assert.ok(!directories.includes('node_modules'));
  const auth = parseFunctionAuth(readFileSync('supabase/config.toml', 'utf8'), directories);
  assert.equal(auth.size, directories.length);
  assert.deepEqual([...auth.keys()].sort(), directories);
  assert.equal(auth.get('notification-test'), true);
  assert.equal(auth.get('onboarding-update'), true);
  assert.equal(auth.get('personal-profile'), false);
});

test('auth manifest covers every function and matches explicit platform JWT settings', () => {
  const directories = localFunctionDirectories();
  const config = readFileSync('supabase/config.toml', 'utf8');
  const configuredAuth = parseFunctionAuth(config, directories);
  const contracts = parseAuthManifest(
    readFileSync('supabase/functions/_shared/auth-manifest.json', 'utf8'),
  );
  assert.equal(contracts.length, directories.length);
  assert.deepEqual(validateAuthManifest(contracts, directories, configuredAuth, config), []);
  assert.ok(contracts.every((contract) => contract.principal && contract.identitySource));
  assert.ok(
    contracts
      .filter((contract) => !contract.verifyJwt)
      .every((contract) => contract.rationale.length > 20),
  );
});

test('auth manifest rejects missing, unlisted, and changed auth contracts', () => {
  const contracts = parseAuthManifest(
    readFileSync('supabase/functions/_shared/auth-manifest.json', 'utf8'),
  );
  const directories = localFunctionDirectories();
  const config = readFileSync('supabase/config.toml', 'utf8');
  const configuredAuth = parseFunctionAuth(config, directories);
  const missing = contracts.filter((contract) => contract.slug !== 'manager-list');
  assert.ok(
    validateAuthManifest(missing, directories, configuredAuth, config).some((value) =>
      value.includes('manager-list is missing from the auth manifest'),
    ),
  );
  assert.throws(() =>
    parseAuthManifest(
      JSON.stringify({
        version: 1,
        functions: [contracts[0], contracts[0]],
      }),
    ),
  );
  assert.ok(
    validateAuthManifest(
      contracts.map((contract) =>
        contract.slug === 'manager-list' ? { ...contract, verifyJwt: false } : contract,
      ),
      directories,
      configuredAuth,
      config,
    ).some((value) => value.includes('manager-list auth manifest verifyJwt differs')),
  );
  assert.ok(
    validateAuthManifest(
      contracts,
      directories,
      configuredAuth,
      config.replace(
        /\[functions\.manager-list\]\r?\nverify_jwt = true/,
        '[functions.manager-list]',
      ),
    ).some((value) => value.includes('manager-list must declare verify_jwt explicitly')),
  );
});

test('Edge Functions use the locked Supabase SDK npm graph instead of esm.sh', () => {
  const sourceFiles: string[] = [];
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && /\.(?:ts|tsx|js|jsx)$/.test(entry.name)) {
        sourceFiles.push(path);
      }
    }
  };
  visit('supabase/functions');
  const esmMirrorImports = sourceFiles.filter((path) =>
    readFileSync(path, 'utf8').includes('https://esm.sh/@supabase/supabase-js@2.57.0'),
  );
  assert.deepEqual(esmMirrorImports, []);

  const lock = JSON.parse(readFileSync('supabase/functions/deno.lock', 'utf8')) as {
    specifiers: Record<string, string>;
    npm: Record<string, unknown>;
  };
  assert.equal(lock.specifiers['npm:@supabase/supabase-js@2.57.0'], '2.57.0');
  assert.ok(lock.npm['@supabase/storage-js@2.117.2']);
});

test('fails closed on malformed and duplicate function auth configuration', () => {
  assert.throws(() => parseFunctionAuth('[functions.bad]\nverify_jwt = perhaps\n', ['bad']));
  assert.throws(() =>
    parseFunctionAuth(
      '[functions.duplicate]\nverify_jwt = true\n[functions.duplicate]\nverify_jwt = false\n',
      [],
    ),
  );
});

test('fingerprints runtime TypeScript while excluding test-only source files', () => {
  const root = mkdtempSync(join(tmpdir(), 'ai-ops-drift-test-'));
  try {
    mkdirSync(join(root, '_shared'), { recursive: true });
    writeFileSync(
      join(root, 'index.ts'),
      'import { contract } from "./_shared/contract.ts";\nexport const value = contract;\n',
    );
    writeFileSync(join(root, '_shared', 'contract.ts'), 'export const contract = true;\n');
    writeFileSync(join(root, '_shared', 'auth-manifest.json'), '{"version":1}\n');
    writeFileSync(join(root, '_shared', 'contract_test.ts'), 'test-only fixture');
    writeFileSync(join(root, '_shared', 'unused.ts'), 'not included by any runtime import');
    const expected = sourceFileDigests(root);
    const deployed = { ...expected, '_shared/contract.ts': 'different-digest' };
    assert.deepEqual(compareSourceDigests(expected, deployed), ['_shared/contract.ts']);
    assert.equal(Object.hasOwn(expected, '_shared/contract_test.ts'), false);
    assert.equal(Object.hasOwn(expected, '_shared/auth-manifest.json'), true);
    assert.equal(Object.hasOwn(expected, '_shared/unused.ts'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('detects schema, function inventory, auth, release attestation, and worker drift', () => {
  const drifted = {
    migrations: ['20260101000000_initial'],
    schemaDigest: 'schema-b',
    functions: [
      { ...functions[0]!, verify_jwt: false, ezbr_sha256: 'sha-changed' },
      { slug: 'new-function', verify_jwt: false, version: 1, ezbr_sha256: 'sha-new' },
    ],
    sourceDigest: 'b'.repeat(64),
    worker: {
      ...worker,
      vars: { ...worker.vars, APP_ENV: 'production', FUTURE_FEATURE_FLAG: 'hashed-config-value' },
    },
    secrets: ['FINANCE_ARCHIVE_GATEWAY_SECRET'],
  };
  const mismatches = compareInventory(inventory, drifted, ['staging', 'production']);
  assert.ok(mismatches.some((mismatch) => mismatch.includes('migration versions differ')));
  assert.ok(mismatches.some((mismatch) => mismatch.includes('schema objects differ')));
  assert.ok(
    mismatches.some((mismatch) => mismatch.includes('new-function exists in only one environment')),
  );
  assert.ok(mismatches.some((mismatch) => mismatch.includes('manager-list verify_jwt differs')));
  assert.ok(
    mismatches.some((mismatch) =>
      mismatch.includes('manager-list deployed bundle attestation differs'),
    ),
  );
  assert.ok(mismatches.some((mismatch) => mismatch.includes('release source attestations differ')));
  assert.ok(
    mismatches.some((mismatch) => mismatch.includes('Worker runtime configuration differs')),
  );
});

test('validates the deployed RELEASE_SHA by hash while preserving strict Worker drift checks', () => {
  const releaseSha = 'a'.repeat(40);
  const configured = inventoryFromWrangler('staging');
  const live: WorkerInventory = {
    ...configured,
    vars: { ...configured.vars, RELEASE_SHA: hashValue(releaseSha) },
  };

  assert.deepEqual(compareWorkerToExpected('staging', live, releaseSha), []);
  assert.deepEqual(compareWorkerToExpected('staging', configured, releaseSha), [
    'staging: Cloudflare runtime configuration differs from apps/web/wrangler.jsonc',
  ]);
  assert.deepEqual(
    compareWorkerToExpected(
      'staging',
      { ...live, vars: { ...live.vars, RELEASE_SHA: hashValue('b'.repeat(40)) } },
      releaseSha,
    ),
    ['staging: Cloudflare runtime configuration differs from apps/web/wrangler.jsonc'],
  );
  assert.deepEqual(
    compareWorkerToExpected(
      'staging',
      { ...live, vars: { ...live.vars, UNEXPECTED: hashValue('unexpected') } },
      releaseSha,
    ),
    ['staging: Cloudflare runtime configuration differs from apps/web/wrangler.jsonc'],
  );
  assert.deepEqual(compareWorkerToExpected('staging', live, 'not-a-release-sha'), [
    'staging: release SHA is invalid',
  ]);
  assert.equal(
    JSON.stringify(compareWorkerToExpected('staging', live, releaseSha)).includes(releaseSha),
    false,
  );
});

test('rejects swapped environment project, callback origin, and Worker identity', () => {
  const result = validateConfig('staging', {
    projectRef: 'epmgvknrydadzitzupzx',
    supabaseUrl: 'https://epmgvknrydadzitzupzx.supabase.co',
    origin: 'https://ai-operations-production.ai-operations.workers.dev',
    appEnv: 'production',
    workerName: 'ai-operations-production',
    archiveBucket: 'ai-operations-production',
  });
  assert.equal(result.ok, false);
  assert.equal(result.mismatches.length, 6);
  assert.ok(result.mismatches.every((mismatch) => !/https?:\/\//.test(mismatch)));
});

test('keeps secret values out of parity diagnostics', () => {
  const sentinel = 'never-print-this-secret-value';
  const result = validateConfig('production', {
    projectRef: 'wrong',
    supabaseUrl: 'https://wrong.supabase.co',
    origin: 'https://wrong.example.com',
    appEnv: sentinel,
    workerName: 'wrong',
    archiveBucket: 'wrong',
  });
  assert.equal(JSON.stringify(result).includes(sentinel), false);
});

test('checks required GitHub Actions secret and variable names without values', () => {
  const missing = missingGitHubEnvironmentNames('staging', {
    secrets: ['STAGING_SUPABASE_ACCESS_TOKEN'],
    variables: [],
  });
  assert.ok(
    missing.includes(
      'staging: required GitHub environment secret name missing: CLOUDFLARE_API_TOKEN',
    ),
  );
  assert.ok(
    missing.includes(
      'staging: required GitHub environment variable name missing: FINANCE_ARCHIVE_GATEWAY_URL',
    ),
  );
  const complete = missingGitHubEnvironmentNames('staging', {
    secrets: [
      'CLOUDFLARE_ACCOUNT_ID',
      'CLOUDFLARE_API_TOKEN',
      'FINANCE_ARCHIVE_GATEWAY_SECRET',
      'STAGING_SUPABASE_ACCESS_TOKEN',
      'STAGING_SUPABASE_ANON_KEY',
      'STAGING_SUPABASE_DB_PASSWORD',
      'STAGING_SUPABASE_PROJECT_REF',
      'STAGING_SUPABASE_URL',
    ],
    variables: ['FINANCE_ARCHIVE_GATEWAY_URL'],
  });
  assert.deepEqual(complete, []);
});

test('requires a passing staging inventory from the exact production release commit', () => {
  const report = {
    ok: true,
    mismatches: [],
    evidence: {
      mode: 'repo-staging',
      environment: 'staging',
      sourceCommit: 'a'.repeat(40),
      sourceAttestation: {
        commit: 'a'.repeat(40),
        sourceDigest: 'c'.repeat(64),
        supabaseCliVersion: '2.111.0',
      },
      githubEnvironment: { secrets: [], variables: [] },
      inventorySnapshot: {
        migrations: [],
        schemaDigest: 'schema-hash',
        functions: [],
        sourceDigest: 'c'.repeat(64),
        secrets: [],
        worker: { vars: {}, bindings: [] },
      },
    },
  };
  assert.deepEqual(validateStagingSnapshot(report, 'a'.repeat(40)), []);
  assert.deepEqual(validateStagingSnapshot(report, 'b'.repeat(40)), [
    'production: staging inventory commit does not match the release commit',
  ]);
  assert.deepEqual(validateStagingSnapshot({ ...report, ok: false }, 'a'.repeat(40)), [
    'production: staging inventory artifact did not pass its release gate',
  ]);
  assert.deepEqual(
    validateStagingSnapshot(
      {
        ...report,
        evidence: {
          ...report.evidence,
          sourceAttestation: { ...report.evidence.sourceAttestation, sourceDigest: 'invalid' },
        },
      },
      'a'.repeat(40),
    ),
    ['production: staging inventory artifact is malformed'],
  );
});

test('fails promotion when source or Supabase CLI release attestations differ', () => {
  const staging = {
    commit: 'a'.repeat(40),
    sourceDigest: 'b'.repeat(64),
    supabaseCliVersion: '2.111.0',
  };
  assert.deepEqual(compareSourceAttestations(staging, { ...staging }), []);
  assert.deepEqual(
    compareSourceAttestations(staging, {
      ...staging,
      sourceDigest: 'c'.repeat(64),
      supabaseCliVersion: '2.112.0',
    }),
    [
      'staging ↔ production: predeploy function source digests differ',
      'staging ↔ production: Supabase CLI release versions differ',
    ],
  );
});

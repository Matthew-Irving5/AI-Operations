import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, cpSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { readVerifiedArchive, type ArchiveReader } from '../../apps/web/lib/archive-readback.ts';
import { sha256Hex } from '../../apps/web/lib/archive-gateway.ts';

const uuid = z.uuid();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const manifest = z
  .object({
    version: z.literal(1),
    migration: z.string().regex(/^[0-9]+$/),
    source: z.object({
      id: uuid,
      user_id: uuid,
      r2_key: z.string().min(1),
      sha256: digest,
      size_bytes: z.literal(12),
      mime_type: z.literal('text/csv'),
    }),
    trace: z.object({
      id: uuid,
      user_id: uuid,
      archive_reference: z.object({
        objectKey: z.string(),
        sha256: digest,
        sizeBytes: z.number(),
        contentType: z.string(),
      }),
    }),
    evidence: z.object({ id: uuid, user_id: uuid, trace_event_id: uuid }),
    link: z.object({ user_id: uuid, evidence_reference_id: uuid, entity_id: uuid }),
    section: z.object({ id: uuid, report_id: uuid }),
    report: z.object({ id: uuid, user_id: uuid, run_id: uuid }),
    run: z.object({ id: uuid, user_id: uuid }),
  })
  .refine(
    ({ source: s, trace: t, evidence: e, link: l, section, report, run }) =>
      [t, e, l, report, run].every((row) => row.user_id === s.user_id) &&
      t.archive_reference.objectKey === s.r2_key &&
      t.archive_reference.sha256 === s.sha256 &&
      t.archive_reference.sizeBytes === s.size_bytes &&
      t.archive_reference.contentType === s.mime_type &&
      e.trace_event_id === t.id &&
      l.evidence_reference_id === e.id &&
      l.entity_id === section.id &&
      section.report_id === report.id &&
      report.run_id === run.id,
  );
type Snapshot = z.infer<typeof manifest>;
type Bucket = ArchiveReader & {
  put(
    key: string,
    bytes: Uint8Array,
    options: {
      httpMetadata: { contentType: string };
      customMetadata: { sha256: string; userId: string };
    },
  ): Promise<unknown>;
};
type LocalR2 = { getR2Bucket(name: string): Promise<Bucket>; dispose(): Promise<void> };

function exportFixture(): Snapshot {
  const project = 'ai89-' + randomUUID().replaceAll('-', '').slice(0, 20);
  const temp = mkdtempSync(join(tmpdir(), project + '-'));
  const folder = join(temp, 'supabase');
  const cli = (...args: string[]) =>
    spawnSync(
      process.execPath,
      ['node_modules/supabase/dist/supabase.js', ...args, '--workdir', temp],
      { encoding: 'utf8', timeout: 240000 },
    );
  try {
    mkdirSync(folder);
    cpSync('supabase/migrations', join(folder, 'migrations'), { recursive: true });
    const seed = readFileSync('supabase/seed.sql', 'utf8').replaceAll(
      '00000000-0000-0000-0000-000000000101',
      '00000000-0000-4000-8000-000000000101',
    );
    writeFileSync(join(folder, 'seed.sql'), seed);
    writeFileSync(
      join(folder, 'config.toml'),
      [
        'project_id = "' + project + '"',
        '[db]',
        'port = 55489',
        '[db.seed]',
        'enabled = true',
        'sql_paths = ["./seed.sql"]',
      ].join('\n'),
    );
    const start = cli('db', 'start');
    if (start.status !== 0) throw Error('restore_disposable_database_start_failed');
    return exportFromContainer('supabase_db_' + project);
  } finally {
    const stop = cli('stop', '--no-backup');
    if (stop.status !== 0) throw Error('restore_disposable_database_cleanup_failed');
    rmSync(temp, { recursive: true, force: true });
  }
}

function exportFromContainer(container: string): Snapshot {
  // Fixed local container and checked-in synthetic data only. No connection string or caller SQL.
  const sql = readFileSync('supabase/tests/ai45_archive_restore.sql', 'utf8')
    .replace(
      'begin;',
      'begin; create extension if not exists pgtap with schema extensions; set local search_path=public,extensions;',
    )
    .replace(
      'rollback to export_fixture;',
      "rollback to export_fixture; select 'MANIFEST='||:'snapshot';",
    );
  const r = spawnSync(
    'docker',
    ['exec', '-i', container, 'psql', '-U', 'postgres', '-XqAt', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, encoding: 'utf8', timeout: 30000 },
  );
  if (r.status !== 0 || /^not ok/m.test(r.stdout) || !/^1[.][.]6$/m.test(r.stdout)) {
    const failure = r.stderr?.includes('No such container')
      ? 'container_missing'
      : r.stderr?.includes('ERROR:')
        ? 'sql_failure'
        : 'database_unavailable';
    console.error({
      status: r.status,
      failure,
      checks: r.stdout?.split('\n').filter((l) => l.startsWith('not ok') || l.startsWith('1..')),
    });
    throw Error('restore_database_drill_failed');
  }
  const row = r.stdout.split(/\r?\n/).find((line) => line.startsWith('MANIFEST='));
  if (!row) throw Error('restore_manifest_missing');
  const result = manifest.safeParse(JSON.parse(row.slice(9)));
  if (!result.success) {
    console.error(result.error.issues.map((i) => [i.path, i.code]));
    throw Error('restore_manifest_invalid');
  }
  return result.data;
}

async function drill() {
  const snapshot = exportFixture();
  const { source: s } = snapshot;
  const content = new TextEncoder().encode('synthetic,89');
  if ((await sha256Hex(content)) !== s.sha256) throw Error('restore_fixture_digest_mismatch');
  const load = createRequire(
    createRequire(import.meta.url).resolve('../../apps/web/node_modules/wrangler/package.json'),
  );
  const { Miniflare, convertV4MiniflareOptions } = load('miniflare') as {
    convertV4MiniflareOptions: (input: Record<string, unknown>) => Record<string, unknown>;
    Miniflare: new (options: Record<string, unknown>) => LocalR2;
  };
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      workers: [
        {
          name: 'drill',
          modules: true,
          script: 'export default {fetch(){return new Response(null)}}',
          r2Buckets: ['SOURCE', 'TARGET', 'DAMAGED', 'MISSING'],
        },
      ],
    }),
  );
  try {
    const [source, target, damaged, missing] = await Promise.all(
      ['SOURCE', 'TARGET', 'DAMAGED', 'MISSING'].map((name) => mf.getR2Bucket(name)),
    );
    if (!source || !target || !damaged || !missing) throw Error('restore_buckets_missing');
    const metadata = {
      httpMetadata: { contentType: s.mime_type },
      customMetadata: { userId: s.user_id, sha256: s.sha256 },
    };
    const expected = {
      environment: 'staging' as const,
      userId: s.user_id,
      sha256: s.sha256,
      bytes: s.size_bytes,
      mimeType: s.mime_type,
    };
    const read = (bucket: Bucket) => readVerifiedArchive(bucket, s.r2_key, expected);
    await source.put(s.r2_key, content, metadata);
    const copy = async (from: Bucket, to: Bucket) => {
      const original = await read(from);
      if (!original.ok) return original.code;
      if (await to.get(s.r2_key)) throw Error('restore_target_not_empty');
      await to.put(s.r2_key, new Uint8Array(original.content), metadata);
      const restored = await read(to);
      if (!restored.ok) return restored.code;
      return Buffer.from(restored.content).equals(content) ? 'verified' : 'byte_mismatch';
    };
    const broken = content.slice();
    broken[0] = 0;
    await damaged.put(s.r2_key, broken, metadata);
    if (
      (await copy(missing, target)) !== 'missing_object' ||
      (await copy(damaged, target)) !== 'hash_mismatch' ||
      (await target.get(s.r2_key))
    )
      throw Error('restore_corruption_guard_failed');
    const status = await copy(source, target);
    if (status !== 'verified' || !(await read(source)).ok)
      throw Error('restore_readback_' + status);
    console.log(
      JSON.stringify({
        version: snapshot.version,
        migration: snapshot.migration,
        rows: 7,
        objects: 1,
        bytes: s.size_bytes,
        sha256: s.sha256,
        negativeChecks: ['missing_object', 'hash_mismatch'],
        status,
      }),
    );
  } finally {
    await mf.dispose();
  }
}
drill().catch((error: unknown) => {
  console.error(
    error instanceof Error && /^restore_[a-z_]+$/.test(error.message)
      ? error.message
      : 'restore_local_fixture_failed',
  );
  process.exitCode = 1;
});

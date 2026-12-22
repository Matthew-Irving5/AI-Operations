// Run against a disposable, migrated Supabase CLI project with the local seed:
// node infrastructure/scripts/test-mfa-gate-race.mjs aiops-231
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

const project = process.argv[2];
assert.match(project ?? '', /^aiops-\d+$/, 'Expected an isolated aiops-<number> project');
const container = 'supabase_db_' + project;
const socket =
  process.platform === 'win32' ? 'npipe:////./pipe/docker_engine' : 'unix:///var/run/docker.sock';
const run = promisify(execFile);
async function docker(...args) {
  const { stdout } = await run('docker', ['--host', socket, ...args], { timeout: 30000 });
  return stdout.trim();
}

assert.equal(
  await docker(
    'inspect',
    '--format',
    '{{index .Config.Labels "com.supabase.cli.project"}}',
    container,
  ),
  project,
);
async function sql(input) {
  const task = run(
    'docker',
    [
      '--host',
      socket,
      'exec',
      '-i',
      container,
      'psql',
      '-XqAt',
      '-v',
      'ON_ERROR_STOP=1',
      '-h',
      '/var/run/postgresql',
      '-U',
      'postgres',
      '-d',
      'postgres',
    ],
    { timeout: 30000 },
  );
  task.child.stdin.end(input);
  try {
    return (await task).stdout.trim();
  } catch {
    throw new Error(
      'Local gate race SQL failed. Check the seed, RPC permissions and contention timeout.',
    );
  }
}

const owner = '00000000-0000-0000-0000-000000000101';
const gate = randomUUID();
const session = 'gate-race-' + randomUUID();
// Both callers run the same transaction. The winner holds the row lock
// until PostgreSQL confirms that the other session is waiting on it.
const consume = String.raw`
  begin;
  set local statement_timeout = '12s';
  set local application_name = '${session}';
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"${owner}","role":"authenticated","aal":"aal1"}';
  select public.consume_mfa_action_gate('${gate}', 'finance_import') as won \gset
  \if :won
    reset role;
    do $$
    begin
      loop
        perform pg_stat_clear_snapshot();
        exit when exists (
          select from pg_stat_activity
          where application_name = '${session}' and pg_backend_pid() = any(pg_blocking_pids(pid))
        );
        perform pg_sleep(0.02);
      end loop;
    end $$;
  \endif
  commit;
  \echo :won
`;

assert.equal(
  await sql(`
    insert into public.mfa_action_gates(id, user_id, action_key)
    select '${gate}', id, 'finance_import' from public.app_users
    where id = '${owner}' and is_allowed returning true;`),
  't',
  'Local seed owner required',
);
try {
  const results = await Promise.allSettled([sql(consume), sql(consume)]);
  const outcomes = results.map((result) => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  });
  assert.deepEqual(outcomes.sort(), ['f', 't']);
  assert.equal(
    await sql(`select consumed_at is not null from public.mfa_action_gates where id = '${gate}';`),
    't',
  );
} finally {
  assert.equal(
    await sql(`set statement_timeout = '15s';
    delete from public.mfa_action_gates where id = '${gate}' and user_id = '${owner}' and action_key = 'finance_import' returning true;`),
    't',
    'Synthetic gate cleanup failed',
  );
}
console.log('PASS: two authenticated sessions contended for one gate, exactly one consumed it.');

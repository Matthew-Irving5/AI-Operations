import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';

// Explicit opt-in to a disposable local Supabase database container only.
const container = process.env.AI181_DISPOSABLE_DB_CONTAINER;

function sql(statement: string): Promise<string> {
  if (!container || !/^supabase_db_aiops-ai181-proof-[a-z0-9-]+$/.test(container)) {
    throw new Error('Set AI181_DISPOSABLE_DB_CONTAINER to a disposable ai181 proof container');
  }
  return new Promise((resolve, reject) => {
    const child = spawn('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At']);
    let output = '';
    let error = '';
    child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { error += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve(output.trim()) : reject(new Error(error)));
    child.stdin.end(statement);
  });
}

test('concurrent targeted claims and expired lease recovery have one owner', async () => {
  const run = randomUUID();
  const job = randomUUID();
  try {
    await sql(`insert into public.workflow_runs(id,user_id,workflow_definition_id,status,trigger,idempotency_key)
      select '${run}', u.id, d.id, 'queued', 'test', 'ai181-${run}'
      from (select id from public.app_users where is_allowed order by id limit 1) u
      cross join (select id from public.workflow_definitions where code='systems-daily-cost-capacity') d;
      insert into public.job_queue(id,user_id,run_id,job_type,status,deduplication_key)
      select '${job}',user_id,id,'workflow_execute','queued','ai181-${job}'
      from public.workflow_runs where id='${run}';`);
    const claim = (worker: string) => sql(`select id from public.claim_job_queue_for_run('${worker}','${run}');`);
    const claims = await Promise.all([claim('worker-a'), claim('worker-b')]);
    assert.deepEqual(claims.filter(Boolean), [job]);
    await sql(`update public.job_queue set lease_expires_at=clock_timestamp()-interval '1 second' where id='${job}';`);
    const recovered = await Promise.all([claim('worker-c'), claim('worker-d')]);
    assert.deepEqual(recovered.filter(Boolean), [job]);
    const owner = await sql(`select lease_owner from public.job_queue where id='${job}';`);
    assert.ok(['worker-c', 'worker-d'].includes(owner));
    await assert.rejects(sql(`select public.complete_job_queue('${job}','worker-a','succeeded',null);`), /job_lease_not_owned/);
  } finally {
    await sql(`delete from public.job_queue where id='${job}'; delete from public.workflow_runs where id='${run}';`);
  }
});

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
    const child = spawn('docker', [
      'exec',
      '-i',
      container,
      'psql',
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-v',
      'ON_ERROR_STOP=1',
      '-At',
    ]);
    let output = '';
    let error = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      error += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(output.trim()) : reject(new Error(error))));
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
    const claim = (worker: string) =>
      sql(`select id from public.claim_job_queue_for_run('${worker}','${run}');`);
    const claims = await Promise.all([claim('worker-a'), claim('worker-b')]);
    assert.deepEqual(claims.filter(Boolean), [job]);
    await sql(
      `update public.job_queue set lease_expires_at=clock_timestamp()-interval '1 second' where id='${job}';`,
    );
    const recovered = await Promise.all([claim('worker-c'), claim('worker-d')]);
    assert.deepEqual(recovered.filter(Boolean), [job]);
    const owner = await sql(`select lease_owner from public.job_queue where id='${job}';`);
    assert.ok(['worker-c', 'worker-d'].includes(owner));
    await assert.rejects(
      sql(`select public.complete_job_queue('${job}','worker-a','succeeded',null);`),
      /job_lease_not_owned/,
    );
  } finally {
    await sql(
      `delete from public.job_queue where id='${job}'; delete from public.workflow_runs where id='${run}';`,
    );
  }
});

test('two $6 reservations contend for $10 and duplicate callbacks consume exactly once', async () => {
  const budget = randomUUID();
  const runs = [randomUUID(), randomUUID()];
  const ids = runs.map((id) => "'" + id + "'").join(',');
  await sql(`begin;
    insert into public.monthly_budgets(id,user_id,month)
      select '${budget}', id, date_trunc('month', now() at time zone 'Europe/London')::date
      from public.app_users where is_allowed;
    insert into public.workflow_runs(id,user_id,workflow_definition_id,status,trigger,idempotency_key)
      select r.id, b.user_id, d.id, 'queued','test','ai181-' || r.id
      from public.monthly_budgets b cross join public.workflow_definitions d
      cross join unnest(array[${ids}]::uuid[]) r(id)
      where b.id='${budget}' and d.code='systems-daily-cost-capacity';
    commit;`);
  try {
    const reserve = (run: string) =>
      sql(`set role service_role;
      select public.reserve_instrumented_ai_call(
        (select user_id from public.workflow_runs where id='${run}'), '${run}',
        (select id from public.ai_model_catalog where model_id='gpt-5.6-luna'),
        (select v.id from public.prompt_versions v join public.prompt_templates t on t.id=v.template_id
          where t.code='controlled-agent-report' and v.version=1), 6, 'ai181-${run}');`);
    const results = await Promise.allSettled(runs.map(reserve));
    const winner = results.find((r) => r.status === 'fulfilled');
    const loser = results.find((r) => r.status === 'rejected');
    assert.ok(
      winner && loser,
      JSON.stringify(results.map((r) => (r.status === 'rejected' ? String(r.reason) : r.status))),
    );
    assert.match(String(loser.reason), /recurring_hard_cap_exceeded/);
    const call = winner.value.split('\n').at(-1);
    assert.match(call ?? '', /^[a-f0-9-]{36}$/);
    const settle = (actual: string) =>
      sql(`set role service_role;
      select (public.settle_instrumented_ai_call('${call}',${actual},20,5,0,0,0,'{}','{}',true)).id;`);
    await assert.rejects(settle('-1'), /invalid_ai_usage/);
    const callbacks = await Promise.allSettled([settle('5.125'), settle('5.125')]);
    assert.equal(callbacks.filter((r) => r.status === 'fulfilled').length, 1);
    assert.match(
      String(callbacks.find((r) => r.status === 'rejected')?.reason),
      /ai_call_not_settleable/,
    );
    assert.equal(
      await sql(`select count(*)=1 and bool_and(reserved_amount=6 and consumed_amount=5.125
      and released_amount=0.875 and status='consumed') from public.cost_reservations where run_id in (${ids});`),
      't',
    );
    assert.equal(
      await sql(`select actual_recurring=5.125 and recurring_hard_cap=10
      from public.monthly_budgets where id='${budget}';`),
      't',
    );
  } finally {
    await sql(`begin;
      delete from public.trace_events where correlation_id in (select correlation_id from public.workflow_runs where id in (${ids}));
      update public.workflow_runs set budget_reservation_id=null where id in (${ids});
      delete from public.ai_calls where run_id in (${ids});
      delete from public.cost_reservations where run_id in (${ids});
      delete from public.workflow_runs where id in (${ids});
      delete from public.monthly_budgets where id='${budget}';
      commit;`);
  }
});

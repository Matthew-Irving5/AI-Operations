import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

const container = 'supabase_db_ai-operations-local';
export const fixtureId = '16500000-0000-4000-8000-000000000001';
export const fixtureLabel = 'AI-165 disposable revocation fixture';
const fixtureKey = Buffer.from('AI-165 synthetic non-worker public key').toString('base64');
const UserId = z.string().guid();
const Action = z.enum(['create', 'remove', 'prove']);

export function fixtureSql(action: string, userId: string) {
  const owner = UserId.parse(userId);
  const operation = Action.parse(action);
  const insert = `insert into public.worker_devices(id,user_id,label,public_key_b64,state,paired_at)
values ('${fixtureId}','${owner}','${fixtureLabel}','${fixtureKey}','offline',now());`;
  if (operation === 'create') return `begin;\n${insert}\ncommit;`;
  if (operation === 'prove')
    return `begin;
${insert}
insert into public.mfa_action_gates(id,user_id,action_key,expires_at)
values ('16500000-0000-4000-8000-000000000002','${owner}','worker_device_revoke',now()+interval '2 minutes');
select set_config('request.jwt.claims','{"sub":"${owner}","role":"authenticated","aal":"aal2"}',true);
do $proof$
declare result jsonb; prior_audits integer;
begin
  select count(*) into prior_audits from public.audit_events where target_id='${fixtureId}' and action_type='worker_device_revoked';
  result := public.revoke_worker_device_from_mfa_gate('${fixtureId}','16500000-0000-4000-8000-000000000002');
  if result->>'status' is distinct from 'revoked' or result->>'device_id' is distinct from '${fixtureId}' then
    raise exception 'fixture_revocation_unconfirmed';
  end if;
  if not exists (select 1 from public.worker_devices where id='${fixtureId}' and state='revoked' and revoked_at is not null and worker_secret_hash is null) then
    raise exception 'fixture_revocation_state_invalid';
  end if;
  if (select count(*) from public.audit_events where target_id='${fixtureId}' and action_type='worker_device_revoked') <> prior_audits + 1 then
    raise exception 'fixture_revocation_audit_invalid';
  end if;
end $proof$;
rollback;`;
  return `begin;
delete from public.worker_devices where id='${fixtureId}' and user_id='${owner}'
and label='${fixtureLabel}' and public_key_b64='${fixtureKey}';
commit;`;
}

export function assertLocalDockerHost(host: string) {
  if (
    !/^npipe:\/\/\/\/\.\/pipe\/[\w.-]+$/i.test(host.trim()) &&
    !/^unix:\/\/[\w/.-]+$/.test(host.trim())
  ) {
    throw new Error('local_docker_context_required');
  }
}

function main() {
  const [, , action, userId] = process.argv;
  const sql = fixtureSql(action, userId);
  if (process.env.DOCKER_HOST || process.env.DOCKER_CONTEXT)
    throw new Error('docker_override_not_allowed');
  const host = execFileSync(
    'docker',
    ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
    { encoding: 'utf8' },
  );
  assertLocalDockerHost(host);
  execFileSync(
    'docker',
    [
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
      '-q',
    ],
    {
      input: sql,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  process.stdout.write(`Local fixture ${action} completed (${fixtureId}).\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

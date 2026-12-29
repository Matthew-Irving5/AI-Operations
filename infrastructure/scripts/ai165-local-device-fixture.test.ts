import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assertLocalDockerHost,
  fixtureId,
  fixtureLabel,
  fixtureSql,
} from './ai165-local-device-fixture.js';

const owner = '00000000-0000-4000-8000-000000000101';

describe('local disposable device fixture', () => {
  it('creates a distinct offline device and never updates existing devices', () => {
    const sql = fixtureSql('create', owner);
    assert.ok(sql.includes(`'${fixtureId}','${owner}','${fixtureLabel}'`));
    assert.ok(sql.includes("'offline',now()"));
    assert.doesNotMatch(sql, /on conflict|update|delete/i);
  });

  it('accepts the repository local seed UUID format', () => {
    assert.ok(
      fixtureSql('prove', '00000000-0000-0000-0000-000000000101').includes(
        '00000000-0000-0000-0000-000000000101',
      ),
    );
  });

  it('limits removal to the exact fixture identity and owner', () => {
    const sql = fixtureSql('remove', owner);
    assert.ok(sql.includes(`where id='${fixtureId}' and user_id='${owner}'`));
    assert.ok(sql.includes(`label='${fixtureLabel}' and public_key_b64=`));
    assert.throws(() => fixtureSql('remove', "x'; delete from public.worker_devices; --"));
    assert.throws(() => fixtureSql('unknown', owner));
  });

  it('proves the real revoke RPC and audit inside a rolled-back transaction', () => {
    const sql = fixtureSql('prove', owner);
    assert.ok(sql.includes('public.revoke_worker_device_from_mfa_gate'));
    assert.ok(sql.includes('worker_device_revoked'));
    assert.ok(sql.includes('fixture_revocation_unconfirmed'));
    assert.match(sql.trimEnd(), /rollback;$/);
    assert.doesNotMatch(sql, /commit;/i);
  });

  it('rejects remote Docker endpoints', () => {
    assert.doesNotThrow(() => assertLocalDockerHost('npipe:////./pipe/docker_engine'));
    assert.doesNotThrow(() => assertLocalDockerHost('unix:///var/run/docker.sock'));
    assert.throws(() => assertLocalDockerHost('ssh://host'), /local_docker_context_required/);
    assert.throws(() => assertLocalDockerHost('tcp://127.0.0.1:2375'));
  });
});

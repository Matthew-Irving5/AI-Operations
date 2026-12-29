import { describe, expect, it } from 'vitest';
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
    expect(sql).toContain(`'${fixtureId}','${owner}','${fixtureLabel}'`);
    expect(sql).toContain("'offline',now()");
    expect(sql).not.toMatch(/on conflict|update|delete/i);
  });

  it('accepts the repository local seed UUID format', () => {
    expect(fixtureSql('prove', '00000000-0000-0000-0000-000000000101')).toContain(
      '00000000-0000-0000-0000-000000000101',
    );
  });

  it('limits removal to the exact fixture identity and owner', () => {
    const sql = fixtureSql('remove', owner);
    expect(sql).toContain(`where id='${fixtureId}' and user_id='${owner}'`);
    expect(sql).toContain(`label='${fixtureLabel}' and public_key_b64=`);
    expect(() => fixtureSql('remove', "x'; delete from public.worker_devices; --")).toThrow();
    expect(() => fixtureSql('unknown', owner)).toThrow();
  });

  it('proves the real revoke RPC and audit inside a rolled-back transaction', () => {
    const sql = fixtureSql('prove', owner);
    expect(sql).toContain('public.revoke_worker_device_from_mfa_gate');
    expect(sql).toContain('worker_device_revoked');
    expect(sql).toContain('fixture_revocation_unconfirmed');
    expect(sql.trimEnd()).toMatch(/rollback;$/);
    expect(sql).not.toMatch(/commit;/i);
  });

  it('rejects remote Docker endpoints', () => {
    expect(() => assertLocalDockerHost('npipe:////./pipe/docker_engine')).not.toThrow();
    expect(() => assertLocalDockerHost('unix:///var/run/docker.sock')).not.toThrow();
    expect(() => assertLocalDockerHost('ssh://host')).toThrow('local_docker_context_required');
    expect(() => assertLocalDockerHost('tcp://127.0.0.1:2375')).toThrow();
  });
});

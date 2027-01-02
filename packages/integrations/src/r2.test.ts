import { ingestPrivateAttachment, attachmentPolicy } from './attachment-ingest';
import { describe, expect, it } from 'vitest';
import { MemoryArchiveStore } from './r2';
import { validateAttachment } from './attachment-validation';
describe('archive adapter', () => {
  it('hashes and retains exact synthetic bytes', async () => {
    const store = new MemoryArchiveStore();
    const content = new TextEncoder().encode('synthetic');
    const object = await store.put('test/object', content, 'text/plain', 'internal');
    expect(object.sha256).toHaveLength(64);
    expect(await store.get('test/object')).toEqual(content);
  });
});

describe('private attachment validation', () => {
  const policy = { maxBytes: 4, extensionsByMime: { 'application/pdf': ['pdf'] } };
  const input = {
    filename: 'synthetic.PDF',
    declaredMime: 'application/pdf',
    detectedMime: 'application/pdf',
    content: new Uint8Array([1, 2, 3, 4]),
  };

  it('requires matching detected MIME, filename extension and bounded actual bytes', () => {
    expect(validateAttachment(input, policy)).toEqual({
      ok: true,
      mimeType: 'application/pdf',
      bytes: 4,
    });
    expect(validateAttachment({ ...input, detectedMime: 'text/plain' }, policy)).toEqual({
      ok: false,
      code: 'invalid_mime',
    });
    expect(validateAttachment({ ...input, filename: 'synthetic.exe' }, policy)).toEqual({
      ok: false,
      code: 'invalid_mime',
    });
    expect(validateAttachment({ ...input, content: new Uint8Array(5) }, policy)).toEqual({
      ok: false,
      code: 'invalid_size',
    });
    expect(validateAttachment({ ...input, filename: '../synthetic.pdf' }, policy)).toEqual({
      ok: false,
      code: 'invalid_filename',
    });
    expect(validateAttachment(input, { ...policy, maxBytes: 0 })).toEqual({
      ok: false,
      code: 'invalid_policy',
    });
  });
});

describe('server attachment quarantine', () => {
  const userId = crypto.randomUUID(),
    messageId = crypto.randomUUID(),
    sourceObjectId = crypto.randomUUID();
  const data = {
    userId,
    messageId,
    declaredMime: 'text/plain',
    filename: 'test.txt',
    content: new TextEncoder().encode('fixture'),
  };
  function fixture(contentType = 'text/plain') {
    const objects = new Map<string, Uint8Array>();
    let writes = 0;
    let settlements = 0;
    const ports: Parameters<typeof ingestPrivateAttachment>[1] = {
      environment: 'local',
      async rpc(_, args) {
        if (args.p_user !== userId) return { data: null, error: 'denied' };
        if (!args.p_verified_key)
          return { data: { sourceObjectId, capturedAt: '2026-12-30T00:00:00Z' }, error: null };
        settlements++;
        return {
          data: {
            attachmentId: crypto.randomUUID(),
            sourceObjectId,
            messageId: args.p_message,
            channel: args.p_message === messageId ? 'web_chat' : 'gmail',
          },
          error: null,
        };
      },
      bucket: {
        async put(key, bytes, opts) {
          expect(opts.onlyIf.get('If-None-Match')).toBe('*');
          if (!objects.has(key)) {
            objects.set(key, bytes);
            writes++;
          }
        },
        async get(key) {
          const content = objects.get(key)!;
          return {
            size: content.length,
            arrayBuffer: async () => Uint8Array.from(content).buffer,
            customMetadata: { userId, sha256: key.slice(-64), classification: 'restricted' },
            httpMetadata: { contentType },
          };
        },
      },
    };
    return { ports, objects, writes: () => writes, settlements: () => settlements };
  }
  it.each([
    ['image/png', 'photo.png', [137, 80, 78, 71, 13, 10, 26, 10]],
    ['image/jpeg', 'photo.jpeg', [255, 216, 255, 224]],
    ['application/pdf', 'note.pdf', [37, 80, 68, 70, 45, 49, 46, 55]],
  ] as const)(
    'quarantines %s candidates using server signatures',
    async (declaredMime, filename, signature) => {
      const f = fixture(declaredMime);
      const content = Uint8Array.from(signature);
      await ingestPrivateAttachment({ ...data, filename, declaredMime, content }, f.ports);
      expect(f.settlements()).toBe(1);
      await expect(ingestPrivateAttachment({ ...data, content }, f.ports)).rejects.toThrow(
        'invalid_mime',
      );
      expect(f.writes()).toBe(1);
    },
  );
  it('reuses stored bytes when settlement is interrupted', async () => {
    const f = fixture();
    const rpc = f.ports.rpc;
    f.ports.rpc = (name, args) =>
      args.p_verified_key ? Promise.resolve({ data: null, error: 'unavailable' }) : rpc(name, args);
    await expect(ingestPrivateAttachment(data, f.ports)).rejects.toThrow(
      'attachment_receipt_unconfirmed',
    );
    f.ports.rpc = rpc;
    expect((await ingestPrivateAttachment(data, f.ports)).sourceObjectId).toBe(sourceObjectId);
    expect(f.writes()).toBe(1);
  });
  it('shares immutable bytes while keeping web and Gmail references separate', async () => {
    const f = fixture();
    const web = await ingestPrivateAttachment(data, f.ports);
    const gmail = await ingestPrivateAttachment(
      { ...data, messageId: crypto.randomUUID() },
      f.ports,
    );
    expect(web.channel).toBe('web_chat');
    expect(gmail.channel).toBe('gmail');
    expect(web.messageId).not.toBe(gmail.messageId);
    expect(web.sourceObjectId).toBe(gmail.sourceObjectId);
    expect(f.writes()).toBe(1);
    expect(JSON.stringify(web)).not.toContain('local/');
  });
  it('denies wrong owner, mismatched bytes, path, excess size and unsupported types before any write', async () => {
    const f = fixture();
    for (const patch of [
      { userId: crypto.randomUUID() },
      { filename: 'bad.pdf', declaredMime: 'application/pdf' },
      { filename: '../test.txt' },
      { content: new Uint8Array(attachmentPolicy.maxBytes + 1) },
      { content: Uint8Array.of(0, 1, 2) },
      { declaredMime: 'application/octet-stream' },
    ]) {
      await expect(ingestPrivateAttachment({ ...data, ...patch }, f.ports)).rejects.toThrow();
    }
    expect(f.writes()).toBe(0);
  });
  it('never commits provenance on missing or corrupted readback', async () => {
    const f = fixture();
    f.ports.bucket.get = async () => null;
    await expect(ingestPrivateAttachment(data, f.ports)).rejects.toThrow(
      'attachment_storage_unconfirmed',
    );
    const g = fixture();
    const get = g.ports.bucket.get;
    g.ports.bucket.get = async (key) => ({
      ...(await get(key)!),
      size: 7,
      arrayBuffer: async () => new ArrayBuffer(7),
    });
    await expect(ingestPrivateAttachment(data, g.ports)).rejects.toThrow(
      'attachment_storage_unconfirmed',
    );
    expect(g.settlements() + f.settlements()).toBe(0);
  });
});

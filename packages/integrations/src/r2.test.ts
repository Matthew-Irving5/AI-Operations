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

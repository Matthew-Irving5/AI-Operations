import { describe, expect, it } from 'vitest';
import { MAX_ARCHIVE_BYTES } from './archive-gateway';
import { readArchiveUploadBody } from './archive-upload-body';

function request(chunks: Uint8Array[], declared?: string) {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  const headers = declared === undefined ? {} : { 'content-length': declared };
  const result = new Request('https://fixture.invalid/upload', {
    method: 'POST',
    headers,
    body: stream,
    duplex: 'half',
  } as RequestInit);
  return { result, cancelled: () => cancelled };
}

describe('bounded archive upload body', () => {
  it('accepts exact-limit bytes and preserves chunk order', async () => {
    const first = new Uint8Array(MAX_ARCHIVE_BYTES - 1).fill(7);
    const { result } = request([first, new Uint8Array([9])], String(MAX_ARCHIVE_BYTES));
    const body = await readArchiveUploadBody(result);
    expect(body.ok).toBe(true);
    if (!body.ok) throw new Error(body.code);
    expect(body.content.length).toBe(MAX_ARCHIVE_BYTES);
    expect(body.content[0]).toBe(7);
    expect(body.content.at(-1)).toBe(9);
  });

  it('rejects oversized streams and misleading declared lengths', async () => {
    expect(
      await readArchiveUploadBody(request([new Uint8Array(MAX_ARCHIVE_BYTES + 1)]).result),
    ).toEqual({ ok: false, code: 'too_large' });
    expect(await readArchiveUploadBody(request([new Uint8Array(5)], '2').result)).toEqual({
      ok: false,
      code: 'invalid_length',
    });
    expect(await readArchiveUploadBody(request([new Uint8Array(2)], '5').result)).toEqual({
      ok: false,
      code: 'invalid_length',
    });
    expect(await readArchiveUploadBody(request([new Uint8Array(1)], '1000001').result)).toEqual({
      ok: false,
      code: 'too_large',
    });
    expect(await readArchiveUploadBody(request([new Uint8Array(1)], '1e9').result)).toEqual({
      ok: false,
      code: 'invalid_length',
    });
    expect(await readArchiveUploadBody(request([]).result)).toEqual({ ok: false, code: 'empty' });
  });
});

it('cancels an oversized stream without waiting for its remaining bytes', async () => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(MAX_ARCHIVE_BYTES + 1));
    },
    cancel() {
      cancelled = true;
    },
  });
  const upload = new Request('https://fixture.invalid/upload', {
    method: 'POST',
    body: stream,
    duplex: 'half',
  } as RequestInit);
  expect(await readArchiveUploadBody(upload)).toEqual({ ok: false, code: 'too_large' });
  expect(cancelled).toBe(true);
});

it('reports stream failures without exposing provider details', async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.error(new Error('private fixture error'));
    },
  });
  const upload = new Request('https://fixture.invalid/upload', {
    method: 'POST',
    body: stream,
    duplex: 'half',
  } as RequestInit);
  expect(await readArchiveUploadBody(upload)).toEqual({ ok: false, code: 'read_failed' });
});

import { MAX_ARCHIVE_BYTES } from './archive-gateway';

type ArchiveBodyResult =
  | { ok: true; content: Uint8Array }
  | { ok: false; code: 'too_large' | 'invalid_length' | 'empty' | 'read_failed' };

function discard(body: ReadableStream<Uint8Array> | null) {
  if (body) void body.cancel().catch(() => undefined);
}

/** Read at most the archive limit, checking the actual stream against any declared length. */
export async function readArchiveUploadBody(request: Request): Promise<ArchiveBodyResult> {
  const header = request.headers.get('content-length');
  let declared: number | undefined;
  if (header !== null) {
    if (!/^(0|[1-9][0-9]*)$/.test(header)) {
      discard(request.body);
      return { ok: false, code: 'invalid_length' };
    }
    declared = Number(header);
    if (!Number.isSafeInteger(declared) || declared > MAX_ARCHIVE_BYTES) {
      discard(request.body);
      return { ok: false, code: 'too_large' };
    }
  }
  if (!request.body) return { ok: false, code: 'empty' };
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = request.body.getReader();
  } catch {
    return { ok: false, code: 'read_failed' };
  }
  const buffer = new Uint8Array(declared ?? MAX_ARCHIVE_BYTES);
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const nextLength = length + value.byteLength;
      if (nextLength > MAX_ARCHIVE_BYTES) {
        void reader.cancel().catch(() => undefined);
        return { ok: false, code: 'too_large' };
      }
      if (declared !== undefined && nextLength > declared) {
        void reader.cancel().catch(() => undefined);
        return { ok: false, code: 'invalid_length' };
      }
      buffer.set(value, length);
      length = nextLength;
    }
  } catch {
    return { ok: false, code: 'read_failed' };
  } finally {
    reader.releaseLock();
  }
  if (declared !== undefined && length !== declared) return { ok: false, code: 'invalid_length' };
  if (length === 0) return { ok: false, code: 'empty' };
  return { ok: true, content: buffer.slice(0, length) };
}

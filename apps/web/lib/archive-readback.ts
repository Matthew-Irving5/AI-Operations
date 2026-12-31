import {
  constantTimeEqual,
  parseArchiveUploadMetadata,
  sha256Hex,
  type ArchiveUploadMetadata,
} from './archive-gateway';

type ArchiveExpectation = Pick<
  ArchiveUploadMetadata,
  'environment' | 'userId' | 'sha256' | 'bytes' | 'mimeType'
>;

type ReadableArchive = {
  size: number;
  customMetadata?: Record<string, string>;
  httpMetadata?: { contentType?: string };
  arrayBuffer(): Promise<ArrayBuffer>;
};

export type ArchiveReader = {
  get(key: string): Promise<ReadableArchive | null>;
};

type ArchiveVerification =
  | { ok: true; key: string; sha256: string; bytes: number; mimeType: string; userId: string }
  | {
      ok: false;
      code:
        | 'invalid_scope'
        | 'missing_object'
        | 'metadata_mismatch'
        | 'length_mismatch'
        | 'hash_mismatch'
        | 'read_failed';
    };

/** Verify the stored object before returning a reference to its caller. */
export async function readVerifiedArchive(
  bucket: ArchiveReader,
  key: string,
  expected: ArchiveExpectation,
): Promise<
  | (Extract<ArchiveVerification, { ok: true }> & { content: ArrayBuffer })
  | Extract<ArchiveVerification, { ok: false }>
> {
  const metadata = parseArchiveUploadMetadata({ ...expected, filename: 'archive' });
  const prefix = expected.environment === 'production' ? 'prod' : 'staging';
  if (
    !metadata ||
    metadata.sha256 !== expected.sha256 ||
    key.length > 1024 ||
    !key.startsWith(`${prefix}/${expected.userId}/`) ||
    key.split('/').some((part) => !part || part === '.' || part === '..' || part.includes('\\')) ||
    [...key].some((character) => {
      const point = character.codePointAt(0) ?? 0;
      return point < 32 || point === 127;
    })
  )
    return { ok: false, code: 'invalid_scope' };

  try {
    const object = await bucket.get(key);
    if (!object) return { ok: false, code: 'missing_object' };
    if (object.size !== expected.bytes) return { ok: false, code: 'length_mismatch' };
    if (
      object.customMetadata?.userId !== expected.userId ||
      object.customMetadata?.sha256 !== expected.sha256 ||
      object.httpMetadata?.contentType !== expected.mimeType
    )
      return { ok: false, code: 'metadata_mismatch' };
    const content = new Uint8Array(await object.arrayBuffer());
    if (content.byteLength !== expected.bytes) return { ok: false, code: 'length_mismatch' };
    if (!constantTimeEqual(await sha256Hex(content), expected.sha256)) {
      return { ok: false, code: 'hash_mismatch' };
    }
    return {
      ok: true,
      content: content.buffer,
      key,
      sha256: expected.sha256,
      bytes: content.byteLength,
      mimeType: expected.mimeType,
      userId: expected.userId,
    };
  } catch {
    return { ok: false, code: 'read_failed' };
  }
}

/** Upload acknowledgements must contain metadata only. */
export async function verifyArchiveObject(
  bucket: ArchiveReader,
  key: string,
  expected: ArchiveExpectation,
): Promise<ArchiveVerification> {
  const result = await readVerifiedArchive(bucket, key, expected);
  if (!result.ok) return result;
  return {
    ok: true,
    key: result.key,
    userId: result.userId,
    sha256: result.sha256,
    bytes: result.bytes,
    mimeType: result.mimeType,
  };
}

import {
  buildArchiveObjectKey,
  constantTimeEqual,
  parseArchiveUploadMetadata,
  sha256Hex,
} from './archive-gateway';
import { verifyArchiveObject, type ArchiveReader } from './archive-readback';

type ArchiveWriteMetadata = {
  httpMetadata: { contentType: string };
  customMetadata: Record<string, string>;
  onlyIf: Headers;
};

export type ImmutableArchiveBucket = ArchiveReader & {
  put(key: string, content: Uint8Array, options: ArchiveWriteMetadata): Promise<unknown>;
};

/** Accept only an exact canonical key for this authenticated upload. */
export function isArchiveReplayKey(
  key: string,
  environment: string,
  userId: string,
  digest: string,
  filename: string,
  domain: 'finance' | 'health' = 'finance',
): boolean {
  if (key.length > 1024) return false;
  const parts = key.split('/');
  if (parts.length !== 9) return false;
  const [, , , year = '', month = '', day = '', , , name = ''] = parts;
  if (!/^\d{4}$/.test(year) || !/^\d{2}$/.test(month) || !/^\d{2}$/.test(day)) return false;
  const objectId = name.slice(0, 36);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(objectId))
    return false;
  const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== `${year}-${month}-${day}`
  )
    return false;
  return (
    key === buildArchiveObjectKey(environment, userId, digest, filename, objectId, date, domain)
  );
}

export async function storeImmutableArchive(
  bucket: ImmutableArchiveBucket,
  key: string,
  content: Uint8Array,
  expected: {
    environment: 'production' | 'staging';
    userId: string;
    sha256: string;
    bytes: number;
    mimeType: string;
    filename: string;
  },
  requestId: string,
  domain: 'finance' | 'health' = 'finance',
) {
  if (
    !parseArchiveUploadMetadata(expected) ||
    !isArchiveReplayKey(
      key,
      expected.environment,
      expected.userId,
      expected.sha256,
      expected.filename,
      domain,
    ) ||
    content.byteLength !== expected.bytes ||
    !constantTimeEqual(await sha256Hex(content), expected.sha256)
  ) {
    return { verified: { ok: false as const, code: 'invalid_upload' as const }, replay: false };
  }
  try {
    const created = await bucket.put(key, content, {
      onlyIf: new Headers({ 'If-None-Match': '*' }),
      httpMetadata: { contentType: expected.mimeType },
      customMetadata: {
        sha256: expected.sha256,
        userId: expected.userId,
        requestId,
        source: domain === 'finance' ? 'finance_upload' : 'health_upload',
      },
    });
    const verified = await verifyArchiveObject(bucket, key, expected);
    return { verified, replay: created === null };
  } catch {
    return { verified: { ok: false as const, code: 'write_failed' as const }, replay: false };
  }
}

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { attachmentObjectKey } from './attachment-object-key';
import { validateAttachment } from './attachment-validation';

export const attachmentPolicy = {
  maxBytes: 10 * 1024 * 1024,
  extensionsByMime: {
    'application/pdf': ['pdf'],
    'image/png': ['png'],
    'image/jpeg': ['jpg', 'jpeg'],
    'text/plain': ['txt'],
  },
} as const;
const inputSchema = z.strictObject({
  userId: z.uuid(),
  messageId: z.uuid(),
  filename: z.string().min(1).max(512),
  declaredMime: z.string().max(128),
  content: z.instanceof(Uint8Array),
});
const reservation = z.object({
  sourceObjectId: z.uuid(),
  capturedAt: z.iso.datetime({ offset: true }),
});
const receipt = z.strictObject({
  attachmentId: z.uuid(),
  sourceObjectId: z.uuid(),
  messageId: z.uuid(),
  channel: z.enum(['web_chat', 'gmail']),
});
type Ports = {
  environment: 'local' | 'staging' | 'production';
  rpc(
    name: 'ingest_private_attachment',
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: unknown }>;
  bucket: {
    put(
      key: string,
      bytes: Uint8Array,
      options: {
        onlyIf: Headers;
        httpMetadata: { contentType: string };
        customMetadata: Record<string, string>;
      },
    ): Promise<unknown>;
    get(key: string): Promise<{
      size: number;
      arrayBuffer(): Promise<ArrayBuffer>;
      customMetadata?: Record<string, string>;
      httpMetadata?: { contentType?: string };
    } | null>;
  };
};
const hash = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');
// File signatures classify quarantine candidates only. They never imply scan clearance.
function detect(data: Uint8Array) {
  const begins = (...bytes: number[]) => bytes.every((byte, index) => data[index] === byte);
  if (begins(137, 80, 78, 71, 13, 10, 26, 10)) return 'image/png';
  if (begins(255, 216, 255)) return 'image/jpeg';
  if (begins(37, 80, 68, 70, 45)) return 'application/pdf';
  if (data.some((byte) => (byte < 32 && ![9, 10, 13].includes(byte)) || byte === 127)) return '';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(data);
    return 'text/plain';
  } catch {
    return '';
  }
}
export async function ingestPrivateAttachment(raw: unknown, ports: Ports) {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) throw Error('invalid_attachment');
  const { userId, messageId, filename, declaredMime, content } = parsed.data;
  if (!content.length || content.length > attachmentPolicy.maxBytes) throw Error('invalid_size');
  const bytes = Uint8Array.from(content);
  const check = validateAttachment(
    { filename, declaredMime, detectedMime: detect(bytes), content: bytes },
    attachmentPolicy,
  );
  if (!check.ok) throw Error(check.code);
  const sha256 = hash(bytes);
  const args = {
    p_user: userId,
    p_message: messageId,
    p_filename: filename,
    p_mime: check.mimeType,
    p_size: bytes.length,
    p_sha: sha256,
    p_environment: ports.environment,
  };
  const pending = await ports.rpc('ingest_private_attachment', { ...args, p_verified_key: null });
  if (pending.error) throw Error('attachment_not_authorised');
  const identity = reservation.parse(pending.data);
  const key = attachmentObjectKey({ ...identity, environment: ports.environment, userId, sha256 });
  try {
    await ports.bucket.put(key, bytes, {
      onlyIf: new Headers({ 'If-None-Match': '*' }),
      httpMetadata: { contentType: check.mimeType },
      customMetadata: {
        sha256,
        userId,
        classification: 'restricted',
        source: 'conversation_attachment',
      },
    });
    const stored = await ports.bucket.get(key);
    if (
      !stored ||
      stored.size !== bytes.length ||
      stored.httpMetadata?.contentType !== check.mimeType ||
      stored.customMetadata?.userId !== userId ||
      stored.customMetadata.sha256 !== sha256 ||
      stored.customMetadata.classification !== 'restricted' ||
      hash(new Uint8Array(await stored.arrayBuffer())) !== sha256
    )
      throw Error();
  } catch {
    throw Error('attachment_storage_unconfirmed');
  }
  const settled = await ports.rpc('ingest_private_attachment', { ...args, p_verified_key: key });
  const ref = receipt.safeParse(settled.data);
  if (
    settled.error ||
    !ref.success ||
    ref.data.sourceObjectId !== identity.sourceObjectId ||
    ref.data.messageId !== messageId
  )
    throw Error('attachment_receipt_unconfirmed');
  return ref.data;
}

export type AttachmentPolicy = Readonly<{
  maxBytes: number;
  /** Allowed MIME types and their permitted lowercase extensions, without dots. */
  extensionsByMime: Readonly<Record<string, readonly string[]>>;
}>;

type AttachmentMetadata = Readonly<{
  filename: string;
  declaredMime: string;
  /** MIME detected from the bytes by the server, before storage. */
  detectedMime: string;
  content: Uint8Array;
}>;

type AttachmentValidation =
  | { ok: true; mimeType: string; bytes: number }
  | { ok: false; code: 'invalid_policy' | 'invalid_filename' | 'invalid_mime' | 'invalid_size' };

export function validateAttachment(
  input: AttachmentMetadata,
  policy: AttachmentPolicy,
): AttachmentValidation {
  if (!Number.isSafeInteger(policy.maxBytes) || policy.maxBytes < 1) {
    return { ok: false, code: 'invalid_policy' };
  }
  const { filename } = input;
  if (
    !filename ||
    filename.length > 512 ||
    filename !== filename.trim() ||
    [...filename].some((c) => {
      const point = c.codePointAt(0) ?? 0;
      return point < 32 || point === 127 || c === '/' || c === '\\';
    })
  ) {
    return { ok: false, code: 'invalid_filename' };
  }
  const dot = filename.lastIndexOf('.');
  if (dot < 1 || dot === filename.length - 1) return { ok: false, code: 'invalid_filename' };
  const mimeType = input.detectedMime.trim().toLowerCase();
  if (
    mimeType !== input.declaredMime.trim().toLowerCase() ||
    !Object.hasOwn(policy.extensionsByMime, mimeType) ||
    !policy.extensionsByMime[mimeType]?.includes(filename.slice(dot + 1).toLowerCase())
  ) {
    return { ok: false, code: 'invalid_mime' };
  }
  const bytes = input.content.byteLength;
  if (bytes < 1 || bytes > policy.maxBytes) return { ok: false, code: 'invalid_size' };
  return { ok: true, mimeType, bytes };
}

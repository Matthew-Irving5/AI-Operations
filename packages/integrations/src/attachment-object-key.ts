export type AttachmentObjectIdentity = Readonly<{
  environment: 'local' | 'staging' | 'production';
  userId: string;
  /** The canonical source object ID and capture time, reused for duplicate bytes. */
  sourceObjectId: string;
  capturedAt: string;
  sha256: string;
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Build a private R2 key from canonical source-object metadata. */
export function attachmentObjectKey(identity: AttachmentObjectIdentity): string {
  const { environment, userId, sourceObjectId, capturedAt, sha256 } = identity;
  const date = new Date(capturedAt);
  if (
    !['local', 'staging', 'production'].includes(environment) ||
    !uuid.test(userId) ||
    !uuid.test(sourceObjectId) ||
    !/^[0-9a-f]{64}$/.test(sha256) ||
    !Number.isFinite(date.getTime())
  ) {
    throw new Error('invalid_attachment_object_identity');
  }
  const day = date.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('invalid_attachment_object_identity');
  const prefix = environment === 'production' ? 'prod' : environment;
  return [
    prefix,
    userId.toLowerCase(),
    'conversations',
    ...day.split('-'),
    'attachment',
    sha256.slice(0, 2),
    sourceObjectId.toLowerCase() + '-attachment-' + sha256,
  ].join('/');
}

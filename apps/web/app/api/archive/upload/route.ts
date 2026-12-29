import { getCloudflareContext } from '@opennextjs/cloudflare';
import {
  buildArchiveObjectKey,
  constantTimeEqual,
  parseArchiveUploadMetadata,
} from '../../../../lib/archive-gateway';
import { storeImmutableArchive } from '../../../../lib/archive-immutable';
import { readArchiveUploadBody } from '../../../../lib/archive-upload-body';
import type {
  ArchiveGatewayRequest,
  ArchiveGatewayResult,
} from '../../../../../../supabase/functions/_shared/archive-gateway-contract';

export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  function respond(body: ArchiveGatewayResult, status: number) {
    return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  }
  const fail = (code: string, status: number) => respond({ ok: false, requestId, code }, status);
  try {
    const { env } = await getCloudflareContext({ async: true });
    const secret = env.FINANCE_ARCHIVE_GATEWAY_SECRET;
    if (!secret) return fail('archive_unconfigured', 503);
    const headers = request.headers;
    if (!constantTimeEqual(headers.get('x-archive-secret') ?? '', secret))
      return fail('archive_unauthorized', 401);
    const environment = env.APP_ENV;
    const bucket = env.ARCHIVE_BUCKET;
    if (!bucket || (environment !== 'production' && environment !== 'staging'))
      return fail('archive_unconfigured', 503);
    const domain = headers.get('x-archive-domain');
    if (domain !== 'health' && domain !== 'finance') return fail('invalid_domain', 400);
    const length = headers.get('x-archive-bytes') ?? headers.get('content-length') ?? '';
    if (!/^[1-9][0-9]{0,6}$/.test(length)) return fail('invalid_length', 400);
    const metadata = parseArchiveUploadMetadata({
      environment,
      userId: headers.get('x-user-id'),
      sha256: headers.get('x-content-sha256'),
      filename: headers.get('x-file-name'),
      mimeType: headers.get('content-type'),
      bytes: Number(length),
    });
    if (!metadata) return fail('invalid_metadata', 400);
    const supplied = headers.get('x-archive-key');
    const input: ArchiveGatewayRequest = {
      domain,
      userId: metadata.userId,
      sha256: metadata.sha256,
      bytes: metadata.bytes,
      mimeType: metadata.mimeType,
      filename: metadata.filename,
      ...(supplied !== null ? { key: supplied } : {}),
    };
    const body = await readArchiveUploadBody(request);
    if (!body.ok) return fail(body.code, body.code === 'too_large' ? 413 : 400);
    const key =
      input.key ??
      buildArchiveObjectKey(
        environment,
        input.userId,
        input.sha256,
        input.filename,
        crypto.randomUUID(),
        new Date(),
        domain,
      );
    const { verified, replay } = await storeImmutableArchive(
      bucket,
      key,
      body.content,
      metadata,
      requestId,
      domain,
    );
    if (!verified.ok) return fail(verified.code, verified.code === 'invalid_upload' ? 400 : 502);
    return respond({ ...verified, replay }, 200);
  } catch {
    return fail('archive_unavailable', 503);
  }
}

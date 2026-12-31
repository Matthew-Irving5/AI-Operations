import { getCloudflareContext } from '@opennextjs/cloudflare';
import { z } from 'zod';
import { createSupabaseServerClient } from '../../../../lib/supabase-server';
import { readVerifiedArchive } from '../../../../lib/archive-readback';
import { isArchiveReplayKey } from '../../../../lib/archive-immutable';

export const dynamic = 'force-dynamic';
const receipt = z.object({
  userId: z.uuid(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().min(1).max(1000000),
  mimeType: z.enum(['text/csv', 'application/json']),
});

export async function GET(request: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const requestId = crypto.randomUUID();
  const headers = {
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Request-Id': requestId,
    'Referrer-Policy': 'no-referrer',
  };
  const deny = (status: number) =>
    Response.json({ code: 'archive_unavailable', requestId }, { status, headers });
  try {
    const { key: parts } = await params;
    if (
      parts.length !== 9 ||
      parts.some((part) => !part || part.includes('/') || part.includes('\\'))
    )
      return deny(404);
    const key = parts.join('/');
    const gate = z.uuid().safeParse(request.headers.get('x-mfa-gate-id'));
    if (!gate.success) return deny(403);
    const client = await createSupabaseServerClient();
    const {
      data: { user },
      error: authError,
    } = await client.auth.getUser();
    if (authError || !user) return deny(401);
    const { data, error } = await client.rpc('authorize_archive_download', {
      p_key: key,
      p_gate: gate.data,
      p_request: requestId,
    });
    const parsed = receipt.safeParse(data);
    if (error || !parsed.success || parsed.data.userId !== user.id) return deny(403);
    const { env } = await getCloudflareContext({ async: true });
    const environment = env.APP_ENV;
    if (!env.ARCHIVE_BUCKET || (environment !== 'production' && environment !== 'staging'))
      return deny(503);
    const finance = parsed.data.mimeType === 'text/csv';
    const filename = finance ? 'statement.csv' : 'export.json';
    if (
      !isArchiveReplayKey(
        key,
        environment,
        user.id,
        parsed.data.sha256,
        parts[8]?.slice(37) ?? '',
        finance ? 'finance' : 'health',
      )
    )
      return deny(403);
    const result = await readVerifiedArchive(env.ARCHIVE_BUCKET, key, {
      ...parsed.data,
      environment,
    });
    if (!result.ok) return deny(502);
    return new Response(result.content, {
      headers: {
        ...headers,
        'Content-Type': result.mimeType,
        'Content-Length': String(result.bytes),
        'Content-Disposition': 'attachment; filename="' + filename + '"',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  } catch {
    return deny(503);
  }
}

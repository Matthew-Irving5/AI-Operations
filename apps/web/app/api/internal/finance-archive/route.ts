import { getCloudflareContext } from '@opennextjs/cloudflare';
import { readArchiveUploadBody } from '../../../../lib/archive-upload-body';
import { NextResponse } from 'next/server';
import { isArchiveReplayKey, storeImmutableArchive } from '../../../../lib/archive-immutable';
import {
  buildArchiveObjectKey,
  constantTimeEqual,
  MAX_ARCHIVE_BYTES,
  sha256Hex,
} from '../../../../lib/archive-gateway';

export const dynamic = 'force-dynamic';

type Diagnostic = {
  code: string;
  stage: string;
  httpStatus: number;
  requestId: string;
  detail: string;
  remediation: string;
};

function requestIdFor(request: Request): string {
  const supplied = request.headers.get('x-request-id') ?? '';
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(supplied)
    ? supplied
    : crypto.randomUUID();
}

function failure(
  requestId: string,
  code: string,
  status: number,
  stage: string,
  detail: string,
  remediation: string,
) {
  const diagnostic: Diagnostic = {
    code,
    stage,
    httpStatus: status,
    requestId,
    detail,
    remediation,
  };
  return NextResponse.json(
    { code, requestId, diagnostic },
    { status, headers: { 'x-request-id': requestId } },
  );
}

export async function POST(request: Request) {
  const requestId = requestIdFor(request);
  if (request.method !== 'POST') {
    return failure(
      requestId,
      'method_not_allowed',
      405,
      'request.method',
      'The private finance archive gateway accepts POST requests only.',
      'Submit the controlled statement through the Finance import flow.',
    );
  }
  let env: CloudflareEnv;
  try {
    ({ env } = await getCloudflareContext({ async: true }));
  } catch {
    return failure(
      requestId,
      'archive_runtime_context_unavailable',
      503,
      'archive.runtime_context',
      'The Worker runtime could not provide the configured Cloudflare bindings to the finance archive route.',
      'Redeploy the Worker with the private ARCHIVE_BUCKET binding and gateway secret, then retry the import.',
    );
  }
  const secret = env.FINANCE_ARCHIVE_GATEWAY_SECRET;
  if (!secret) {
    return failure(
      requestId,
      'archive_gateway_unconfigured',
      503,
      'archive.configuration',
      'The finance archive gateway secret is not configured on the Cloudflare Worker.',
      'Configure the environment-specific FINANCE_ARCHIVE_GATEWAY_SECRET Worker secret before importing statements.',
    );
  }
  if (env.APP_ENV !== 'production' && env.APP_ENV !== 'staging') {
    return failure(
      requestId,
      'archive_environment_unconfigured',
      503,
      'archive.configuration',
      'The finance archive gateway has no valid APP_ENV deployment marker.',
      'Deploy the Worker with APP_ENV set to exactly production or staging before importing statements.',
    );
  }
  const suppliedSecret = request.headers.get('x-archive-secret') ?? '';
  if (!constantTimeEqual(suppliedSecret, secret)) {
    return failure(
      requestId,
      'archive_gateway_unauthorised',
      401,
      'archive.authentication',
      'The finance archive gateway secret was missing or did not match.',
      'Retry through the deployed Finance Edge Function; do not put the gateway secret in the browser.',
    );
  }
  const bucket = env.ARCHIVE_BUCKET;
  if (!bucket) {
    return failure(
      requestId,
      'archive_gateway_storage_unavailable',
      503,
      'archive.storage_binding',
      'The Cloudflare Worker has no private ARCHIVE_BUCKET binding.',
      'Bind the environment-specific private R2 bucket before importing statements.',
    );
  }
  const digest = request.headers.get('x-content-sha256') ?? '';
  if (!/^[0-9a-f]{64}$/i.test(digest)) {
    return failure(
      requestId,
      'archive_checksum_missing',
      400,
      'archive.request_headers',
      'The finance archive request did not include a valid SHA-256 content digest.',
      'Retry the controlled import so the Edge Function can send its verified content digest.',
    );
  }
  const userId = request.headers.get('x-user-id') ?? '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    return failure(
      requestId,
      'archive_user_identity_missing',
      400,
      'archive.request_headers',
      'The finance archive request did not include the authenticated user identity.',
      'Retry the import through the authenticated Finance page; no object was written.',
    );
  }
  const fileName = request.headers.get('x-file-name') ?? 'statement.csv';
  const body = await readArchiveUploadBody(request);
  if (!body.ok) {
    const oversized = body.code === 'too_large';
    return failure(
      requestId,
      body.code === 'read_failed' ? 'archive_body_read_failed' : 'archive_body_size_invalid',
      oversized ? 413 : 400,
      'archive.request_body',
      `The finance archive body must contain 1 to ${MAX_ARCHIVE_BYTES} bytes and match its declared length.`,
      'Retry with the controlled CSV from the Finance import flow.',
    );
  }
  const content = body.content;
  const computedDigest = await sha256Hex(content);
  if (!constantTimeEqual(computedDigest, digest.toLowerCase())) {
    return failure(
      requestId,
      'archive_checksum_mismatch',
      422,
      'archive.integrity',
      'The finance archive body did not match the SHA-256 digest supplied by the control plane.',
      'Retry the import; no object was written because content integrity could not be proven.',
    );
  }
  const suppliedKey = request.headers.get('x-archive-key');
  if (
    suppliedKey !== null &&
    !isArchiveReplayKey(suppliedKey, env.APP_ENV, userId, computedDigest, fileName)
  ) {
    return failure(
      requestId,
      'archive_replay_key_invalid',
      400,
      'archive.request_headers',
      'The supplied archive key does not match the authenticated upload scope.',
      'Use the exact canonical key returned for this owner, filename and content.',
    );
  }
  const objectKey =
    suppliedKey ??
    buildArchiveObjectKey(env.APP_ENV, userId, computedDigest, fileName, crypto.randomUUID());
  const { verified, replay } = await storeImmutableArchive(
    bucket,
    objectKey,
    content,
    {
      environment: env.APP_ENV,
      userId,
      sha256: computedDigest,
      bytes: content.length,
      mimeType: 'text/csv',
      filename: fileName,
    },
    requestId,
  );
  if (!verified.ok) {
    return failure(
      requestId,
      'archive_storage_verification_failed',
      502,
      'archive.storage_readback',
      'The private archive object could not be created or verified against the submitted bytes and metadata.',
      'Provide the request ID for reconciliation; no verified archive reference was returned.',
    );
  }

  return NextResponse.json(
    { key: objectKey, bytes: content.length },
    { status: replay ? 200 : 201, headers: { 'x-request-id': requestId } },
  );
}

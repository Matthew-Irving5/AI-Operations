import {
  mobileEnvelopeSchema,
  mobileRecordSchema,
} from "./mobile-snapshot-contract.ts";
import { MOBILE_LIMITS } from "./mobile-snapshot.ts";

// Transport adapter only. The caller passes the unchanged JSON through normal
// device-token authorization, scope checks, idempotency and Health promotion.
export async function readHealthSnapshotFile(request: Request) {
  const invalid = {
    ok: false,
    status: 400,
    code: "invalid_health_snapshot_file",
  } as const;
  const large = { ok: false, status: 413, code: "payload_too_large" } as const;
  const contentType = request.headers.get("content-type");
  if (!request.body || !contentType) return invalid;
  if (
    Number(request.headers.get("content-length")) > MOBILE_LIMITS.requestBytes
  ) return large;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for await (const chunk of request.body) {
      size += chunk.byteLength;
      if (size > MOBILE_LIMITS.requestBytes) return large;
      chunks.push(chunk.slice());
    }
    const form = await new Response(new Blob(chunks), {
      headers: { "content-type": contentType },
    }).formData();
    const parts = [...form.entries()];
    const file = form.get("file");
    if (parts.length !== 1 || !(file instanceof File) || !file.size) {
      return invalid;
    }
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer(),
    );
    const envelope = mobileEnvelopeSchema.safeParse(JSON.parse(raw));
    if (!envelope.success) return invalid;
    const { sources, records } = envelope.data;
    const source = sources[0];
    if (
      sources.length !== 1 || source?.source !== "health" ||
      !source.requested || !source.captured || source.error !== null ||
      !source.captured_at || !records.length ||
      source.record_count !== records.length
    ) return invalid;
    for (const record of records) {
      const item = mobileRecordSchema.safeParse(record);
      if (
        !item.success || item.data.source !== "health" ||
        item.data.kind !== "health_sample"
      ) return invalid;
    }
    return { ok: true, raw } as const;
  } catch {
    return invalid;
  }
}

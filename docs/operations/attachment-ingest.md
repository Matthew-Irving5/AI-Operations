# Private conversation attachments

The shared server entry point is `ingestPrivateAttachment` in `packages/integrations/src/attachment-ingest.ts`. A trusted caller supplies the authenticated owner, persisted inbound message, original name, declared MIME and bounded bytes. Use the private archive bucket binding and service RPC on the server only. Derive environment from trusted runtime configuration. Never accept an object key, scan verdict, classification or channel from the uploader.

The policy accepts at most 10 MiB per file. UTF-8 text and PNG, JPEG or PDF signatures must agree with the extension and declared type. This classifies quarantine candidates only. It does not establish structural validity, antivirus clearance or permission to extract content.

The first RPC checks message authority and reserves an owner-specific digest identity. Conditional object creation and byte readback precede a single database transaction for the restricted source, quarantined attachment and audit. Each verified Gmail or web message has its own link. The original message preserves sender and channel. A failed final write may leave a private object with a reservation. Retry the same upload to reuse the identity. Do not expose unlinked data or automatically delete shared bytes. A different filename for the same message and digest is a conflict.

The safe default is pending scan and no context access. Scan and extraction belong to AI-111. Retrieval belongs to AI-112.

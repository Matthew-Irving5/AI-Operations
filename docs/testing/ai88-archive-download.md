# Private archive download

Use a signed-in owner session and the existing same-origin MFA verification flow with job `archive_download`. Send the resulting one-time ID in `X-MFA-Gate-Id` on GET `/api/archive/{key}`. Never put that ID in the URL. A fresh signed TOTP proof and reauthentication record are required for issuance. Each download attempt consumes the gate, including a missing object. Repeat verification for a second download.

The database checks ownership and records grant or denial using the request correlation ID and source ID, without storing the object key in audit metadata. Grant records authorisation, not delivery. Only verified Finance CSV and Health JSON bytes are returned as private, non-cacheable attachments with fixed filenames. The Worker checks environment, object identity, length, MIME and SHA-256 before returning any bytes. A storage failure needs a new gate after recovery.

Automated tests use local synthetic objects and role fixtures. No hosted download or attended MFA session is required.

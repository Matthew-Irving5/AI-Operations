# Backup and restore

Production backups are encrypted and stored separately from operational data. Archive exports use Parquet with Zstandard compression, a SHA-256 manifest, and a read-back verification before hot data is eligible for removal.

Hosted acceptance drills run in staging with synthetic data. The isolated local drill below runs without hosted credentials. The operator verifies the encrypted backup key, SHA-256 checksum, manifest record count, and a representative read-back before recording a passed drill. A production restore requires documented approval, fresh MFA, and a separate incident runbook; it must not be performed from the dashboard.

## Isolated archive recovery (AI-89)

From the repository root with Docker Desktop running and dependencies installed, run the following command.

```sh
corepack pnpm exec tsx infrastructure/scripts/isolated-archive-restore.ts
```

Keep local port 55489 free. The script creates a disposable Supabase project in a temporary folder, applies repository migrations and seeds a synthetic owner. The temporary seed uses a valid version-4 UUID so the archive gateway applies its ordinary identity validation. The checked-in seed is unchanged. The script stops its own project without retaining a backup and disposes the in-memory Miniflare buckets.

The version-1 manifest captures the migration version, owner, object key, size, MIME type, SHA-256 and seven linked rows. The drill exports those rows, rolls the fixture back, restores into the empty target IDs and checks trace access, evidence and one-time archive authorisation. It checks missing and same-size corrupted copies before copying intact bytes and comparing them through the application readback. Only a verified result exits successfully. On integrity failure, retain the source, inspect the error code and retry with a clean backup. Never mark a failed restore complete.

For the database assertions alone, use a running disposable local stack and the following command.

```sh
corepack pnpm exec supabase test db --local supabase/tests/ai45_archive_restore.sql
```

This synthetic sample establishes neither a production recovery point objective nor a recovery time guarantee. Record backup age, elapsed restore time, object count and verification results in a separately authorised full recovery exercise before setting operational targets.

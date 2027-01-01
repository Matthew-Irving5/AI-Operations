# Quarantine retention and purge

A purge is a separately approved, single-item worker plan. Its only target is a quarantine manifest UUID. The signed precondition carries the original SHA-256 and nanosecond modification time. Neither a source nor a destination path is accepted. An updated Windows worker resolves the path from its local verified quarantine receipt.

The server checks the owner, device, intact approval payload and retention at signing and polling. The approval must follow the purge threshold. The signature expires within five minutes of that decision. The worker independently enforces 30 days, refuses a reused approval or restored origin and validates the locked file handle before disposal. The quarantine record and redacted audit remain after removal.

A failed post-operation directory rescan produces an unconfirmed receipt. Inspect inventory before further action. Never replay a pending claim as a new deletion. Do not reset a worker database to clear this condition.

## Deferred staging acceptance

Use only a disposable staging worker and a synthetic file under its temporary allowlisted root. Keep unrelated queues stopped. Confirm early approval fails and the file remains intact. Use an isolated pre-aged synthetic fixture for successful acceptance, never change a real retention threshold or system clock. Approve the retained item separately with fresh MFA. Verify only the intended file is absent and the receipt remains after restart. Replay must return the same receipt. A changed file must remain untouched. Stop on any mismatch and retain only redacted IDs. Decommission the disposable fixture after checking its inventory.

"""Reversible file executor with allowlisted roots and changed-file protection."""

from __future__ import annotations

import hashlib
import re
import stat
from datetime import UTC, datetime, timedelta
from pathlib import Path

from .manifest import ActionManifest, ActionType
from .purge import remove_retained
from .state import StateStore


def safe_reason(error: ValueError) -> str:
    code = str(error)
    return code if re.fullmatch(r"[a-z_]{1,64}", code) else "manifest_invalid"


def _within(path: Path, roots: tuple[Path, ...]) -> Path:
    if not path.is_absolute() or ".." in path.parts or path.drive.startswith("\\"):
        raise ValueError("path_outside_allowlisted_roots")
    if any(":" in part or part.endswith((" ", ".")) for part in path.parts[1:]):
        raise ValueError("path_invalid_component")
    # Inspect the lexical chain first. Resolution loses the identity of a junction.
    for part in (*reversed(path.parents), path):
        if part.is_symlink() or part.is_junction():
            raise ValueError("source_reparse_or_missing")
        try:
            attrs = getattr(part.lstat(), "st_file_attributes", 0)
        except FileNotFoundError:
            continue
        if attrs & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("source_reparse_or_missing")
    resolved = path.resolve(strict=False)
    if not any(resolved.is_relative_to(root.resolve()) for root in roots):
        raise ValueError("path_outside_allowlisted_roots")
    return resolved


def _digest(path: Path) -> str:
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def execute(manifest: ActionManifest, roots: tuple[Path, ...], quarantine_root: Path) -> Path:
    restoring = manifest.action is ActionType.RESTORE
    source = _within(Path(manifest.source), (quarantine_root,) if restoring else roots)
    if source.is_symlink() or not source.is_file():
        raise ValueError("source_reparse_or_missing")
    stat = source.stat()
    if stat.st_mtime_ns != manifest.precondition.modified_at_ns or _digest(source) != manifest.precondition.sha256:
        raise ValueError("source_precondition_changed")
    if manifest.action not in (ActionType.MOVE, ActionType.RENAME, ActionType.QUARANTINE, ActionType.RESTORE):
        raise ValueError("manifest_operation_denied")
    quarantine = quarantine_root.resolve()
    if source.is_relative_to(quarantine) and not restoring:
        raise ValueError("quarantine_requires_restore")
    allowed = (quarantine_root,) if manifest.action is ActionType.QUARANTINE else roots
    target = _within(Path(manifest.destination or ""), allowed)
    if manifest.action is not ActionType.QUARANTINE and target.is_relative_to(quarantine):
        raise ValueError("quarantine_requires_explicit_action")
    if manifest.action is ActionType.RENAME and target.parent != source.parent:
        raise ValueError("rename_requires_same_directory")
    if target.exists():
        raise ValueError("destination_exists")
    if source.drive != target.drive:
        raise ValueError("cross_volume_move_denied")
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        # Windows rename refuses overwrite and never falls back to copy/delete.
        source.rename(target)
    except OSError as error:
        raise ValueError("manifest_move_failed") from error
    return target

def execute_verified(manifest: ActionManifest, roots: tuple[Path, ...], quarantine_root: Path,
                     store: StateStore) -> dict[str, object]:
    """Accept only a signature-verified manifest. Paths remain in the local ledger."""
    key = manifest.manifest_id
    digest = manifest.precondition.sha256
    target = manifest.destination or ""
    identity = (key, manifest.device_id, manifest.approval_id, manifest.action.value,
                manifest.source, target, digest)
    now = datetime.now(UTC)
    if not manifest.approval_id or manifest.expires_at <= now:
        raise ValueError("manifest_approval_invalid")
    if store.claim_file(identity, now.isoformat()):
        origin = None
        moved = False
        try:
            if manifest.action is ActionType.RESTORE:
                origin = store.quarantine_origin(
                    manifest.device_id, manifest.source, target, digest, manifest.approval_id,
                )
                if not origin:
                    raise ValueError("restore_receipt_missing")
            if manifest.action is ActionType.PURGE:
                path, quarantined = store.purge_target(
                    manifest.source, manifest.device_id, manifest.approval_id, digest,
                )
                if (manifest.destination is not None or manifest.expires_at > now + timedelta(minutes=5)
                        or datetime.fromisoformat(quarantined) + timedelta(days=30) > now):
                    raise ValueError("purge_retention_or_scope_invalid")
                retained = _within(Path(path), (quarantine_root,))
                remove_retained(retained, manifest)
                moved = True
                # A bounded directory rescan distinguishes absence from a failed stat.
                for index, entry in enumerate(retained.parent.iterdir()):
                    if index >= 10000 or entry.name.casefold() == retained.name.casefold():
                        raise ValueError("inventory_mismatch")
                if not retained.parent.is_dir():
                    raise ValueError("inventory_mismatch")
                state, reason, inventory = "verified", "approved_purge_quarantine", "quarantine_absent"
            else:
                destination = execute(manifest, roots, quarantine_root)
                moved = True
                verified = (not Path(manifest.source).exists() and destination.is_file()
                            and _digest(destination) == digest)
                if not verified:
                    raise ValueError("inventory_mismatch")
                state = "verified"
                reason = "approved_" + manifest.action.value
                inventory = "source_absent_target_verified"
        except (ValueError, OSError) as error:
            state = "partial" if moved else "denied"
            reason = safe_reason(error) if isinstance(error, ValueError) else "filesystem_error"
            inventory = "unconfirmed" if moved else "unchanged"
        store.finish_file(key, state, reason, inventory, origin)
    receipt = store.file_receipt(key)
    fields = ("manifest_id", "device", "approval", "operation", "original", "target", "sha256")
    if not receipt or tuple(receipt[field] for field in fields) != identity:
        raise ValueError("manifest_replay_conflict")
    # A crash after claim cannot safely be retried as a new filesystem mutation.
    outcome = receipt["outcome"]
    if outcome == "pending":
        raise ValueError("manifest_reconciliation_required")
    return {"deviceId": manifest.device_id, "manifestId": key, "success": outcome == "verified",
            "detail": "inventory_unconfirmed" if outcome == "partial" else receipt["reason"]}

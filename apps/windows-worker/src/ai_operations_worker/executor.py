"""Reversible file executor with allowlisted roots and changed-file protection."""

from __future__ import annotations

import hashlib
import stat
from pathlib import Path

from .manifest import ActionManifest, ActionType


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

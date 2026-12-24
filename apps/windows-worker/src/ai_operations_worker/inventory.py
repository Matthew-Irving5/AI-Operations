"""Read-only allowlisted inventory with mandatory sensitive/excluded path filtering."""
from __future__ import annotations

import hashlib
import os
import stat
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

EXCLUDED_NAMES = frozenset({
    "node_modules", ".venv", "venv", ".ssh", ".aws", ".azure", ".gnupg", ".kube",
    "cache", "caches", "windows", "program files", "program files (x86)", "programdata",
    ".env", ".npmrc", ".netrc", "id_rsa", "id_ed25519", "$recycle.bin",
    "system volume information",
})
EXCLUDED_MARKERS = ("brightsg", "password", "credential", "browser", "secret")

@dataclass(frozen=True)
class InventoryItem:
    path_token: str
    filename: str
    size_bytes: int
    sha256: str | None
    modified_at: str

def is_excluded(path: Path) -> bool:
    parts = {part.lower() for part in path.parts}
    rendered = str(path).lower()
    return (
        bool(parts & EXCLUDED_NAMES)
        or any(part.startswith(".env.") for part in parts)
        or path.suffix.lower() in {".pem", ".key", ".pfx", ".p12"}
        or any(marker in rendered for marker in EXCLUDED_MARKERS)
    )


def is_reparse_point(info: os.stat_result) -> bool:
    """Windows junctions and other reparse points must never be traversed."""
    return stat.S_ISLNK(info.st_mode) or bool(
        getattr(info, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
    )


def has_reparse_component(path: Path) -> bool:
    absolute = path.absolute()
    return any(is_reparse_point(part.lstat()) for part in (*reversed(absolute.parents), absolute))

def validate_scan_roots(
    roots: tuple[Path, ...], approved_roots: tuple[Path, ...],
) -> tuple[Path, ...]:
    if any(is_excluded(root) or has_reparse_component(root) for root in roots):
        raise ValueError("scan_root_excluded_or_reparse")
    approved = tuple(root.resolve() for root in approved_roots)
    resolved = tuple(root.resolve() for root in roots)
    if any(not any(root.is_relative_to(allowed) for allowed in approved) for root in resolved):
        raise ValueError("scan_root_outside_approved_roots")
    if any(
        not any(root.is_relative_to(allowed) and not has_reparse_component(original)
                for original, allowed in zip(approved_roots, approved, strict=True))
        for root in resolved
    ):
        raise ValueError("scan_root_excluded_or_reparse")
    return resolved

def collect(roots: tuple[Path, ...], hash_max_bytes: int = 10_000_000) -> list[InventoryItem]:
    items: list[InventoryItem] = []
    seen: set[Path] = set()
    for root in roots:
        if is_excluded(root) or has_reparse_component(root):
            raise ValueError("scan_root_excluded_or_reparse")
        resolved = root.resolve()
        pending = [resolved]
        while pending:
            directory = pending.pop()
            if has_reparse_component(directory) or not directory.resolve().is_relative_to(resolved):
                continue
            for path in directory.iterdir():
                if path in seen or is_excluded(path):
                    continue
                seen.add(path)
                info = path.lstat()
                if is_reparse_point(info) or not path.resolve().is_relative_to(resolved):
                    continue
                if stat.S_ISDIR(info.st_mode):
                    pending.append(path)
                    continue
                if not stat.S_ISREG(info.st_mode):
                    continue
                digest = None
                if info.st_size <= hash_max_bytes:
                    descriptor = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
                    with os.fdopen(descriptor, "rb") as source:
                        opened = os.fstat(source.fileno())
                        if is_reparse_point(opened) or not os.path.samestat(info, opened):
                            raise ValueError("scan_file_changed")
                        digest = hashlib.file_digest(source, "sha256").hexdigest()
                items.append(InventoryItem(
                    hashlib.sha256(str(path).encode()).hexdigest(), path.name, info.st_size, digest,
                    datetime.fromtimestamp(info.st_mtime, UTC).isoformat(),
                ))
    return items

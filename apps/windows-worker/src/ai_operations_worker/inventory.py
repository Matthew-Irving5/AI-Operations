"""Read-only allowlisted inventory with mandatory sensitive/excluded path filtering."""
from __future__ import annotations

import hashlib
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

EXCLUDED_NAMES = frozenset({"node_modules", ".venv", "venv", ".ssh", "cache", "caches"})
EXCLUDED_MARKERS = ("brightsg", "password", "credential", "browser")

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
    return bool(parts & EXCLUDED_NAMES) or any(marker in rendered for marker in EXCLUDED_MARKERS)

def validate_scan_roots(
    roots: tuple[Path, ...], approved_roots: tuple[Path, ...],
) -> tuple[Path, ...]:
    approved = tuple(root.resolve() for root in approved_roots)
    resolved = tuple(root.resolve() for root in roots)
    if any(not any(root.is_relative_to(allowed) for allowed in approved) for root in resolved):
        raise ValueError("scan_root_outside_approved_roots")
    return resolved

def collect(roots: tuple[Path, ...], hash_max_bytes: int = 10_000_000) -> list[InventoryItem]:
    items: list[InventoryItem] = []
    for root in roots:
        resolved = root.resolve()
        for path in resolved.rglob("*"):
            if path.is_symlink() or not path.is_file() or is_excluded(path):
                continue
            stat = path.stat()
            digest = None
            if stat.st_size <= hash_max_bytes:
                with path.open("rb") as source:
                    digest = hashlib.file_digest(source, "sha256").hexdigest()
            items.append(InventoryItem(
                hashlib.sha256(str(path).encode()).hexdigest(), path.name, stat.st_size, digest,
                datetime.fromtimestamp(stat.st_mtime, UTC).isoformat(),
            ))
    return items

"""Validate the authenticated poll's bounded inventory task before filesystem access."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Literal
from uuid import UUID

from .protocol import INVENTORY_CAPABILITY, WORKER_VERSION

ScanScope = Literal["lightweight", "deep"]


@dataclass(frozen=True)
class ScanRequest:
    scan_id: str
    device_id: str
    protocol_version: str
    scope: ScanScope
    roots: tuple[Path, ...]


def parse_scan_request(
    value: object, *, device_id: str, capabilities: tuple[str, ...],
) -> ScanRequest:
    """Bind a poll task to the paired device and its locally advertised capability."""
    if INVENTORY_CAPABILITY not in capabilities:
        raise ValueError("scan_capability_required")
    if not isinstance(value, dict) or set(value) != {"id", "scan_kind", "approved_roots"}:
        raise TypeError("scan_task_invalid")
    scan_id, scope, roots = value["id"], value["scan_kind"], value["approved_roots"]
    if not isinstance(scan_id, str) or not isinstance(device_id, str):
        raise TypeError("scan_task_invalid")
    try:
        UUID(scan_id)
        UUID(device_id)
    except ValueError as error:
        raise ValueError("scan_identity_invalid") from error
    if scope not in ("lightweight", "deep"):
        raise ValueError("scan_scope_unsupported")
    if (
        not isinstance(roots, list) or not roots
        or any(not isinstance(root, str) or not root.strip() or ".." in Path(root).parts
               or not Path(root).is_absolute() for root in roots)
    ):
        raise ValueError("scan_roots_invalid")
    return ScanRequest(scan_id, device_id, WORKER_VERSION, scope, tuple(Path(root) for root in roots))

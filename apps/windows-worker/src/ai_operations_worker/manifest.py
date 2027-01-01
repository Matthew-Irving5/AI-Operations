"""Strict, signed manifest verification; arbitrary commands are intentionally impossible."""

from __future__ import annotations

import base64
import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum
from uuid import UUID

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey


class ActionType(StrEnum):
    PURGE = "purge_quarantine"
    MOVE = "move"
    RENAME = "rename"
    RESTORE = "restore"
    QUARANTINE = "quarantine"


@dataclass(frozen=True)
class FilePrecondition:
    sha256: str
    modified_at_ns: int


@dataclass(frozen=True)
class ActionManifest:
    manifest_id: str
    approval_id: str
    execution_id: str
    plan_id: str
    device_id: str
    expires_at: datetime
    action: ActionType
    source: str
    destination: str | None
    precondition: FilePrecondition

    @classmethod
    def from_payload(cls, payload: dict[str, object]) -> ActionManifest:
        try:
            fields = {"version", "manifest_id", "approval_id", "execution_id", "plan_id",
                      "device_id", "expires_at", "action", "source", "destination", "precondition"}
            purge = payload.get("action") == ActionType.PURGE.value
            if purge:
                fields = (fields - {"source", "destination"}) | {"quarantine_manifest_id"}
            if set(payload) != fields or type(payload["version"]) is not int or payload["version"] != 1:
                raise ValueError
            for name in fields - {"version", "precondition"}:
                value = payload[name]
                if not isinstance(value, str) or not value.strip() or chr(0) in value:
                    raise ValueError
                if name.endswith("_id") and str(UUID(value)) != value:
                    raise ValueError
            expiry = datetime.fromisoformat(str(payload["expires_at"]))
            pre = payload["precondition"]
            if expiry.tzinfo is None or not isinstance(pre, dict) or set(pre) != {"sha256", "modified_at_ns"}:
                raise ValueError
            digest, nanos = pre["sha256"], pre["modified_at_ns"]
            if not isinstance(digest, str) or not re.fullmatch("[a-f0-9]{64}", digest):
                raise ValueError
            if not isinstance(nanos, str) or not re.fullmatch("[0-9]{1,19}", nanos):
                raise ValueError
            return cls(
                manifest_id=str(payload["manifest_id"]), approval_id=str(payload["approval_id"]),
                execution_id=str(payload["execution_id"]), plan_id=str(payload["plan_id"]),
                device_id=str(payload["device_id"]), expires_at=expiry.astimezone(UTC),
                action=ActionType(str(payload["action"])),
                source=str(payload["quarantine_manifest_id" if purge else "source"]),
                destination=None if purge else str(payload["destination"]),
                precondition=FilePrecondition(digest, int(nanos)),
            )
        except (KeyError, TypeError, ValueError) as error:
            raise ValueError("manifest_invalid") from error


def verify_manifest(
    payload: dict[str, object], signature_b64: str, public_key_b64: str, device_id: str, now: datetime,
) -> ActionManifest:
    canonical = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    try:
        Ed25519PublicKey.from_public_bytes(base64.b64decode(public_key_b64)).verify(
            base64.b64decode(signature_b64, validate=True), canonical,
        )
    except (ValueError, InvalidSignature) as error:
        raise ValueError("manifest_signature_invalid") from error
    manifest = ActionManifest.from_payload(payload)
    if manifest.device_id != device_id:
        raise ValueError("manifest_device_mismatch")
    if manifest.expires_at <= now.astimezone(UTC):
        raise ValueError("manifest_expired")
    return manifest

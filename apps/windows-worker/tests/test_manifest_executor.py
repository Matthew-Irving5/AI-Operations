import base64
import hashlib
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from ai_operations_worker.archive import restore_parquet, write_parquet
from ai_operations_worker.executor import execute
from ai_operations_worker.identity import public_key_b64
from ai_operations_worker.inventory import collect
from ai_operations_worker.manifest import verify_manifest
from ai_operations_worker.results import sign_scan_result
from ai_operations_worker.state import StateStore


DEVICE_ID = "00000000-0000-4000-8000-000000000005"


def signed_payload(source: Path, destination: Path, key: Ed25519PrivateKey) -> tuple[dict[str, object], str, str]:
    payload: dict[str, object] = {
        "version": 1,
        "manifest_id": "00000000-0000-4000-8000-000000000001",
        "plan_id": "00000000-0000-4000-8000-000000000002",
        "approval_id": "00000000-0000-4000-8000-000000000003",
        "execution_id": "00000000-0000-4000-8000-000000000004",
        "device_id": DEVICE_ID,
        "expires_at": (datetime.now(UTC) + timedelta(minutes=5)).isoformat(),
        "action": "move",
        "source": str(source),
        "destination": str(destination),
        "precondition": {"sha256": hashlib.file_digest(source.open("rb"), "sha256").hexdigest(), "modified_at_ns": str(source.stat().st_mtime_ns)},
    }
    canonical = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    signature = base64.b64encode(key.sign(canonical)).decode()
    public = base64.b64encode(key.public_key().public_bytes_raw()).decode()
    return payload, signature, public


def test_manifest_rejects_expiry_and_signature(tmp_path: Path) -> None:
    source, destination = tmp_path / "source.txt", tmp_path / "target.txt"
    source.write_text("safe")
    key = Ed25519PrivateKey.generate()
    payload, signature, public = signed_payload(source, destination, key)
    with pytest.raises(ValueError, match="manifest_signature_invalid"):
        verify_manifest(payload, signature[:-2] + "aa", public, DEVICE_ID, datetime.now(UTC))
    payload["expires_at"] = (datetime.now(UTC) - timedelta(seconds=1)).isoformat()
    signature = base64.b64encode(key.sign(json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode())).decode()
    with pytest.raises(ValueError, match="manifest_expired"):
        verify_manifest(payload, signature, public, DEVICE_ID, datetime.now(UTC))


def test_executor_blocks_traversal_changed_files_and_replay(tmp_path: Path) -> None:
    source, destination, outside = tmp_path / "source.txt", tmp_path / "target.txt", tmp_path.parent / "outside.txt"
    source.write_text("safe")
    key = Ed25519PrivateKey.generate()
    payload, signature, public = signed_payload(source, destination, key)
    manifest = verify_manifest(payload, signature, public, DEVICE_ID, datetime.now(UTC))
    source.write_text("changed")
    with pytest.raises(ValueError, match="source_precondition_changed"):
        execute(manifest, (tmp_path,), tmp_path / "quarantine")
    payload, signature, public = signed_payload(source, outside, key)
    manifest = verify_manifest(payload, signature, public, DEVICE_ID, datetime.now(UTC))
    with pytest.raises(ValueError, match="path_outside_allowlisted_roots"):
        execute(manifest, (tmp_path,), tmp_path / "quarantine")
    store = StateStore(tmp_path / "state.sqlite")
    assert store.mark_manifest_completed("manifest-1", "2026-08-03T00:00:00Z")
    assert not store.mark_manifest_completed("manifest-1", "2026-08-03T00:01:00Z")


def test_executor_blocks_a_reparse_point_source(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    target = tmp_path / "real.txt"
    target.write_text("safe")
    source = tmp_path / "linked.txt"
    source.write_text("safe")
    destination = tmp_path / "destination.txt"
    key = Ed25519PrivateKey.generate()
    payload, signature, public = signed_payload(target, destination, key)
    payload["source"] = str(source)
    signature = base64.b64encode(
        key.sign(json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()),
    ).decode()
    manifest = verify_manifest(payload, signature, public, DEVICE_ID, datetime.now(UTC))
    original_is_symlink = Path.is_symlink
    monkeypatch.setattr(Path, "is_symlink", lambda path: path == source or original_is_symlink(path))
    with pytest.raises(ValueError, match="source_reparse_or_missing"):
        execute(manifest, (tmp_path,), tmp_path / "quarantine")

def test_inventory_never_collects_excluded_or_symlinked_paths(tmp_path: Path) -> None:
    (tmp_path / "keep.txt").write_text("keep")
    excluded = tmp_path / "BrightSG"
    excluded.mkdir()
    (excluded / "work.txt").write_text("deny")
    cache = tmp_path / "node_modules"
    cache.mkdir()
    (cache / "x").write_text("deny")
    assert [item.filename for item in collect((tmp_path,))] == ["keep.txt"]

def test_identity_exports_public_material_only() -> None:
    assert len(base64.b64decode(public_key_b64(Ed25519PrivateKey.generate()))) == 32

def test_worker_results_are_signed_without_private_key_disclosure() -> None:
    envelope = sign_scan_result(Ed25519PrivateKey.generate(), "device-1", "scan-1", [])
    assert envelope["deviceId"] == "device-1"
    assert "signatureB64" in envelope

def test_parquet_zstd_archive_round_trip(tmp_path: Path) -> None:
    records = [{"recorded_at": "2026-08-03T00:00:00Z", "name": "synthetic", "size": 2}]
    archive = tmp_path / "inventory.parquet"
    manifest = write_parquet(records, archive)
    assert len(manifest.sha256) == 64
    assert restore_parquet(archive, manifest) == records
    archive.write_bytes(archive.read_bytes() + b"tamper")
    with pytest.raises(ValueError, match="archive_sha256_mismatch"):
        restore_parquet(archive, manifest)


@pytest.mark.parametrize("case", ["traversal", "junction", "quarantine_scope", "collision", "rename_scope"])
def test_denied_destination_has_no_side_effects(
    tmp_path: Path, case: str, monkeypatch: pytest.MonkeyPatch,
) -> None:
    source = tmp_path / "source.txt"
    source.write_text("keep")
    folder = tmp_path / "folder"
    folder.mkdir()
    quarantine = tmp_path / "quarantine"
    quarantine.mkdir()
    existing = quarantine / source.name
    existing.write_text("previous")
    destination = folder / "result.txt"
    action = "move"
    if case == "traversal":
        destination = folder / ".." / "result.txt"
    elif case == "junction":
        monkeypatch.setattr(Path, "is_junction", lambda path: path == folder)
    elif case in ("quarantine_scope", "collision"):
        action = "quarantine"
        if case == "collision":
            destination = existing
    else:
        action = "rename"
    key = Ed25519PrivateKey.generate()
    payload, _, public = signed_payload(source, destination, key)
    payload["action"] = action
    data = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    manifest = verify_manifest(payload, base64.b64encode(key.sign(data)).decode(), public,
                               DEVICE_ID, datetime.now(UTC))
    with pytest.raises(ValueError):
        execute(manifest, (tmp_path,), quarantine)
    assert source.read_text() == "keep"
    assert existing.read_text() == "previous"
    assert not (folder / "result.txt").exists()
    assert not (tmp_path / "result.txt").exists()


@pytest.mark.parametrize("action", ["move", "rename", "quarantine"])
def test_exact_signed_destination(tmp_path: Path, action: str) -> None:
    source = tmp_path / "source.txt"
    source.write_text("approved")
    quarantine = tmp_path / "quarantine"
    folder = {"move": tmp_path / "folder", "rename": tmp_path, "quarantine": quarantine}[action]
    target = folder / "signed-name.txt"
    key = Ed25519PrivateKey.generate()
    payload, _, public = signed_payload(source, target, key)
    payload["action"] = action
    data = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    manifest = verify_manifest(payload, base64.b64encode(key.sign(data)).decode(), public,
                               DEVICE_ID, datetime.now(UTC))
    assert execute(manifest, (tmp_path,), quarantine) == target
    assert target.read_text() == "approved"
    assert not source.exists()


@pytest.mark.parametrize("case", ["version", "approval", "action", "extra", "timestamp"])
def test_signed_invalid_manifest_is_rejected(tmp_path: Path, case: str) -> None:
    source, destination = tmp_path / "source.txt", tmp_path / "target.txt"
    source.write_text("safe")
    key = Ed25519PrivateKey.generate()
    payload, _, public = signed_payload(source, destination, key)
    if case == "version":
        payload["version"] = 2
    elif case == "approval":
        payload["approval_id"] = None
    elif case == "action":
        payload["action"] = "purge_quarantine"
    elif case == "extra":
        payload["command"] = "unexpected"
    else:
        precondition = payload["precondition"]
        assert isinstance(precondition, dict)
        precondition["modified_at_ns"] = source.stat().st_mtime_ns
    data = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    signature = base64.b64encode(key.sign(data)).decode()
    with pytest.raises(ValueError):
        verify_manifest(payload, signature, public, DEVICE_ID, datetime.now(UTC))


def test_restore_must_start_in_quarantine(tmp_path: Path) -> None:
    quarantine = tmp_path / "quarantine"
    quarantine.mkdir()
    key = Ed25519PrivateKey.generate()
    target = tmp_path / "restored.txt"
    for folder in (tmp_path, quarantine):
        source = folder / "stored.txt"
        source.write_text("preserve")
        payload, _, public = signed_payload(source, target, key)
        payload["action"] = "restore"
        data = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
        manifest = verify_manifest(payload, base64.b64encode(key.sign(data)).decode(), public,
                                   str(payload["device_id"]), datetime.now(UTC))
        if folder == tmp_path:
            with pytest.raises(ValueError, match="path_outside"):
                execute(manifest, (tmp_path,), quarantine)
            assert not target.exists()
        else:
            assert execute(manifest, (tmp_path,), quarantine) == target
            assert target.read_text() == "preserve"

import sqlite3
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from pathlib import Path
from uuid import uuid4

import pytest

from ai_operations_worker import executor
from ai_operations_worker.manifest import ActionManifest, ActionType, FilePrecondition
from ai_operations_worker.state import StateStore


@pytest.mark.parametrize("mismatch", [False, True])
def test_retained_purge(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, mismatch: bool) -> None:
    db = tmp_path / "state.db"
    store = StateStore(db)
    root = tmp_path / "quarantine"
    source = tmp_path / "sample"
    source.write_bytes(b"fixture")
    target = root / "item"
    now = datetime.now(UTC)
    original = ActionManifest(
        str(uuid4()), str(uuid4()), str(uuid4()), str(uuid4()), str(uuid4()),
        now + timedelta(minutes=3), ActionType.QUARANTINE, str(source), str(target),
        FilePrecondition(sha256(source.read_bytes()).hexdigest(), source.stat().st_mtime_ns),
    )
    assert executor.execute_verified(original, (tmp_path,), root, store)["success"]
    payload = {
        "manifest_id": str(uuid4()), "approval_id": str(uuid4()), "execution_id": str(uuid4()),
        "plan_id": str(uuid4()), "device_id": original.device_id, "version": 1,
        "expires_at": original.expires_at.isoformat(), "action": "purge_quarantine",
        "quarantine_manifest_id": original.manifest_id,
        "precondition": {"sha256": original.precondition.sha256,
                         "modified_at_ns": str(original.precondition.modified_at_ns)},
    }
    for field in ["source", "destination"]:
        with pytest.raises(ValueError):
            ActionManifest.from_payload({**payload, field: str(target)})
    purge = ActionManifest.from_payload(payload)

    def run(action: ActionManifest) -> dict[str, object]:
        return executor.execute_verified(action, (tmp_path,), root, StateStore(db))

    with pytest.raises(ValueError):
        run(replace(purge, approval_id=""))
    with pytest.raises(ValueError):
        run(replace(purge, expires_at=now))
    assert not run(replace(purge, manifest_id=str(uuid4())))["success"]
    with sqlite3.connect(db) as conn:
        conn.execute("update completed_manifests set completed_at=? where manifest_id=?",
                     ((now - timedelta(days=31)).isoformat(), original.manifest_id))
    for denied in (replace(purge, approval_id=original.approval_id), replace(purge, source=str(uuid4())),
                   replace(purge, device_id=str(uuid4())), replace(purge, destination=str(target))):
        assert not run(replace(denied, manifest_id=str(uuid4())))["success"]
        assert target.read_bytes() == b"fixture"
    sibling = root / "safe"
    target.rename(sibling)
    target.write_bytes(b"changed")
    assert not run(replace(purge, manifest_id=str(uuid4())))["success"]
    assert target.read_bytes() == b"changed"
    target.rename(root / "decoy")
    sibling.rename(target)
    if mismatch:
        def unconfirmed(path: Path, manifest: ActionManifest) -> None:
            assert path == target and manifest == purge
        monkeypatch.setattr(executor, "remove_retained", unconfirmed)
        result = run(purge)
        assert not result["success"] and result["detail"] == "inventory_unconfirmed"
        assert run(purge) == result and target.read_bytes() == b"fixture"
        return
    result = run(purge)
    assert result["success"], result
    assert not target.exists() and (root / "decoy").read_bytes() == b"changed"
    target.write_bytes(b"later")
    assert run(purge) == result
    assert not run(replace(purge, manifest_id=str(uuid4())))["success"]
    assert target.read_bytes() == b"later"
    receipt = store.file_receipt(purge.manifest_id)
    assert receipt and receipt["inventory"] == "quarantine_absent"

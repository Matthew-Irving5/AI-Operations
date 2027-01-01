from dataclasses import replace
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from pathlib import Path
from uuid import uuid4

import pytest

from ai_operations_worker import executor
from ai_operations_worker.manifest import ActionManifest, ActionType, FilePrecondition
from ai_operations_worker.state import StateStore


def approved(source: Path, target: Path, operation: ActionType) -> ActionManifest:
    return ActionManifest(
        str(uuid4()), str(uuid4()), str(uuid4()), str(uuid4()), "device",
        datetime.now(UTC) + timedelta(minutes=1), operation, str(source), str(target),
        FilePrecondition(sha256(source.read_bytes()).hexdigest(), source.stat().st_mtime_ns),
    )


def test_receipts_survive_restart_and_only_exact_restore_is_permitted(tmp_path: Path) -> None:
    db = tmp_path / "state.sqlite"
    source = tmp_path / "document.txt"
    source.write_bytes(b"preserve")
    quarantine = tmp_path / "quarantine"
    target = quarantine / "stored.txt"
    action = approved(source, target, ActionType.QUARANTINE)
    result = executor.execute_verified(action, (tmp_path,), quarantine, StateStore(db))
    assert result["success"] and str(tmp_path) not in str(result)
    store = StateStore(db)
    assert executor.execute_verified(action, (tmp_path,), quarantine, store) == result
    receipt = store.file_receipt(action.manifest_id)
    assert receipt and receipt["original"] == str(source) and receipt["target"] == str(target)
    assert receipt["reason"] == "approved_quarantine" and receipt["restored_by"] is None
    assert receipt["sha256"] == sha256(b"preserve").hexdigest()
    assert receipt["inventory"] == "source_absent_target_verified"
    with pytest.raises(ValueError, match="replay_conflict"):
        executor.execute_verified(replace(action, destination=str(source)), (tmp_path,), quarantine, store)
    for restore in (
        approved(target, tmp_path / "elsewhere", ActionType.RESTORE),
        replace(approved(target, source, ActionType.RESTORE), approval_id=action.approval_id),
    ):
        assert not executor.execute_verified(restore, (tmp_path,), quarantine, store)["success"]
    source.write_bytes(b"collision")
    collision = approved(target, source, ActionType.RESTORE)
    assert not executor.execute_verified(collision, (tmp_path,), quarantine, store)["success"]
    assert source.read_bytes() == b"collision"
    source.rename(tmp_path / "preserved.txt")
    restore = approved(target, source, ActionType.RESTORE)
    assert executor.execute_verified(restore, (tmp_path,), quarantine, store)["success"]
    assert source.read_bytes() == b"preserve" and not target.exists()
    restored = store.file_receipt(action.manifest_id)
    assert restored and restored["restored_by"] == restore.manifest_id


def test_changed_quarantine_bytes_cannot_be_restored(tmp_path: Path) -> None:
    store = StateStore(tmp_path / "state.sqlite")
    source = tmp_path / "item"
    source.write_bytes(b"original")
    target = tmp_path / "hold" / "item"
    action = approved(source, target, ActionType.QUARANTINE)
    executor.execute_verified(action, (tmp_path,), target.parent, store)
    target.write_bytes(b"changed")
    restore = approved(target, source, ActionType.RESTORE)
    assert not executor.execute_verified(restore, (tmp_path,), target.parent, store)["success"]
    assert not source.exists() and target.read_bytes() == b"changed"


def test_partial_readback_never_repeats_move(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = StateStore(tmp_path / "state.sqlite")
    source = tmp_path / "item"
    source.write_bytes(b"approved")
    target = tmp_path / "renamed"
    action = approved(source, target, ActionType.RENAME)
    real = executor._digest

    def unavailable(path: Path) -> str:
        if path == target:
            raise OSError("sensitive")
        return real(path)

    monkeypatch.setattr(executor, "_digest", unavailable)
    result = executor.execute_verified(action, (tmp_path,), tmp_path / "hold", store)
    assert not result["success"] and result["detail"] == "inventory_unconfirmed"
    assert target.read_bytes() == b"approved" and not source.exists()
    assert executor.execute_verified(action, (tmp_path,), tmp_path / "hold", store) == result
    receipt = store.file_receipt(action.manifest_id)
    assert receipt and receipt["outcome"] == "partial" and receipt["inventory"] == "unconfirmed"

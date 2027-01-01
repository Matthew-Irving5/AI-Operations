"""Durable, local-only worker state. No local listener is ever created."""

from __future__ import annotations

import json
import sqlite3
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class WorkerState:
    device_id: str
    cursor: str | None


class StateStore:
    def __init__(self, database_path: Path) -> None:
        self._connection = sqlite3.connect(database_path)
        self._connection.execute(
            "create table if not exists worker_state (key text primary key, value text not null)",
        )
        self._connection.execute(
            "create table if not exists completed_manifests (manifest_id text primary key, completed_at text not null)",
        )
        self._connection.execute(
            "create table if not exists pending_results (id integer primary key autoincrement, payload text not null)",
        )
        self._connection.execute(
            "create table if not exists file_receipts (manifest_id text primary key, "
            "device text, approval text, operation text, original text, target text, "
            "sha256 text, outcome text, reason text, restored_by text, inventory text)"
        )
        self._connection.execute(
            "create table if not exists purged_items (origin text primary key, receipt text unique not null)"
        )
        self._connection.commit()

    def get(self, key: str) -> str | None:
        row = self._connection.execute("select value from worker_state where key = ?", (key,)).fetchone()
        return row[0] if row else None

    def set(self, key: str, value: str) -> None:
        self._connection.execute(
            "insert into worker_state(key, value) values (?, ?) on conflict(key) do update set value = excluded.value",
            (key, value),
        )
        self._connection.commit()

    def mark_manifest_completed(self, manifest_id: str, completed_at: str) -> bool:
        try:
            self._connection.execute(
                "insert into completed_manifests(manifest_id, completed_at) values (?, ?)",
                (manifest_id, completed_at),
            )
            self._connection.commit()
        except sqlite3.IntegrityError:
            return False
        return True

    def queue_result(self, payload: dict[str, object]) -> None:
        self._connection.execute(
            "insert into pending_results(payload) values (?)",
            (json.dumps(payload, separators=(",", ":")),),
        )
        self._connection.commit()

    def pending_results(self) -> list[tuple[int, dict[str, object]]]:
        rows = self._connection.execute(
            "select id, payload from pending_results order by id",
        ).fetchall()
        return [(int(row[0]), json.loads(row[1])) for row in rows]

    def delete_result(self, result_id: int) -> None:
        self._connection.execute("delete from pending_results where id = ?", (result_id,))
        self._connection.commit()

    def file_receipt(self, manifest_id: str) -> dict[str, str | None] | None:
        cursor = self._connection.execute(
            "select * from file_receipts where manifest_id=?", (manifest_id,),
        )
        row = cursor.fetchone()
        return dict(zip((c[0] for c in cursor.description), row, strict=True)) if row else None

    def claim_file(self, identity: tuple[str, ...], timestamp: str) -> bool:
        with self._connection:
            claimed = self._connection.execute(
                "insert or ignore into completed_manifests values (?, ?)", (identity[0], timestamp),
            )
            if not claimed.rowcount:
                return False
            self._connection.execute(
                "insert into file_receipts values (?,?,?,?,?,?,?,'pending','claimed',null,null)",
                identity,
            )
        return True

    def purge_target(self, origin: str, device: str, approval: str, digest: str) -> tuple[str, str]:
        row = self._connection.execute(
            "select f.target,c.completed_at from file_receipts f join completed_manifests c "
            "on c.manifest_id=f.manifest_id where f.manifest_id=? and f.device=? and f.approval<>? "
            "and f.sha256=? and f.operation='quarantine' and f.outcome='verified' "
            "and f.restored_by is null and not exists(select 1 from purged_items where origin=f.manifest_id)",
            (origin, device, approval, digest),
        ).fetchone()
        if not row:
            raise ValueError("purge_receipt_missing")
        return str(row[0]), str(row[1])

    def quarantine_origin(self, device: str, source: str, target: str, digest: str,
                          approval: str) -> str | None:
        row = self._connection.execute(
            "select manifest_id from file_receipts where device=? and operation='quarantine' "
            "and target=? and original=? and sha256=? and outcome='verified' "
            "and manifest_id not in (select origin from purged_items) "
            "and restored_by is null and approval<>? order by rowid desc limit 1",
            (device, source, target, digest, approval),
        ).fetchone()
        return str(row[0]) if row else None

    def finish_file(self, manifest_id: str, outcome: str, reason: str, inventory: str,
                    original_id: str | None) -> None:
        with self._connection:
            changed = self._connection.execute(
                "update file_receipts set outcome=?, reason=?, inventory=? "
                "where manifest_id=? and outcome='pending'",
                (outcome, reason, inventory, manifest_id),
            )
            if changed.rowcount and outcome in ("verified", "partial"):
                self._connection.execute(
                    "insert into purged_items select original,manifest_id from file_receipts "
                    "where manifest_id=? and operation='purge_quarantine'", (manifest_id,),
                )
            if changed.rowcount and original_id and outcome == "verified":
                self._connection.execute(
                    "update file_receipts set restored_by=? where manifest_id=? and restored_by is null",
                    (manifest_id, original_id),
                )

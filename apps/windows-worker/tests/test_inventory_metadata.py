import hashlib
import os
from pathlib import Path

from ai_operations_worker.inventory import collect


def test_inventory_returns_only_metadata_with_utc_modified_time(tmp_path: Path) -> None:
    file = tmp_path / "example.txt"
    file.write_bytes(b"synthetic")
    os.utime(file, (1_796_126_400, 1_796_126_400))
    [item] = collect((tmp_path,))
    assert item.filename == "example.txt"
    assert item.size_bytes == 9
    assert item.sha256 == hashlib.sha256(b"synthetic").hexdigest()
    assert item.modified_at == "2026-12-01T12:00:00+00:00"
    assert not hasattr(item, "content")

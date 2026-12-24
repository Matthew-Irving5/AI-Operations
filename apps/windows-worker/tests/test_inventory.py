import stat
from pathlib import Path
from types import SimpleNamespace

import pytest

from ai_operations_worker.inventory import (
    ScanExclusions,
    collect,
    is_reparse_point,
    validate_scan_roots,
)


def test_scan_roots_are_confined_to_approved_directory(tmp_path: Path) -> None:
    approved = tmp_path / "approved"
    child = approved / "child"
    sibling = tmp_path / "approved-other"
    child.mkdir(parents=True)
    sibling.mkdir()

    assert validate_scan_roots((child,), (approved,)) == (child.resolve(),)
    for outside in (sibling, approved / ".." / "approved-other"):
        with pytest.raises(ValueError, match="scan_root_outside_approved_roots"):
            validate_scan_roots((child, outside), (approved,))


def test_inventory_skips_junctions_and_sensitive_paths(tmp_path: Path, monkeypatch) -> None:
    root = tmp_path / "approved"
    root.mkdir()
    junction = root / "junction"
    junction.mkdir()
    (junction / "outside.txt").write_text("synthetic")
    for name in ("Windows", ".ssh", "node_modules"):
        directory = root / name
        directory.mkdir()
        (directory / "excluded.txt").write_text("synthetic")
    (root / ".env.local").write_text("synthetic")
    (root / "private.pem").write_text("synthetic")
    (root / "keep.txt").write_text("synthetic")
    original_lstat = Path.lstat

    def lstat(path: Path):
        if path == junction:
            return SimpleNamespace(st_mode=stat.S_IFDIR, st_file_attributes=0x400)
        return original_lstat(path)

    monkeypatch.setattr(Path, "lstat", lstat)
    assert is_reparse_point(lstat(junction))
    assert [item.filename for item in collect((root,))] == ["keep.txt"]
    with pytest.raises(ValueError, match="scan_root_excluded_or_reparse"):
        validate_scan_roots((junction,), (root,))
    with pytest.raises(ValueError, match="scan_root_excluded_or_reparse"):
        validate_scan_roots((root / "Windows",), (root,))


def test_requested_exclusions_cannot_remove_mandatory_policy(tmp_path: Path) -> None:
    for name in ("keep.txt", "private.pem", ".env.local", "extra.txt"):
        (tmp_path / name).write_text("synthetic")
    assert {item.filename for item in collect((tmp_path,), exclusions=ScanExclusions())} == {
        "keep.txt", "extra.txt",
    }
    policy = ScanExclusions(names=frozenset({"EXTRA.TXT"}))
    assert [item.filename for item in collect((tmp_path,), exclusions=policy)] == ["keep.txt"]

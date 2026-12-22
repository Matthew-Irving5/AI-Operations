from pathlib import Path

import pytest

from ai_operations_worker.inventory import validate_scan_roots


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

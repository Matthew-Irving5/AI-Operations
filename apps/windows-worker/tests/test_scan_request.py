from pathlib import Path
from unittest.mock import Mock

import pytest

from ai_operations_worker.client import ControlPlaneClient
from ai_operations_worker.inventory import MANDATORY_EXCLUSIONS
from ai_operations_worker.protocol import INVENTORY_CAPABILITY, WORKER_VERSION
from ai_operations_worker.scan_request import parse_scan_request

DEVICE = "cc32e836-bc4f-4f65-b35c-14be094189f4"
SCAN = "da5289af-dffe-4b50-8d88-fc94178f7e1a"


def test_scan_request_binds_local_identity_version_and_scope(tmp_path: Path) -> None:
    task = {"id": SCAN, "scan_kind": "lightweight", "approved_roots": [str(tmp_path)]}
    request = parse_scan_request(task, device_id=DEVICE, capabilities=(INVENTORY_CAPABILITY,))
    assert request.scan_id == SCAN
    assert request.device_id == DEVICE
    assert request.protocol_version == WORKER_VERSION
    assert request.scope == "lightweight"
    assert request.roots == (tmp_path,)
    assert request.exclusions == MANDATORY_EXCLUSIONS


def test_scan_request_rejects_unsupported_capability_and_scope(tmp_path: Path) -> None:
    task = {"id": SCAN, "scan_kind": "deep", "approved_roots": [str(tmp_path)]}
    with pytest.raises(ValueError, match="scan_capability_required"):
        parse_scan_request(task, device_id=DEVICE, capabilities=())
    with pytest.raises(ValueError, match="scan_scope_unsupported"):
        parse_scan_request({**task, "scan_kind": "execute"}, device_id=DEVICE,
                           capabilities=(INVENTORY_CAPABILITY,))
    with pytest.raises(ValueError, match="scan_identity_invalid"):
        parse_scan_request(task, device_id="invalid", capabilities=(INVENTORY_CAPABILITY,))


def test_scan_request_rejects_unbounded_or_unexpected_tasks(tmp_path: Path) -> None:
    task = {"id": SCAN, "scan_kind": "deep", "approved_roots": [str(tmp_path)]}
    for roots in ([], [""], ["relative"], [str(tmp_path / ".." / "outside")], [None]):
        with pytest.raises(ValueError, match="scan_roots_invalid"):
            parse_scan_request({**task, "approved_roots": roots}, device_id=DEVICE,
                               capabilities=(INVENTORY_CAPABILITY,))
    with pytest.raises(TypeError, match="scan_task_invalid"):
        parse_scan_request({**task, "command": "unexpected"}, device_id=DEVICE,
                           capabilities=(INVENTORY_CAPABILITY,))


def test_worker_rejects_unknown_scan_scope_before_collection(tmp_path: Path, monkeypatch) -> None:
    client = ControlPlaneClient.__new__(ControlPlaneClient)
    client.mode = "active"
    client.config = Mock(device_id=DEVICE, manifest_public_key_b64="", allowed_roots=(tmp_path,))
    monkeypatch.setattr(client, "send_queued_results", lambda: None)
    monkeypatch.setattr(client, "poll", lambda: {
        "scan": {"id": SCAN, "scan_kind": "execute", "approved_roots": [str(tmp_path)]},
    })
    collect = Mock()
    monkeypatch.setattr("ai_operations_worker.client.collect", collect)
    with pytest.raises(ValueError, match="scan_scope_unsupported"):
        client.run_once()
    collect.assert_not_called()


def test_scan_context_binds_workflow_and_device_without_requiring_legacy_fields(tmp_path: Path) -> None:
    task = {"id": SCAN, "scan_kind": "deep", "approved_roots": [str(tmp_path)]}
    context = {
        "version": 1, "deviceId": DEVICE, "scanId": SCAN,
        "runId": "52f1a55e-67bc-44e2-8cfe-779343c17002",
        "correlationId": "11c0d04b-9514-4ad8-983f-aaf4c21f32f2",
    }
    capabilities = (INVENTORY_CAPABILITY,)
    legacy = parse_scan_request(task, device_id=DEVICE, capabilities=capabilities)
    assert legacy.run_id is None and legacy.correlation_id is None
    request = parse_scan_request(task, device_id=DEVICE, capabilities=capabilities, context=context)
    assert request.run_id == context["runId"]
    assert request.correlation_id == context["correlationId"]
    for patch in ({"version": 2}, {"version": True}, {"deviceId": SCAN},
                  {"scanId": DEVICE}, {"correlationId": "invalid"}):
        with pytest.raises(ValueError, match="scan_context_invalid"):
            parse_scan_request(task, device_id=DEVICE, capabilities=capabilities,
                               context={**context, **patch})

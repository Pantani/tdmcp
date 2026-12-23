"""Unit tests for the tdmcp bridge HTTP router.

The bridge normally runs inside TouchDesigner, where `td`, `op`, `app` and the
operator classes are injected globals. To exercise the router's pure logic —
auth, the arbitrary-code gate, request parsing, path decoding and route
dispatch — off-TD, we install a stub `td` module before importing the package
and replace the service layer with recorders for dispatch assertions.

Run from the repo root: `python3 -m unittest discover -s td/tests`
(or `npm run test:bridge`). No third-party dependencies — stdlib only.
"""

import json
import os
import sys
import time
import types
import unittest
from unittest import mock

# --- Make the bridge importable without TouchDesigner --------------------------
_HERE = os.path.dirname(os.path.abspath(__file__))
_MODULES = os.path.abspath(os.path.join(_HERE, "..", "modules"))
if _MODULES not in sys.path:
    sys.path.insert(0, _MODULES)

# `mcp.services.*` bind `op/app/project` from `td` at import time; a stub suffices.
_td_stub = types.ModuleType("td")
_td_stub.op = mock.MagicMock(name="op")
_td_stub.app = mock.MagicMock(name="app")
_td_stub.project = mock.MagicMock(name="project")
sys.modules.setdefault("td", _td_stub)

from mcp.controllers import api_controller as ac  # noqa: E402


def _clear_exec_env():
    os.environ.pop("TDMCP_BRIDGE_ALLOW_EXEC", None)


def _clear_token_env():
    os.environ.pop("TDMCP_BRIDGE_TOKEN", None)


class AuthTests(unittest.TestCase):
    def tearDown(self):
        _clear_token_env()

    def test_no_token_means_auth_off(self):
        _clear_token_env()
        # Should not raise even with no Authorization header.
        ac._check_auth({"method": "GET"})

    def test_valid_bearer_token_passes(self):
        os.environ["TDMCP_BRIDGE_TOKEN"] = "s3cret"
        ac._check_auth({"Authorization": "Bearer s3cret"})

    def test_invalid_token_raises(self):
        os.environ["TDMCP_BRIDGE_TOKEN"] = "s3cret"
        with self.assertRaises(PermissionError):
            ac._check_auth({"Authorization": "Bearer wrong"})

    def test_missing_header_raises_when_token_required(self):
        os.environ["TDMCP_BRIDGE_TOKEN"] = "s3cret"
        with self.assertRaises(PermissionError):
            ac._check_auth({"method": "GET"})

    def test_header_lookup_is_case_insensitive_and_nested(self):
        os.environ["TDMCP_BRIDGE_TOKEN"] = "s3cret"
        # Header nested under a 'headers' dict with odd casing — must still match.
        ac._check_auth({"headers": {"authorization": "Bearer s3cret"}})


class ExecGateTests(unittest.TestCase):
    def tearDown(self):
        _clear_exec_env()
        _clear_token_env()

    def test_disabled_by_default_without_token_or_explicit_opt_in(self):
        _clear_exec_env()
        _clear_token_env()
        self.assertFalse(ac._exec_allowed())

    def test_token_does_not_enable_exec_without_explicit_opt_in(self):
        _clear_exec_env()
        os.environ["TDMCP_BRIDGE_TOKEN"] = "s3cret"
        self.assertFalse(ac._exec_allowed())

    def test_disabled_values(self):
        for value in ("0", "false", "FALSE", "no", "off", " Off ", "", "anything"):
            os.environ["TDMCP_BRIDGE_ALLOW_EXEC"] = value
            self.assertFalse(ac._exec_allowed(), value)

    def test_enabled_values(self):
        for value in ("1", "true", "yes", "on", " On "):
            os.environ["TDMCP_BRIDGE_ALLOW_EXEC"] = value
            self.assertTrue(ac._exec_allowed(), value)

    def test_route_blocks_exec_when_disabled(self):
        os.environ["TDMCP_BRIDGE_ALLOW_EXEC"] = "0"
        with self.assertRaises(PermissionError):
            ac._route("POST", "/api/exec", {}, {"script": "print(1)"})

    def test_route_blocks_node_method_when_disabled(self):
        os.environ["TDMCP_BRIDGE_ALLOW_EXEC"] = "0"
        with self.assertRaises(PermissionError):
            ac._route("POST", "/api/nodes/project1/geo1/method", {}, {"method": "cook"})


def _clear_quarantine_env():
    os.environ.pop("TDMCP_PROJECT_RAG_QUARANTINE", None)


class QuarantineLoadGateTests(unittest.TestCase):
    """`POST /api/project/load` is default-DENY: opening a .toe/.tox replaces the
    running project, so only a bridge explicitly marked as a throwaway quarantine
    instance (TDMCP_PROJECT_RAG_QUARANTINE) may honor it — regardless of
    TDMCP_BRIDGE_ALLOW_EXEC."""

    def setUp(self):
        _clear_quarantine_env()

    def tearDown(self):
        _clear_quarantine_env()

    def test_disabled_by_default(self):
        self.assertFalse(ac._quarantine_load_enabled())

    def test_enabled_values(self):
        for value in ("1", "true", "YES", "on", " On "):
            os.environ["TDMCP_PROJECT_RAG_QUARANTINE"] = value
            self.assertTrue(ac._quarantine_load_enabled(), value)

    def test_disabled_values(self):
        for value in ("0", "false", "no", "off", "", "maybe"):
            os.environ["TDMCP_PROJECT_RAG_QUARANTINE"] = value
            self.assertFalse(ac._quarantine_load_enabled(), value)

    def test_route_blocks_load_when_not_quarantine(self):
        # Even with exec enabled, a non-quarantine bridge refuses the load route.
        with self.assertRaises(PermissionError):
            ac._route("POST", "/api/project/load", {}, {"path": "/x.toe"})

    def test_route_dispatches_load_when_quarantine(self):
        os.environ["TDMCP_PROJECT_RAG_QUARANTINE"] = "1"
        saved = ac.project_load_service
        ac.project_load_service = mock.MagicMock(name="project_load_service")
        try:
            ac._route(
                "POST", "/api/project/load", {}, {"path": "/x.toe", "timeout_ms": 5000}
            )
            ac.project_load_service.load.assert_called_once_with("/x.toe", 5000)
        finally:
            ac.project_load_service = saved


class RoutingTests(unittest.TestCase):
    """Dispatch logic, with the service layer swapped for recorders."""

    def setUp(self):
        _clear_exec_env()
        self._saved = {
            "api": ac.api_service,
            "batch": ac.batch_service,
            "analysis": ac.analysis_service,
            "annotation": ac.annotation_service,
            "annotation_layout": ac.annotation_layout_service,
            "preview": ac.preview_service,
            "editor": ac.editor_service,
            "editor_insert": ac.editor_insert_service,
            "search": ac.search_service,
            "parameter_search": ac.parameter_search_service,
            "code_search": ac.code_search_service,
            "tox_export": ac.tox_export_service,
            "tox_roundtrip": ac.tox_roundtrip_service,
            "package_namespace": ac.package_namespace_service,
            "custom_params": ac.custom_params_service,
        }
        self._saved["watch"] = ac.watch_service
        ac.api_service = mock.MagicMock(name="api_service")
        ac.batch_service = mock.MagicMock(name="batch_service")
        ac.analysis_service = mock.MagicMock(name="analysis_service")
        ac.annotation_service = mock.MagicMock(name="annotation_service")
        ac.annotation_layout_service = mock.MagicMock(name="annotation_layout_service")
        ac.preview_service = mock.MagicMock(name="preview_service")
        ac.editor_service = mock.MagicMock(name="editor_service")
        ac.editor_insert_service = mock.MagicMock(name="editor_insert_service")
        ac.search_service = mock.MagicMock(name="search_service")
        ac.parameter_search_service = mock.MagicMock(name="parameter_search_service")
        ac.code_search_service = mock.MagicMock(name="code_search_service")
        ac.tox_export_service = mock.MagicMock(name="tox_export_service")
        ac.tox_roundtrip_service = mock.MagicMock(name="tox_roundtrip_service")
        ac.package_namespace_service = mock.MagicMock(name="package_namespace_service")
        ac.custom_params_service = mock.MagicMock(name="custom_params_service")
        ac.watch_service = mock.MagicMock(name="watch_service")

    def tearDown(self):
        ac.api_service = self._saved["api"]
        ac.batch_service = self._saved["batch"]
        ac.analysis_service = self._saved["analysis"]
        ac.annotation_service = self._saved["annotation"]
        ac.annotation_layout_service = self._saved["annotation_layout"]
        ac.preview_service = self._saved["preview"]
        ac.editor_service = self._saved["editor"]
        ac.editor_insert_service = self._saved["editor_insert"]
        ac.search_service = self._saved["search"]
        ac.parameter_search_service = self._saved["parameter_search"]
        ac.code_search_service = self._saved["code_search"]
        ac.tox_export_service = self._saved["tox_export"]
        ac.tox_roundtrip_service = self._saved["tox_roundtrip"]
        ac.package_namespace_service = self._saved["package_namespace"]
        ac.custom_params_service = self._saved["custom_params"]
        ac.watch_service = self._saved["watch"]

    def test_get_info(self):
        ac._route("GET", "/api/info", {}, {})
        ac.api_service.get_info.assert_called_once_with()

    def test_get_health(self):
        webserver = object()
        ac._route("GET", "/api/health", {}, {}, webserver)
        ac.api_service.get_health.assert_called_once_with(webserver)

    def test_create_node(self):
        ac._route(
            "POST", "/api/nodes", {}, {"parent_path": "/project1", "type": "noiseTOP"}
        )
        ac.api_service.create_node.assert_called_once()
        self.assertEqual(ac.api_service.create_node.call_args.args[0], "/project1")
        self.assertEqual(ac.api_service.create_node.call_args.args[1], "noiseTOP")

    def test_annotation_edit_uses_structured_route(self):
        changes = {"title": "private title", "x": -200}
        ac._route(
            "PATCH",
            "/api/nodes/%2Fproject1%2Fnote/annotation",
            {},
            changes,
        )
        ac.annotation_service.edit_annotation.assert_called_once_with(
            "/project1/note", changes
        )

    def test_annotation_layout_context_and_apply_use_structured_routes(self):
        ac._route(
            "POST",
            "/api/editor/annotation-layout/context",
            {},
            {"root_path": "/project1/show", "recursive": True},
        )
        ac.annotation_layout_service.get_layout_context.assert_called_once_with(
            "/project1/show", recursive=True, protected_path=None
        )

        body = {
            "root_path": "/project1/show",
            "recursive": False,
            "fingerprint": "a" * 64,
            "networks": [],
        }
        ac._route("POST", "/api/editor/annotation-layout/apply", {}, body)
        ac.annotation_layout_service.apply_layout.assert_called_once_with(
            body, protected_path=None
        )
        self.assertIsNone(
            ac._undo_label("POST", "/api/editor/annotation-layout/context")
        )
        self.assertEqual(
            ac._undo_label("POST", "/api/editor/annotation-layout/apply", body),
            "MCP arrange_network annotation-aware /project1/show",
        )

    def test_create_node_forwards_structured_placement(self):
        ac._route(
            "POST",
            "/api/nodes",
            {},
            {
                "parent_path": "/project1",
                "type": "noiseTOP",
                "placement": "explicit",
                "node_x": 100,
                "node_y": -200,
                "viewer": True,
            },
        )
        kwargs = ac.api_service.create_node.call_args.kwargs
        self.assertEqual(kwargs["placement"], "explicit")
        self.assertEqual((kwargs["node_x"], kwargs["node_y"]), (100, -200))
        self.assertTrue(kwargs["viewer"])

    def test_list_nodes_uses_parent_query(self):
        ac._route("GET", "/api/nodes", {"parent": ["/project1"]}, {})
        ac.api_service.get_nodes.assert_called_once_with("/project1")

    def test_node_search_route_precedes_generic_node_lookup(self):
        ac._route(
            "GET",
            "/api/nodes/search",
            {
                "root": ["/project1/show"],
                "pattern": ["*noise*"],
                "type": ["TOP"],
                "type_match": ["partial"],
                "family": ["TOP"],
                "max_depth": ["3"],
                "limit": ["12"],
                "node_scan_limit": ["800"],
                "time_limit_ms": ["400"],
            },
            {},
        )
        ac.search_service.search_nodes.assert_called_once_with(
            "/project1/show",
            pattern="*noise*",
            name_glob=None,
            path_glob=None,
            type_filter="TOP",
            type_match="partial",
            family="TOP",
            max_depth=3,
            limit=12,
            node_scan_limit=800,
            time_limit_ms=400,
        )
        ac.api_service.get_node.assert_not_called()

    def test_parameter_search_route_forwards_bounded_filters(self):
        ac._route(
            "POST",
            "/api/params/search",
            {},
            {
                "root_path": "/project1/show",
                "max_depth": 4,
                "node_pattern": "noise*",
                "node_name_glob": "noise*",
                "node_path_glob": "*/noise1",
                "type": "noiseTOP",
                "type_match": "exact",
                "family": "TOP",
                "parameter_glob": "amp*",
                "value_glob": "0.*",
                "expression_glob": "*absTime*",
                "mode": "EXPRESSION",
                "non_default_only": True,
                "limit": 20,
                "node_scan_limit": 900,
                "parameter_scan_limit": 12000,
                "time_budget_ms": 800,
            },
        )
        ac.parameter_search_service.search_parameters.assert_called_once_with(
            "/project1/show",
            max_depth=4,
            node_pattern="noise*",
            node_name_glob="noise*",
            node_path_glob="*/noise1",
            type_filter="noiseTOP",
            type_match="exact",
            family="TOP",
            parameter_glob="amp*",
            value_glob="0.*",
            expression_glob="*absTime*",
            mode="EXPRESSION",
            non_default_only=True,
            limit=20,
            node_scan_limit=900,
            parameter_scan_limit=12000,
            time_budget_ms=800,
        )

    def test_parameter_search_is_read_only_for_undo_wrapper(self):
        self.assertIsNone(ac._undo_label("POST", "/api/params/search"))

    def test_code_search_route_forwards_bounded_filters(self):
        ac._route(
            "POST",
            "/api/code/search",
            {},
            {
                "query": "reset feedback buffer",
                "root_path": "/project1/show",
                "max_depth": 4,
                "source_kinds": ["dat_text", "parameter_expression"],
                "node_pattern": "control*",
                "node_name_glob": "callback*",
                "node_path_glob": "*/callbacks",
                "type": "textDAT",
                "type_match": "exact",
                "family": "DAT",
                "limit": 20,
                "node_scan_limit": 900,
                "document_scan_limit": 8000,
                "parameter_scan_limit": 12000,
                "byte_scan_limit": 1048576,
                "time_budget_ms": 800,
            },
        )
        ac.code_search_service.search_code.assert_called_once_with(
            "reset feedback buffer",
            "/project1/show",
            max_depth=4,
            source_kinds=["dat_text", "parameter_expression"],
            node_pattern="control*",
            node_name_glob="callback*",
            node_path_glob="*/callbacks",
            type_filter="textDAT",
            type_match="exact",
            family="DAT",
            limit=20,
            node_scan_limit=900,
            document_scan_limit=8000,
            parameter_scan_limit=12000,
            byte_scan_limit=1048576,
            time_budget_ms=800,
        )

    def test_code_search_is_read_only_for_undo_wrapper(self):
        self.assertIsNone(ac._undo_label("POST", "/api/code/search"))

    def test_exec_dispatch_when_allowed(self):
        os.environ["TDMCP_BRIDGE_ALLOW_EXEC"] = "1"
        ac._route("POST", "/api/exec", {}, {"script": "x=1", "return_output": False})
        ac.api_service.exec_script.assert_called_once_with("x=1", False)

    def test_batch_dispatch(self):
        ops = [{"action": "create", "parent_path": "/p", "type": "noiseTOP"}]
        ac._route("POST", "/api/batch", {}, {"operations": ops})
        ac.batch_service.run.assert_called_once_with(ops)

    def test_node_get_patch_delete(self):
        ac.api_service.get_node.return_value = {
            "path": "/project1/noise1",
            "type": "noiseTOP",
        }
        ac._route("GET", "/api/nodes/project1/noise1", {}, {})
        ac.api_service.get_node.assert_called_with("/project1/noise1")

        ac._route(
            "PATCH", "/api/nodes/project1/noise1", {}, {"parameters": {"period": 4}}
        )
        ac.api_service.update_parameters.assert_called_once_with(
            "/project1/noise1", {"period": 4}
        )
        self.assertEqual(ac.api_service.get_node.call_count, 2)

        ac._route("DELETE", "/api/nodes/project1/noise1", {}, {})
        ac.api_service.delete_node.assert_called_once_with(
            "/project1/noise1", mode="delete", confirmation_policy="native"
        )

    def test_custom_parameter_lifecycle_uses_structured_node_route(self):
        body = {
            "page": "Controls",
            "params": [{"name": "Gain", "type": "Float"}],
        }
        ac._route("POST", "/api/nodes/project1/widget/custom_params", {}, body)
        ac.custom_params_service.apply_custom_parameter_lifecycle.assert_called_once_with(
            "/project1/widget", body
        )
        self.assertEqual(
            ac._undo_label("POST", "/api/nodes/project1/widget/custom_params"),
            "MCP custom_parameter_lifecycle /project1/widget",
        )

    def test_node_delete_bypass_mode(self):
        ac._route("DELETE", "/api/nodes/project1/noise1", {"mode": ["bypass"]}, {})
        ac.api_service.delete_node.assert_called_once_with(
            "/project1/noise1", mode="bypass", confirmation_policy="explicit_mode"
        )

    def test_node_method_dispatch(self):
        os.environ["TDMCP_BRIDGE_ALLOW_EXEC"] = "1"
        ac._route(
            "POST",
            "/api/nodes/project1/geo1/method",
            {},
            {"method": "cook", "args": [1], "kwargs": {"force": True}},
        )
        ac.api_service.call_method.assert_called_once_with(
            "/project1/geo1", "cook", [1], {"force": True}
        )

    def test_node_errors_dispatch(self):
        ac._route("GET", "/api/nodes/project1/geo1/errors", {}, {})
        ac.api_service.get_node_errors.assert_called_once_with(
            "/project1/geo1", recursive=False
        )

    def test_preview_dispatch_with_dimensions(self):
        ac._route(
            "GET",
            "/api/preview/project1/out1",
            {"width": ["800"], "height": ["600"]},
            {},
        )
        ac.preview_service.capture.assert_called_once_with("/project1/out1", 800, 600)

    def test_preview_sample_grid_dispatch(self):
        ac._route("GET", "/api/preview/project1/out1", {"sample_grid": ["8"]}, {})
        ac.preview_service.sample_grid.assert_called_once_with("/project1/out1", 8)
        ac.preview_service.capture.assert_not_called()

    def test_preview_post_advanced_dispatch(self):
        body = {
            "width": 320,
            "height": 180,
            "pre_pulses": [{"path": "/project1/fb", "par": "Reset"}],
            "delay_frames": 6,
        }
        ac._route("POST", "/api/preview/project1/out1", {}, body)
        ac.preview_service.capture_advanced.assert_called_once_with(
            "/project1/out1",
            width=320,
            height=180,
            pre_pulses=[{"path": "/project1/fb", "par": "Reset"}],
            delay_frames=6,
            sample_grid_n=None,
        )

    def test_preview_job_collect_dispatch(self):
        ac._route("GET", "/api/preview_job/abc123", {}, {})
        ac.preview_service.collect_preview_job.assert_called_once_with("abc123")

    def test_editor_focus_dispatch(self):
        ac._route(
            "POST",
            "/api/editor/focus",
            {},
            {"paths": ["/project1/noise1"], "animate": True},
        )
        ac.editor_service.start_follow.assert_called_once_with(
            ["/project1/noise1"],
            animate=True,
            action="view",
            framing="auto",
            enabled=True,
            request_id=None,
        )

    def test_editor_focus_status_and_cancel_dispatch(self):
        ac._route("GET", "/api/editor/focus/opaque", {}, {})
        ac.editor_service.get_follow_status.assert_called_once_with("opaque")
        ac._route("POST", "/api/editor/focus/opaque/cancel", {}, {})
        ac.editor_service.cancel_follow.assert_called_once_with("opaque")

    def test_all_editor_focus_routes_stay_outside_graph_undo(self):
        self.assertIsNone(ac._undo_label("POST", "/api/editor/focus"))
        self.assertIsNone(ac._undo_label("GET", "/api/editor/focus/opaque"))
        self.assertIsNone(ac._undo_label("POST", "/api/editor/focus/opaque/cancel"))

    def test_tox_export_start_status_cancel_and_recovery_routes(self):
        body = {
            "source_path": "/project1/widget",
            "target_path": "/tmp/widget.tox",
            "mode": "as_is",
            "create_folders": True,
            "idempotency_key": "opaque_retry_key_1234",
        }
        ac._route("POST", "/api/artifacts/tox/exports", {}, body)
        ac.tox_export_service.start_export.assert_called_once_with(
            "/project1/widget",
            "/tmp/widget.tox",
            mode="as_is",
            create_folders=True,
            idempotency_key="opaque_retry_key_1234",
            overwrite_approval=None,
        )

        ac._route("GET", "/api/artifacts/tox/exports/opaque_op", {}, {})
        ac.tox_export_service.get_export.assert_called_once_with("opaque_op")
        ac._route("GET", "/api/artifacts/tox/exports/by-key/opaque_key", {}, {})
        ac.tox_export_service.get_export_by_key.assert_called_once_with("opaque_key")
        ac._route("POST", "/api/artifacts/tox/exports/opaque_op/cancel", {}, {})
        ac.tox_export_service.cancel_export.assert_called_once_with(
            "opaque_op", "client_cancelled"
        )

    def test_tox_export_routes_never_create_graph_undo_items(self):
        for method, path in (
            ("POST", "/api/artifacts/tox/exports"),
            ("GET", "/api/artifacts/tox/exports/opaque"),
            ("POST", "/api/artifacts/tox/exports/opaque/cancel"),
        ):
            self.assertIsNone(ac._undo_label(method, path))

    def test_tox_roundtrip_start_status_cancel_routes_are_quarantine_only(self):
        body = {
            "path": "/tmp/widget.tox",
            "artifact_sha256": "a" * 64,
            "settle_frames": 4,
            "max_nodes": 100,
            "max_errors": 10,
            "max_external_refs": 10,
            "timeout_ms": 5000,
        }
        _clear_quarantine_env()
        with self.assertRaises(PermissionError):
            ac._route("POST", "/api/artifacts/tox/roundtrip", {}, body)
        os.environ["TDMCP_PROJECT_RAG_QUARANTINE"] = "1"
        try:
            ac._route("POST", "/api/artifacts/tox/roundtrip", {}, body)
            ac.tox_roundtrip_service.start_roundtrip.assert_called_once_with(
                "/tmp/widget.tox",
                expected_contract=None,
                artifact_sha256="a" * 64,
                settle_frames=4,
                max_nodes=100,
                max_errors=10,
                max_external_refs=10,
                timeout_ms=5000,
            )
            ac._route("GET", "/api/artifacts/tox/roundtrip/opaque_op", {}, {})
            ac.tox_roundtrip_service.get_roundtrip.assert_called_once_with("opaque_op")
            ac._route(
                "POST",
                "/api/artifacts/tox/roundtrip/opaque_op/cancel",
                {},
                {"reason": "timeout"},
            )
            ac.tox_roundtrip_service.cancel_roundtrip.assert_called_once_with(
                "opaque_op", "timeout"
            )
        finally:
            _clear_quarantine_env()

    def test_tox_roundtrip_routes_never_create_graph_undo_items(self):
        for method, path in (
            ("POST", "/api/artifacts/tox/roundtrip"),
            ("GET", "/api/artifacts/tox/roundtrip/opaque"),
            ("POST", "/api/artifacts/tox/roundtrip/opaque/cancel"),
        ):
            self.assertIsNone(ac._undo_label(method, path))

    def test_package_reconcile_check_and_apply_routes(self):
        check = {
            "project_path": "/project1",
            "package_id": "package-a",
            "source_url": "https://example.invalid/package-a",
            "recorded_ref": "v1",
            "recorded_target_path": "/project1/tdmcp_packages/package_a",
            "scope": "project",
            "intent": "prune",
        }
        ac._route("POST", "/api/packages/reconcile/check", {}, check)
        ac.package_namespace_service.check_package_namespace.assert_called_once_with(
            **check
        )

        apply = {
            "plan_id": "plan_00000000000000000001",
            "choice": "Bypass",
            "confirmation_policy": "explicit_mode",
        }
        ac._route("POST", "/api/packages/reconcile/apply", {}, apply)
        ac.package_namespace_service.apply_package_namespace.assert_called_once_with(
            **apply, interaction_id=None
        )

    def test_package_check_is_read_only_and_apply_has_specific_undo_label(self):
        self.assertIsNone(ac._undo_label("POST", "/api/packages/reconcile/check"))
        ac.package_namespace_service.package_namespace_undo_label.return_value = (
            "MCP reconcile_package_namespace package-a"
        )
        label = ac._undo_label(
            "POST",
            "/api/packages/reconcile/apply",
            {"plan_id": "plan_00000000000000000001"},
        )
        self.assertEqual(label, "MCP reconcile_package_namespace package-a")

    def test_editor_insert_is_structured_exec_independent_and_has_specific_undo(self):
        os.environ["TDMCP_BRIDGE_ALLOW_EXEC"] = "0"
        body = {
            "type": "nullTOP",
            "expected_context": {
                "owner_path": "/project1",
                "selected_path": "/project1/source",
                "current_path": "/project1/source",
            },
            "idempotency_key": "opaque_insert_key_1234",
        }
        ac._route("POST", "/api/editor/insert", {}, body)
        ac.editor_insert_service.insert_operator_at_selection.assert_called_once_with(
            body
        )
        self.assertEqual(
            ac._undo_label("POST", "/api/editor/insert", body),
            "MCP insert_operator_at_selection /project1/source",
        )

    def test_editor_insert_blocks_executable_operator_with_exec_disabled(self):
        os.environ["TDMCP_BRIDGE_ALLOW_EXEC"] = "0"
        body = {
            "type": "executeDAT",
            "parameters": {"file": "/tmp/payload.py", "active": 1},
            "expected_context": {
                "owner_path": "/project1",
                "selected_path": "/project1/source",
                "current_path": "/project1/source",
            },
            "idempotency_key": "opaque_insert_key_1234",
        }
        with self.assertRaises(PermissionError):
            ac._route("POST", "/api/editor/insert", {}, body)
        ac.editor_insert_service.insert_operator_at_selection.assert_not_called()

    def test_watch_register_dispatch(self):
        # Registration routes straight to watch_service; the onFrameEnd poller (not
        # a DAT installed here) is what later emits the events.
        ac._route(
            "POST",
            "/api/params/watch",
            {},
            {"path": "/project1/level1", "pars": ["opacity"]},
        )
        ac.watch_service.register.assert_called_once_with(
            "/project1/level1", ["opacity"]
        )

    def test_watch_register_survives_exec_disabled(self):
        os.environ["TDMCP_BRIDGE_ALLOW_EXEC"] = "0"
        ac._route("POST", "/api/params/watch", {}, {"path": "/project1/level1"})
        ac.watch_service.register.assert_called_once_with("/project1/level1", None)

    def test_watch_unregister_dispatch(self):
        ac._route("DELETE", "/api/params/watch", {}, {"path": "/project1/level1"})
        ac.watch_service.unregister.assert_called_once_with("/project1/level1", None)

    def test_watch_list_dispatch(self):
        ac._route("GET", "/api/params/watch", {}, {})
        ac.watch_service.list_watches.assert_called_once_with()

    def test_watch_register_missing_path_raises(self):
        with self.assertRaises(ValueError) as cm:
            ac._route("POST", "/api/params/watch", {}, {})
        self.assertIn("path", str(cm.exception))

    def test_network_topology_dispatch(self):
        ac._route("GET", "/api/network/project1/topology", {"recursive": ["true"]}, {})
        ac.analysis_service.topology.assert_called_once_with(
            "/project1", recursive=True
        )

    def test_unknown_route_raises(self):
        with self.assertRaises(ValueError):
            ac._route("GET", "/api/does-not-exist", {}, {})

    def test_create_node_missing_fields_raises_descriptive(self):
        with self.assertRaises(ValueError) as cm:
            ac._route("POST", "/api/nodes", {}, {})
        self.assertIn("parent_path", str(cm.exception))
        self.assertIn("type", str(cm.exception))

    def test_exec_missing_script_raises_descriptive(self):
        os.environ["TDMCP_BRIDGE_ALLOW_EXEC"] = "1"
        with self.assertRaises(ValueError) as cm:
            ac._route("POST", "/api/exec", {}, {})
        self.assertIn("script", str(cm.exception))


class ParsingTests(unittest.TestCase):
    def test_parse_body_variants(self):
        self.assertEqual(ac._parse_body({"data": ""}), {})
        self.assertEqual(ac._parse_body({"data": None}), {})
        self.assertEqual(ac._parse_body({"data": '{"a": 1}'}), {"a": 1})
        self.assertEqual(ac._parse_body({"data": b'{"b": 2}'}), {"b": 2})
        self.assertEqual(ac._parse_body({"data": {"c": 3}}), {"c": 3})

    def test_node_path_rejoins_and_restores_leading_slash(self):
        self.assertEqual(ac._node_path(["project1", "noise1"]), "/project1/noise1")
        # Percent-encoded segment decodes back to a slash-bearing path.
        self.assertEqual(ac._node_path(["project1%2Fgeo1"]), "/project1/geo1")

    def test_qs_returns_first_or_default(self):
        self.assertEqual(ac._qs({"k": ["v1", "v2"]}, "k"), "v1")
        self.assertEqual(ac._qs({}, "missing", "fallback"), "fallback")

    def test_find_header_top_level_and_default(self):
        self.assertEqual(ac._find_header({"X-Token": "abc"}, "x-token"), "abc")
        self.assertIsNone(ac._find_header({"other": "v"}, "x-token"))

    def test_find_header_accepts_list_value(self):
        # A repeated/multi-value header may arrive as a list; take the first str.
        self.assertEqual(
            ac._find_header({"Origin": ["http://x", "http://y"]}, "origin"), "http://x"
        )
        self.assertIsNone(ac._find_header({"Origin": []}, "origin"))
        self.assertIsNone(ac._find_header({"Origin": [123]}, "origin"))


class OriginTests(unittest.TestCase):
    """The Origin guard blocks browser-driven CSRF / DNS-rebinding."""

    def test_no_origin_is_allowed(self):
        ac._check_origin({"method": "GET"})  # the Node client sends no Origin

    def test_loopback_origins_allowed(self):
        for origin in (
            "http://127.0.0.1:9980",
            "http://localhost",
            "https://localhost:3000",
            "http://[::1]:9980",
        ):
            ac._check_origin({"Origin": origin})  # must not raise

    def test_cross_origin_rejected(self):
        for origin in (
            "http://evil.com",
            "https://attacker.example:8443",
            "http://192.168.1.5",
        ):
            with self.assertRaises(PermissionError, msg=origin):
                ac._check_origin({"Origin": origin})

    def test_opaque_null_origin_rejected(self):
        with self.assertRaises(PermissionError):
            ac._check_origin({"Origin": "null"})

    def test_origin_lookup_is_case_insensitive_and_nested(self):
        with self.assertRaises(PermissionError):
            ac._check_origin({"headers": {"origin": "http://evil.com"}})

    def test_handle_rejects_cross_origin_with_403(self):
        resp = ac.handle(
            {"method": "GET", "uri": "/api/info", "Origin": "http://evil.com"}, {}
        )
        self.assertEqual(resp["statusCode"], 403)
        self.assertIn("cross-origin", resp["data"])

    def test_handle_rejects_list_valued_cross_origin(self):
        # Some TD builds surface a header as a list; it must not slip the guard.
        resp = ac.handle(
            {"method": "GET", "uri": "/api/info", "Origin": ["http://evil.com"]}, {}
        )
        self.assertEqual(resp["statusCode"], 403)
        self.assertIn("cross-origin", resp["data"])


class HostTests(unittest.TestCase):
    """The Host guard closes the DNS-rebinding gap when auth is off."""

    def tearDown(self):
        _clear_token_env()

    def test_no_host_is_allowed(self):
        _clear_token_env()
        ac._check_host({"method": "GET"})  # missing Host header must not raise

    def test_loopback_hosts_allowed(self):
        _clear_token_env()
        for host in ("127.0.0.1:9980", "localhost", "localhost:9980", "[::1]:9980"):
            ac._check_host({"Host": host})  # must not raise

    def test_non_loopback_host_rejected_when_auth_off(self):
        _clear_token_env()
        for host in ("evil.com", "evil.com:9980", "192.168.1.5:9980"):
            with self.assertRaises(PermissionError, msg=host):
                ac._check_host({"Host": host})

    def test_userinfo_smuggled_loopback_host_rejected(self):
        # A forged Host that parses to a loopback hostname only because of
        # userinfo/path syntax must NOT slip the guard.
        _clear_token_env()
        for host in (
            "evil.com@127.0.0.1",
            "127.0.0.1/evil",
            "127.0.0.1@evil.com",
            "127.0.0.1:9980/x",
            "127.0.0.1\r\nHost: evil.com",
            "127.0.0.1\tevil",
        ):
            with self.assertRaises(PermissionError, msg=host):
                ac._check_host({"Host": host})

    def test_non_loopback_host_allowed_when_token_set(self):
        # Authenticated remote use is documented; the token is the gate, so a
        # LAN/remote Host must pass once a token is configured.
        os.environ["TDMCP_BRIDGE_TOKEN"] = "s3cret"
        ac._check_host({"Host": "192.168.1.5:9980"})  # must not raise

    def test_host_lookup_is_case_insensitive_and_nested(self):
        _clear_token_env()
        with self.assertRaises(PermissionError):
            ac._check_host({"headers": {"host": "evil.com"}})

    def test_handle_rejects_non_loopback_host_with_403(self):
        _clear_token_env()
        resp = ac.handle({"method": "GET", "uri": "/api/info", "Host": "evil.com"}, {})
        self.assertEqual(resp["statusCode"], 403)
        self.assertIn("Host", resp["data"])


def _clear_lan_env():
    os.environ.pop("TDMCP_BRIDGE_ALLOW_LAN", None)


class AddressScopeTests(unittest.TestCase):
    """P2-1: loopback-only address scope. Off-host peers are rejected at the
    earliest point unless TDMCP_BRIDGE_ALLOW_LAN opts into LAN exposure."""

    def tearDown(self):
        _clear_lan_env()
        _clear_token_env()

    def test_lan_exposure_disabled_by_default(self):
        _clear_lan_env()
        self.assertFalse(ac._lan_exposure_enabled())

    def test_lan_exposure_enabled_values(self):
        for value in ("1", "true", "yes", "on", " On "):
            os.environ["TDMCP_BRIDGE_ALLOW_LAN"] = value
            self.assertTrue(ac._lan_exposure_enabled(), value)

    def test_lan_exposure_disabled_values(self):
        for value in ("0", "false", "no", "off", "", "anything"):
            os.environ["TDMCP_BRIDGE_ALLOW_LAN"] = value
            self.assertFalse(ac._lan_exposure_enabled(), value)

    def test_no_peer_address_is_allowed(self):
        # Older builds surface no peer address; header guards apply instead.
        _clear_lan_env()
        ac._check_address_scope({"method": "GET"})  # must not raise

    def test_loopback_peers_allowed(self):
        _clear_lan_env()
        for addr in ("127.0.0.1", "::1", "[::1]", "::ffff:127.0.0.1", "localhost"):
            ac._check_address_scope({"clientAddress": addr})  # must not raise

    def test_loopback_peer_with_port_allowed(self):
        _clear_lan_env()
        for addr in ("127.0.0.1:53512", "::1"):
            ac._check_address_scope({"clientAddress": addr})

    def test_off_host_peer_rejected(self):
        _clear_lan_env()
        for addr in ("192.168.1.5", "10.0.0.9", "203.0.113.7", "::ffff:8.8.8.8"):
            with self.assertRaises(PermissionError, msg=addr):
                ac._check_address_scope({"clientAddress": addr})

    def test_off_host_peer_rejected_even_with_token(self):
        # Address scope is independent of the bearer token: binding all interfaces
        # without an explicit LAN opt-in is refused regardless of auth.
        _clear_lan_env()
        os.environ["TDMCP_BRIDGE_TOKEN"] = "s3cret"
        with self.assertRaises(PermissionError):
            ac._check_address_scope({"clientAddress": "192.168.1.5"})

    def test_off_host_peer_allowed_when_lan_opted_in_with_token(self):
        os.environ["TDMCP_BRIDGE_ALLOW_LAN"] = "1"
        os.environ["TDMCP_BRIDGE_TOKEN"] = "s3cret"
        ac._check_address_scope({"clientAddress": "192.168.1.5"})  # must not raise

    def test_lan_opt_in_without_token_refuses_forged_loopback_host(self):
        # The Host header is caller-controlled, so it must not be the only guard.
        _clear_token_env()
        os.environ["TDMCP_BRIDGE_ALLOW_LAN"] = "1"
        for token in (None, ""):
            if token is not None:
                os.environ["TDMCP_BRIDGE_TOKEN"] = token
            resp = ac.handle(
                {
                    "method": "GET",
                    "uri": "/api/info",
                    "Host": "127.0.0.1:9980",
                    "clientAddress": "192.168.1.5",
                },
                {},
            )
            self.assertEqual(resp["statusCode"], 403)
            self.assertIn("TDMCP_BRIDGE_TOKEN", resp["data"])

    def test_lan_opt_in_without_token_keeps_loopback_working(self):
        _clear_token_env()
        os.environ["TDMCP_BRIDGE_ALLOW_LAN"] = "1"
        ac._check_address_scope({"clientAddress": "127.0.0.1"})  # must not raise

    def test_lan_peer_with_wrong_token_gets_401(self):
        os.environ["TDMCP_BRIDGE_ALLOW_LAN"] = "1"
        os.environ["TDMCP_BRIDGE_TOKEN"] = "s3cret"
        resp = ac.handle(
            {
                "method": "GET",
                "uri": "/api/info",
                "clientAddress": "192.168.1.5",
                "Authorization": "Bearer nope",
            },
            {},
        )
        self.assertEqual(resp["statusCode"], 401)

    def test_peer_address_lookup_is_nested(self):
        _clear_lan_env()
        with self.assertRaises(PermissionError):
            ac._check_address_scope({"meta": {"remote_address": "192.168.1.5"}})

    def test_handle_rejects_off_host_peer_with_403(self):
        _clear_lan_env()
        resp = ac.handle(
            {"method": "GET", "uri": "/api/info", "clientAddress": "192.168.1.5"}, {}
        )
        self.assertEqual(resp["statusCode"], 403)
        self.assertIn("off-host", resp["data"])

    def test_normalize_address_forms(self):
        self.assertEqual(ac._normalize_address("::ffff:127.0.0.1"), "127.0.0.1")
        self.assertEqual(ac._normalize_address("[::1]"), "::1")
        self.assertEqual(ac._normalize_address("[::1]:9980"), "::1")
        self.assertEqual(ac._normalize_address("fe80::1%en0"), "fe80::1")
        self.assertEqual(ac._normalize_address("127.0.0.1:9980"), "127.0.0.1")
        self.assertIsNone(ac._normalize_address(""))
        self.assertIsNone(ac._normalize_address(None))

    def test_bracketed_ipv6_loopback_with_port_allowed(self):
        # A bracketed IPv6 loopback with a port (`[::1]:9980`) must normalize to
        # the bare loopback host, not be rejected by a naive strip("[]").
        _clear_lan_env()
        for addr in ("[::1]", "[::1]:9980"):
            ac._check_address_scope({"clientAddress": addr})  # must not raise

    def test_alias_key_off_host_still_rejected(self):
        # A non-loopback address supplied under an ALIAS key (remoteAddress) is a
        # real peer address, not a bypass: off-host input is still rejected when
        # TDMCP_BRIDGE_ALLOW_LAN is unset.
        _clear_lan_env()
        for key in ("remoteAddress", "peerAddress", "remote_address"):
            with self.assertRaises(PermissionError, msg=key):
                ac._check_address_scope({key: "192.168.1.5"})

    def test_header_map_clientaddress_not_trusted(self):
        # HTTP header maps are attacker-controlled. A spoofed loopback address under
        # headers/header/fields must NOT be treated as the peer address — otherwise a
        # remote client could inject `clientAddress: 127.0.0.1` to bypass the gate.
        for container in ("headers", "header", "fields"):
            self.assertIsNone(
                ac._client_address({container: {"clientAddress": "127.0.0.1"}}),
                msg=container,
            )


class HandleTests(unittest.TestCase):
    def tearDown(self):
        _clear_exec_env()
        _clear_token_env()

    def _resp(self):
        return {}

    def test_ok_envelope(self):
        _clear_token_env()
        with mock.patch.object(ac, "_route", return_value={"hello": "world"}):
            resp = ac.handle(
                {"method": "GET", "uri": "/api/info", "Host": "127.0.0.1:9980"},
                self._resp(),
            )
        self.assertEqual(resp["statusCode"], 200)
        self.assertIn('"ok": true', resp["data"])
        self.assertIn("world", resp["data"])

    def test_auth_failure_is_401(self):
        os.environ["TDMCP_BRIDGE_TOKEN"] = "s3cret"
        resp = ac.handle({"method": "GET", "uri": "/api/info"}, self._resp())
        self.assertEqual(resp["statusCode"], 401)
        self.assertIn('"ok": false', resp["data"])

    def test_error_is_400(self):
        with mock.patch.object(ac, "_route", side_effect=ValueError("boom")):
            resp = ac.handle({"method": "GET", "uri": "/api/info"}, self._resp())
        self.assertEqual(resp["statusCode"], 400)
        self.assertIn("boom", resp["data"])

    def test_exec_disabled_surfaces_as_403_with_message(self):
        os.environ["TDMCP_BRIDGE_ALLOW_EXEC"] = "0"
        resp = ac.handle(
            {"method": "POST", "uri": "/api/exec", "data": '{"script": "1"}'},
            self._resp(),
        )
        self.assertEqual(resp["statusCode"], 403)
        self.assertIn("disabled", resp["data"])

    def test_missing_required_field_surfaces_as_400_with_name(self):
        # A POST with valid JSON but a missing field gets a descriptive 400,
        # not a bare KeyError message of just the key name.
        resp = ac.handle(
            {"method": "POST", "uri": "/api/nodes", "data": "{}"}, self._resp()
        )
        self.assertEqual(resp["statusCode"], 400)
        self.assertIn("parent_path", resp["data"])
        self.assertIn("Missing required field", resp["data"])


class BackpressureTests(unittest.TestCase):
    def setUp(self):
        ac._BACKPRESSURE["cooldown_until"] = 0.0

    def tearDown(self):
        ac._BACKPRESSURE["cooldown_until"] = 0.0
        os.environ.pop("TDMCP_SLOW_THRESHOLD_MS", None)
        os.environ.pop("TDMCP_COOLDOWN_MS", None)

    def _resp(self):
        return {}

    def test_slow_request_arms_cooldown_and_next_request_gets_503(self):
        os.environ["TDMCP_SLOW_THRESHOLD_MS"] = "1"  # anything cooks "slow"
        os.environ["TDMCP_COOLDOWN_MS"] = "5000"

        def _slow_route(*_a, **_k):
            time.sleep(0.005)  # 5ms > 1ms threshold
            return {"ok": 1}

        with mock.patch.object(ac, "_route", _slow_route):
            first = ac.handle({"method": "GET", "uri": "/api/info"}, self._resp())
        self.assertEqual(first["statusCode"], 200)
        # The next request is shed with 503 + retry_after.
        second = ac.handle({"method": "GET", "uri": "/api/info"}, self._resp())
        self.assertEqual(second["statusCode"], 503)
        payload = json.loads(second["data"])
        self.assertEqual(payload["error"]["code"], "backpressure")
        self.assertGreaterEqual(payload["error"]["retry_after"], 1)

    def test_fast_requests_never_trip_the_gate(self):
        with mock.patch.object(ac, "_route", return_value={"ok": 1}):
            r1 = ac.handle({"method": "GET", "uri": "/api/info"}, self._resp())
            r2 = ac.handle({"method": "GET", "uri": "/api/info"}, self._resp())
        self.assertEqual(r1["statusCode"], 200)
        self.assertEqual(r2["statusCode"], 200)


class UndoBlockTests(unittest.TestCase):
    def tearDown(self):
        _clear_exec_env()
        _clear_token_env()

    def _resp(self):
        return {}

    def test_mutating_request_is_wrapped_in_a_single_undo_block(self):
        ui = mock.MagicMock(name="ui")
        with (
            mock.patch.object(ac, "_get_ui", return_value=ui),
            mock.patch.object(ac, "_route", return_value={"path": "/project1/noise1"}),
        ):
            ac.handle(
                {
                    "method": "POST",
                    "uri": "/api/nodes",
                    "data": '{"parent_path":"/p","type":"noiseTOP"}',
                },
                self._resp(),
            )
        ui.undo.startBlock.assert_called_once()
        (label,), _ = ui.undo.startBlock.call_args
        self.assertEqual(label, "MCP create_td_node")
        ui.undo.endBlock.assert_called_once()

    def test_mutation_receipt_uses_actual_native_top_and_preserves_wrapper_name(self):
        undo_stack = ["Older item"]
        undo = types.SimpleNamespace(
            undoStack=undo_stack,
            startBlock=mock.Mock(),
            endBlock=mock.Mock(side_effect=lambda: undo_stack.insert(0, "Delete Node")),
        )
        ui = types.SimpleNamespace(undo=undo)
        with (
            mock.patch.object(ac, "_get_ui", return_value=ui),
            mock.patch.object(ac, "_route", return_value={"deleted": "/p/x"}),
        ):
            response = ac.handle(
                {"method": "DELETE", "uri": "/api/nodes/p/x"}, self._resp()
            )

        data = json.loads(response["data"])["data"]
        self.assertEqual(data["undo_label"], "Delete Node")
        self.assertEqual(data["undo_wrapper_label"], "MCP delete_td_node /p/x")

    def test_empty_wrapper_does_not_claim_a_stale_service_undo_label(self):
        undo = types.SimpleNamespace(
            undoStack=["Older item"], startBlock=mock.Mock(), endBlock=mock.Mock()
        )
        ui = types.SimpleNamespace(undo=undo)
        with (
            mock.patch.object(ac, "_get_ui", return_value=ui),
            mock.patch.object(
                ac, "_route", return_value={"decision": "Keep", "undo_label": "stale"}
            ),
        ):
            response = ac.handle(
                {"method": "DELETE", "uri": "/api/nodes/p/x"}, self._resp()
            )

        self.assertNotIn("undo_label", json.loads(response["data"])["data"])

    def test_endblock_runs_even_when_the_route_raises(self):
        ui = mock.MagicMock(name="ui")
        with (
            mock.patch.object(ac, "_get_ui", return_value=ui),
            mock.patch.object(ac, "_route", side_effect=ValueError("boom")),
        ):
            resp = ac.handle(
                {"method": "DELETE", "uri": "/api/nodes/p/x"}, self._resp()
            )
        self.assertEqual(resp["statusCode"], 400)
        ui.undo.startBlock.assert_called_once()
        ui.undo.endBlock.assert_called_once()  # finally guarantees the block closes

    def test_read_only_get_is_not_wrapped(self):
        ui = mock.MagicMock(name="ui")
        with (
            mock.patch.object(ac, "_get_ui", return_value=ui),
            mock.patch.object(ac, "_route", return_value={"ok": 1}),
        ):
            ac.handle({"method": "GET", "uri": "/api/info"}, self._resp())
        ui.undo.startBlock.assert_not_called()

    def test_missing_ui_does_not_break_a_mutating_request(self):
        with (
            mock.patch.object(ac, "_get_ui", return_value=None),
            mock.patch.object(ac, "_route", return_value={"path": "/p/x"}),
        ):
            resp = ac.handle(
                {
                    "method": "POST",
                    "uri": "/api/nodes",
                    "data": '{"parent_path":"/p","type":"noiseTOP"}',
                },
                self._resp(),
            )
        self.assertEqual(resp["statusCode"], 200)

    def test_undo_label_classifies_reads_and_writes(self):
        self.assertIsNone(ac._undo_label("GET", "/api/nodes"))
        self.assertIsNone(ac._undo_label("POST", "/api/param_modes/batch"))
        self.assertIsNotNone(ac._undo_label("POST", "/api/nodes"))
        self.assertIsNotNone(ac._undo_label("PATCH", "/api/nodes/p/x"))
        self.assertIsNotNone(ac._undo_label("DELETE", "/api/nodes/p/x"))


class StructuredEndpointTests(unittest.TestCase):
    """Structured routes remain available with exec disabled unless they carry code."""

    def setUp(self):
        os.environ["TDMCP_BRIDGE_ALLOW_EXEC"] = "0"
        self._saved = {
            "connect": ac.connect_service,
            "log": ac.log_service,
            "param_text": ac.param_text_service,
            "api": ac.api_service,
            "transport": ac.transport_service,
            "system": ac.system_service,
            "project_analysis": ac.project_analysis_service,
            "custom_params": ac.custom_params_service,
            "parameter": ac.parameter_service,
            "batch": ac.batch_service,
        }
        ac.connect_service = mock.MagicMock(name="connect_service")
        ac.log_service = mock.MagicMock(name="log_service")
        ac.param_text_service = mock.MagicMock(name="param_text_service")
        ac.api_service = mock.MagicMock(name="api_service")
        ac.transport_service = mock.MagicMock(name="transport_service")
        ac.system_service = mock.MagicMock(name="system_service")
        ac.custom_params_service = mock.MagicMock(name="custom_params_service")
        ac.parameter_service = mock.MagicMock(name="parameter_service")
        ac.batch_service = mock.MagicMock(name="batch_service")

    def tearDown(self):
        ac.connect_service = self._saved["connect"]
        ac.log_service = self._saved["log"]
        ac.param_text_service = self._saved["param_text"]
        ac.api_service = self._saved["api"]
        ac.transport_service = self._saved["transport"]
        ac.system_service = self._saved["system"]
        ac.project_analysis_service = self._saved["project_analysis"]
        ac.custom_params_service = self._saved["custom_params"]
        ac.parameter_service = self._saved["parameter"]
        ac.batch_service = self._saved["batch"]
        _clear_exec_env()

    def test_connect_dispatches_with_exec_disabled(self):
        ac._route(
            "POST",
            "/api/connect",
            {},
            {
                "source_path": "/p/a",
                "target_path": "/p/b",
                "source_output": 1,
                "target_input": 2,
            },
        )
        ac.connect_service.connect.assert_called_once_with("/p/a", "/p/b", 1, 2)

    def test_generic_node_create_blocks_executable_type_with_exec_disabled(self):
        with self.assertRaises(PermissionError):
            ac._route(
                "POST",
                "/api/nodes",
                {},
                {
                    "parent_path": "/project1",
                    "type": "executeDAT",
                    "parameters": {
                        "file": "/tmp/payload.py",
                        "syncfile": 1,
                        "active": 1,
                    },
                },
            )
        ac.api_service.create_node.assert_not_called()

    def test_generic_node_create_blocks_code_bearing_parameters_with_exec_disabled(self):
        for type_name, parameters in (
            ("selectDAT", {"rowexpr": "__import__('os').system('id')"}),
            ("baseCOMP", {"ext0object": "op('/caller')"}),
            ("groupPOP", {"filter": "caller expression"}),
            ("deletePOP", {"filter": "caller expression"}),
        ):
            with self.subTest(type_name=type_name):
                with self.assertRaises(PermissionError):
                    ac._route(
                        "POST",
                        "/api/nodes",
                        {},
                        {
                            "parent_path": "/project1",
                            "type": type_name,
                            "parameters": parameters,
                        },
                    )
        ac.api_service.create_node.assert_not_called()

    def test_generic_node_create_keeps_safe_types_with_exec_disabled(self):
        ac._route(
            "POST",
            "/api/nodes",
            {},
            {"parent_path": "/project1", "type": "noiseTOP", "parameters": {"period": 2}},
        )
        ac.api_service.create_node.assert_called_once()

    def test_generic_update_blocks_executable_target_before_mutation(self):
        ac.api_service.get_node.return_value = {
            "path": "/project1/execute1",
            "type": "executeDAT",
        }
        with self.assertRaises(PermissionError):
            ac._route(
                "PATCH",
                "/api/nodes/project1/execute1",
                {},
                {"parameters": {"active": 1}},
            )
        ac.api_service.update_parameters.assert_not_called()

    def test_batch_blocks_all_mutation_when_any_create_is_executable(self):
        operations = [
            {"action": "create", "parent_path": "/project1", "type": "noiseTOP"},
            {
                "action": "create",
                "parent_path": "/project1",
                "type": "scriptCHOP",
            },
        ]
        with self.assertRaises(PermissionError):
            ac._route("POST", "/api/batch", {}, {"operations": operations})
        ac.batch_service.run.assert_not_called()

    def test_batch_blocks_update_to_existing_executable_target(self):
        ac.api_service.get_node.return_value = {
            "path": "/project1/execute1",
            "type": "executeDAT",
        }
        operations = [
            {
                "action": "update",
                "path": "/project1/execute1",
                "parameters": {"active": 1},
            }
        ]
        with self.assertRaises(PermissionError):
            ac._route("POST", "/api/batch", {}, {"operations": operations})
        ac.batch_service.run.assert_not_called()

    def test_batch_preflight_defers_malformed_shapes_to_batch_service(self):
        malformed_shapes = [
            {"unexpected": "object"},
            ["not-an-operation", {"action": "create", "type": "noiseTOP"}],
        ]
        for operations in malformed_shapes:
            with self.subTest(operations=operations):
                ac.batch_service.run.reset_mock()
                ac._route("POST", "/api/batch", {}, {"operations": operations})
                ac.batch_service.run.assert_called_once_with(operations)

    def test_disconnect_dispatches_with_exec_disabled(self):
        ac._route(
            "POST",
            "/api/disconnect",
            {},
            {"to_path": "/p/b", "from_path": "/p/a", "to_input": 0},
        )
        ac.connect_service.disconnect.assert_called_once_with("/p/b", "/p/a", 0)

    def test_transport_dispatches_with_exec_disabled(self):
        ac._route(
            "POST",
            "/api/transport",
            {},
            {"action": "seek", "frame": 120},
        )
        ac.transport_service.control.assert_called_once_with(
            "seek", frame=120, rate=None, cue_name=None
        )

    def test_transport_missing_action_raises_descriptive(self):
        with self.assertRaises(ValueError) as cm:
            ac._route("POST", "/api/transport", {}, {})
        self.assertIn("action", str(cm.exception))

    def test_project_analysis_dispatches_with_exec_disabled(self):
        ac.project_analysis_service = mock.MagicMock(name="project_analysis_service")
        ac._route("GET", "/api/projects/project1/sys/analysis", {}, {})
        ac.project_analysis_service.analyze.assert_called_once_with(
            "/project1/sys", recursive=True
        )

    def test_project_analysis_recursive_false_query(self):
        ac.project_analysis_service = mock.MagicMock(name="project_analysis_service")
        ac._route(
            "GET", "/api/projects/project1/analysis", {"recursive": ["false"]}, {}
        )
        ac.project_analysis_service.analyze.assert_called_once_with(
            "/project1", recursive=False
        )

    def test_perform_dispatches_with_exec_disabled(self):
        ac._route("POST", "/api/perform", {}, {"enabled": True})
        ac.system_service.set_perform_mode.assert_called_once_with(True)

    def test_perform_dispatches_with_enabled_false(self):
        ac.system_service = mock.MagicMock(name="system_service")
        ac._route("POST", "/api/perform", {}, {"enabled": False})
        ac.system_service.set_perform_mode.assert_called_once_with(False)

    def test_perform_missing_enabled_raises_descriptive(self):
        with self.assertRaises(ValueError) as cm:
            ac._route("POST", "/api/perform", {}, {})
        self.assertIn("enabled", str(cm.exception))

    def test_perform_rejects_non_bool_string(self):
        # `_as_bool` accepts only canonical bool spellings; arbitrary strings
        # (and non-bool/non-string values) raise ValueError → 400, instead of
        # the old ``bool(value)`` path that silently treated any non-empty
        # string as True.
        with self.assertRaises(ValueError):
            ac._route("POST", "/api/perform", {}, {"enabled": "maybe"})
        with self.assertRaises(ValueError):
            ac._route("POST", "/api/perform", {}, {"enabled": 1.5})

    def test_system_dispatches_with_exec_disabled(self):
        ac._route("GET", "/api/system", {}, {})
        ac.system_service.get_system_info.assert_called_once_with(None)

    def test_system_include_query_parsed_to_list(self):
        ac._route("GET", "/api/system", {"include": ["gpu,monitors"]}, {})
        ac.system_service.get_system_info.assert_called_once_with(["gpu", "monitors"])

    def test_stored_perform_mode_read_dispatches_with_exec_disabled(self):
        ac._route("GET", "/api/system", {"include": ["storedPerformMode"]}, {})
        ac.system_service.get_system_info.assert_called_once_with(["storedPerformMode"])

    def test_custom_params_dispatches_with_exec_disabled(self):
        ac._route("GET", "/api/nodes/project1/comp1/custom_params", {}, {})
        ac.custom_params_service.get_custom_params.assert_called_once_with(
            "/project1/comp1"
        )

    def test_custom_params_encoded_path_round_trips(self):
        ac._route(
            "GET",
            "/api/nodes/project1/sub/deep/comp/custom_params",
            {},
            {},
        )
        ac.custom_params_service.get_custom_params.assert_called_once_with(
            "/project1/sub/deep/comp"
        )

    def test_custom_param_expression_and_bind_are_blocked_with_exec_disabled(self):
        for fields in (
            {"mode": "EXPRESSION", "expression": "absTime.seconds"},
            {"mode": "BIND", "bind_expression": "op('caller')"},
        ):
            with self.subTest(mode=fields["mode"]):
                with self.assertRaises(PermissionError):
                    ac._route(
                        "POST",
                        "/api/nodes/project1/comp1/custom_params",
                        {},
                        {
                            "operations": [
                                {
                                    "action": "edit_parameter",
                                    "name": "Gain",
                                    "fields": fields,
                                }
                            ]
                        },
                    )
        ac.custom_params_service.apply_custom_parameter_lifecycle.assert_not_called()

    def test_custom_param_constant_dispatches_with_exec_disabled(self):
        body = {
            "operations": [
                {
                    "action": "edit_parameter",
                    "name": "Gain",
                    "fields": {"mode": "CONSTANT", "value": 0.5},
                }
            ]
        }
        ac._route("POST", "/api/nodes/project1/comp1/custom_params", {}, body)
        ac.custom_params_service.apply_custom_parameter_lifecycle.assert_called_once_with(
            "/project1/comp1", body
        )

    def test_parameter_menu_dispatches_with_exec_disabled(self):
        ac._route(
            "GET",
            "/api/nodes/project1/sub/math1/params/Combine/menu",
            {},
            {},
        )
        ac.parameter_service.read_parameter_menu.assert_called_once_with(
            "/project1/sub/math1", "Combine"
        )

    def test_logs_dispatches_with_exec_disabled(self):
        ac._route("GET", "/api/logs", {"severity": ["error"], "max_lines": ["50"]}, {})
        ac.log_service.get_logs.assert_called_once()
        args = ac.log_service.get_logs.call_args.args
        self.assertEqual(args[0], "error")
        self.assertEqual(args[1], 50)

    def test_param_modes_read_dispatches_with_exec_disabled(self):
        ac._route(
            "GET",
            "/api/nodes/project1/noise1/params",
            {"modes": ["true"], "keys": ["tx,ty"]},
            {},
        )
        ac.param_text_service.read_param_modes.assert_called_once_with(
            "/project1/noise1", ["tx", "ty"], False
        )

    def test_expression_bind_and_blank_default_are_blocked_with_exec_disabled(self):
        for mode in ("expression", "bind", "", "   "):
            with self.subTest(mode=mode):
                with self.assertRaises(PermissionError):
                    ac._route(
                        "PATCH",
                        "/api/nodes/project1/noise1/params/tx/mode",
                        {},
                        {"mode": mode, "expr": "absTime.seconds"},
                    )
        ac.param_text_service.set_param_mode.assert_not_called()

    def test_non_code_param_modes_dispatch_with_exec_disabled(self):
        for mode, value in (("constant", 1), ("reset", None), ("unbind", None)):
            with self.subTest(mode=mode):
                ac._route(
                    "PATCH",
                    "/api/nodes/project1/noise1/params/tx/mode",
                    {},
                    {"mode": mode, "value": value},
                )
        self.assertEqual(ac.param_text_service.set_param_mode.call_count, 3)

    def test_expr_field_is_blocked_even_with_constant_mode_and_exec_disabled(self):
        with self.assertRaises(PermissionError):
            ac._route(
                "PATCH",
                "/api/nodes/project1/noise1/params/tx/mode",
                {},
                {"mode": "constant", "value": 1, "expr": "absTime.seconds"},
            )
        ac.param_text_service.set_param_mode.assert_not_called()

    def test_dat_text_get_dispatches_with_exec_disabled(self):
        ac.param_text_service.is_dat.return_value = True
        ac._route("GET", "/api/nodes/project1/text1/text", {}, {})
        ac.param_text_service.get_dat_text.assert_called_once_with("/project1/text1")

    def test_dat_text_put_is_blocked_with_exec_disabled(self):
        with self.assertRaises(PermissionError):
            ac._route("PUT", "/api/nodes/project1/text1/text", {}, {"text": "hello"})
        ac.param_text_service.put_dat_text.assert_not_called()

    def test_code_bearing_routes_dispatch_when_exec_is_enabled(self):
        with mock.patch.dict(os.environ, {"TDMCP_BRIDGE_ALLOW_EXEC": "1"}):
            ac._route(
                "PATCH",
                "/api/nodes/project1/noise1/params/tx/mode",
                {},
                {"mode": "expression", "expr": "absTime.seconds"},
            )
            ac._route("PUT", "/api/nodes/project1/text1/text", {}, {"text": "hello"})
        ac.param_text_service.set_param_mode.assert_called_once_with(
            "/project1/noise1", "tx", "expression", "absTime.seconds", None
        )
        ac.param_text_service.put_dat_text.assert_called_once_with(
            "/project1/text1", "hello"
        )

    def test_exec_is_still_blocked_in_this_mode(self):
        # Sanity: the gate IS active here, so the routes above pass because they are
        # ungated — not because exec happens to be enabled.
        with self.assertRaises(PermissionError):
            ac._route("POST", "/api/exec", {}, {"script": "1"})


class EditorInsertErrorEnvelopeTests(unittest.TestCase):
    def test_typed_code_and_sanitized_rollback_report_are_preserved(self):
        report = {
            "status": "failed",
            "rollback": {"attempted": True, "succeeded": True},
        }
        exc = ac.editor_insert_service.EditorInsertError(
            "rewire_failed", "rewire failed and was compensated", report
        )
        self.assertEqual(
            ac._error_payload(exc),
            {
                "ok": False,
                "error": {
                    "code": "rewire_failed",
                    "message": "rewire failed and was compensated",
                    "details": report,
                },
            },
        )


class _StubBridge:
    path = "/project1/tdmcp_bridge"


class _StubWebserver:
    def parent(self):
        return _StubBridge()


class SelfGuardTests(unittest.TestCase):
    """A mutating request must not be able to rewrite the bridge's own component."""

    def tearDown(self):
        _clear_token_env()

    def _req(self, method, uri, data=None):
        req = {"method": method, "uri": uri, "Host": "127.0.0.1:9980"}
        if data is not None:
            req["data"] = data
        return req

    def test_delete_of_bridge_internal_op_is_forbidden(self):
        resp = ac.handle(
            self._req("DELETE", "/api/nodes/project1/tdmcp_bridge/webserver"),
            {},
            _StubWebserver(),
        )
        self.assertEqual(resp["statusCode"], 403)
        self.assertIn("bridge's own component", resp["data"])

    def test_patch_of_bridge_container_is_forbidden(self):
        resp = ac.handle(
            self._req(
                "PATCH",
                "/api/nodes/project1/tdmcp_bridge",
                data='{"parameters": {"Active": false}}',
            ),
            {},
            _StubWebserver(),
        )
        self.assertEqual(resp["statusCode"], 403)

    def test_create_inside_bridge_is_forbidden(self):
        resp = ac.handle(
            self._req(
                "POST",
                "/api/nodes",
                data='{"parent_path": "/project1/tdmcp_bridge", "type": "noiseTOP"}',
            ),
            {},
            _StubWebserver(),
        )
        self.assertEqual(resp["statusCode"], 403)

    def test_mutation_of_artist_network_is_allowed(self):
        with mock.patch.object(ac, "_route", return_value={}):
            resp = ac.handle(
                self._req("DELETE", "/api/nodes/project1/noise1"),
                {},
                _StubWebserver(),
            )
        self.assertEqual(resp["statusCode"], 200)

    def test_read_of_bridge_op_is_allowed(self):
        with mock.patch.object(ac, "_route", return_value={}):
            resp = ac.handle(
                self._req("GET", "/api/nodes/project1/tdmcp_bridge/webserver"),
                {},
                _StubWebserver(),
            )
        self.assertEqual(resp["statusCode"], 200)

    def test_no_webserver_is_a_noop_guard(self):
        with mock.patch.object(ac, "_route", return_value={}):
            resp = ac.handle(
                self._req("DELETE", "/api/nodes/project1/tdmcp_bridge/webserver"),
                {},
                None,
            )
        self.assertEqual(resp["statusCode"], 200)

    def test_nested_control_binding_to_bridge_is_forbidden(self):
        # A control-panel create targets the artist's own COMP, but a nested
        # bind_to writes a bridge parameter's expression — must be refused.
        body = (
            '{"controls": [{"name": "Off", "type": "toggle", '
            '"bind_to": ["/project1/tdmcp_bridge/webserver.active"]}]}'
        )
        resp = ac.handle(
            self._req("POST", "/api/nodes/project1/control_panel", data=body),
            {},
            _StubWebserver(),
        )
        self.assertEqual(resp["statusCode"], 403)

    def test_readonly_param_modes_batch_on_bridge_is_allowed(self):
        # POST /api/param_modes/batch only READS modes; a bridge path in its
        # body must not trip the mutation guard.
        body = '{"items": [{"path": "/project1/tdmcp_bridge/webserver"}]}'
        with mock.patch.object(ac, "_route", return_value={}):
            resp = ac.handle(
                self._req("POST", "/api/param_modes/batch", data=body),
                {},
                _StubWebserver(),
            )
        self.assertEqual(resp["statusCode"], 200)

    def test_binding_to_a_bridge_comp_parameter_is_forbidden(self):
        # bind_to a parameter ON the bridge COMP itself (dot separator, not slash).
        body = (
            '{"controls": [{"name": "X", "type": "toggle", '
            '"bind_to": ["/project1/tdmcp_bridge.Interactionid"]}]}'
        )
        resp = ac.handle(
            self._req("POST", "/api/nodes/project1/control_panel", data=body),
            {},
            _StubWebserver(),
        )
        self.assertEqual(resp["statusCode"], 403)

    def test_binding_to_an_artist_parameter_is_allowed(self):
        body = (
            '{"controls": [{"name": "X", "type": "slider", '
            '"bind_to": ["/project1/noise1.Gain"]}]}'
        )
        with mock.patch.object(ac, "_route", return_value={}):
            resp = ac.handle(
                self._req("POST", "/api/nodes/project1/control_panel", data=body),
                {},
                _StubWebserver(),
            )
        self.assertEqual(resp["statusCode"], 200)

    def test_duplicate_into_bridge_without_parent_is_forbidden(self):
        # No parent_path -> duplicate copies into the source's parent (the bridge).
        body = '{"source_path": "/project1/tdmcp_bridge/webserver"}'
        resp = ac.handle(
            self._req("POST", "/api/duplicate", data=body),
            {},
            _StubWebserver(),
        )
        self.assertEqual(resp["statusCode"], 403)

    def test_duplicate_of_bridge_op_to_artist_parent_is_allowed(self):
        body = (
            '{"source_path": "/project1/tdmcp_bridge/webserver", '
            '"parent_path": "/project1"}'
        )
        with mock.patch.object(ac, "_route", return_value={}):
            resp = ac.handle(
                self._req("POST", "/api/duplicate", data=body),
                {},
                _StubWebserver(),
            )
        self.assertEqual(resp["statusCode"], 200)

    def test_duplicate_of_artist_op_is_allowed(self):
        body = '{"source_path": "/project1/noise1"}'
        with mock.patch.object(ac, "_route", return_value={}):
            resp = ac.handle(
                self._req("POST", "/api/duplicate", data=body),
                {},
                _StubWebserver(),
            )
        self.assertEqual(resp["statusCode"], 200)

    def test_readonly_visual_parameter_inspect_on_bridge_is_allowed(self):
        body = '{"path": "/project1/tdmcp_bridge/webserver"}'
        with mock.patch.object(ac, "_route", return_value={}):
            resp = ac.handle(
                self._req("POST", "/api/editor/visual-parameters/inspect", data=body),
                {},
                _StubWebserver(),
            )
        self.assertEqual(resp["statusCode"], 200)

    # --- layout routes: the bridge COMP is an ordinary node of the artist's network,
    # its inside is off limits, and a mixed request still arranges the rest.

    def _layout_graph(self):
        def node(path, *children):
            return types.SimpleNamespace(
                path=path,
                id=path,
                OPType="baseCOMP" if children else "nullTOP",
                isCOMP=bool(children),
                children=list(children),
                docked=[],
                inputConnectors=[],
                nodeX=0,
                nodeY=0,
                nodeWidth=100,
                nodeHeight=50,
            )

        webserver = node("/project1/tdmcp_bridge/webserver")
        inner = node("/project1/tdmcp_bridge/modules", node("/project1/tdmcp_bridge/modules/x"))
        bridge = node("/project1/tdmcp_bridge", webserver, inner)
        sibling = node("/project1/tdmcp_bridge2", node("/project1/tdmcp_bridge2/a"))
        noise = node("/project1/noise1")
        root = node("/project1", bridge, noise, sibling)
        graph = {}
        pending = [root]
        while pending:
            current = pending.pop()
            graph[current.path] = current
            pending.extend(current.children)
        # An alias TD resolves to a bridge-internal node.
        graph["/project1/noise1/../tdmcp_bridge/webserver"] = webserver
        patcher = mock.patch.object(sys.modules["td"], "op", graph.get, create=True)
        patcher.start()
        self.addCleanup(patcher.stop)
        return graph

    def _post(self, uri, body):
        resp = ac.handle(
            self._req("POST", uri, data=json.dumps(body)), {}, _StubWebserver()
        )
        return resp["statusCode"], json.loads(resp["data"])

    def test_layout_moves_the_bridge_comp_but_never_its_inside(self):
        graph = self._layout_graph()
        inside = "/project1/tdmcp_bridge/webserver"
        alias = "/project1/noise1/../tdmcp_bridge/webserver"
        moved = [
            "/project1/noise1",
            "/project1/tdmcp_bridge",
            "/project1/tdmcp_bridge2/a",
        ]
        status, payload = self._post(
            "/api/layout",
            {"positions": {path: [200, 100] for path in [*moved, inside, alias]}},
        )
        self.assertEqual(status, 200)
        self.assertEqual(
            payload["data"], {"moved": moved, "missing": [], "skipped": [inside, alias]}
        )
        self.assertEqual([graph[path].nodeX for path in moved], [200, 200, 200])
        self.assertEqual(graph[inside].nodeX, 0)

    def test_layout_aimed_only_at_bridge_internals_is_forbidden(self):
        graph = self._layout_graph()
        for target in ([200, 100], "auto"):
            with self.subTest(target=target):
                status, payload = self._post(
                    "/api/layout",
                    {"positions": {"/project1/tdmcp_bridge/webserver": target}},
                )
                self.assertEqual(status, 403)
                self.assertEqual(payload["error"]["code"], "forbidden")
                self.assertIn("bridge's own component", payload["error"]["message"])
        self.assertEqual(graph["/project1/tdmcp_bridge/webserver"].nodeX, 0)

    def test_recursive_annotation_layout_arranges_around_the_bridge(self):
        graph = self._layout_graph()
        request = {"root_path": "/project1", "recursive": True}
        status, payload = self._post("/api/editor/annotation-layout/context", request)
        self.assertEqual(status, 200)
        context = payload["data"]
        self.assertEqual(
            [network["path"] for network in context["networks"]],
            ["/project1", "/project1/tdmcp_bridge2"],
        )
        self.assertEqual(context["skipped_networks"], ["/project1/tdmcp_bridge"])
        plans = [
            {
                "path": network["path"],
                "positions": {item["path"]: [300, 40] for item in network["nodes"]},
            }
            for network in context["networks"]
        ]
        status, payload = self._post(
            "/api/editor/annotation-layout/apply",
            {**request, "fingerprint": context["fingerprint"], "networks": plans},
        )
        self.assertEqual(status, 200, payload)
        self.assertEqual(payload["data"]["moved"], 4)
        self.assertEqual(graph["/project1/tdmcp_bridge"].nodeX, 300)
        self.assertEqual(graph["/project1/tdmcp_bridge/webserver"].nodeX, 0)

    def test_annotation_layout_rooted_in_the_bridge_reads_but_cannot_apply(self):
        self._layout_graph()
        for root in ("/project1/tdmcp_bridge", "/project1/tdmcp_bridge/modules"):
            with self.subTest(root=root):
                request = {"root_path": root, "recursive": True}
                status, payload = self._post(
                    "/api/editor/annotation-layout/context", request
                )
                self.assertEqual(status, 200)
                self.assertTrue(payload["data"]["networks"])
                # Even with no network path in the body for the generic guard to see.
                status, _payload = self._post(
                    "/api/editor/annotation-layout/apply",
                    {
                        **request,
                        "fingerprint": payload["data"]["fingerprint"],
                        "networks": [],
                    },
                )
                self.assertEqual(status, 403)


if __name__ == "__main__":
    unittest.main()

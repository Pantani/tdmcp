"""Script errors, GLSL compile logs and cook metrics that ignore idle ops."""

import os
import sys
import types
import unittest
from unittest import mock

_HERE = os.path.dirname(os.path.abspath(__file__))
_MODULES = os.path.abspath(os.path.join(_HERE, "..", "modules"))
if _MODULES not in sys.path:
    sys.path.insert(0, _MODULES)

_td_stub = types.ModuleType("td")
_td_stub.op = mock.MagicMock(name="op")
_td_stub.app = mock.MagicMock(name="app")
_td_stub.project = mock.MagicMock(name="project")
sys.modules.setdefault("td", _td_stub)

from mcp.controllers import api_controller  # noqa: E402
from mcp.services import analysis_service, api_service  # noqa: E402


class _Par:
    def __init__(self, value):
        self._value = value

    def eval(self):
        return self._value


class _Node:
    def __init__(self, path, op_type="noiseTOP", errors="", warnings="", script="", docked=()):
        self.path = path
        self.name = path.rsplit("/", 1)[-1]
        self.OPType = op_type
        self.docked = list(docked)
        self._texts = {"errors": errors, "warnings": warnings, "script": script}

    def errors(self, recurse=False):
        return self._texts["errors"]

    def warnings(self, recurse=False):
        return self._texts["warnings"]

    def scriptErrors(self, recurse=False):
        return self._texts["script"]


def _info_dat(target, text):
    return types.SimpleNamespace(
        OPType="infoDAT", text=text, par=types.SimpleNamespace(op=_Par(target))
    )


def _errors_of(node):
    with mock.patch.object(api_service, "op", lambda path: node):
        return api_service.get_node_errors(node.path)["errors"]


class NodeErrorEventTests(unittest.TestCase):
    def test_tracebacks_and_compiler_logs_are_not_broadcast(self):
        report = {
            "errors": [
                {"path": "/g", "message": "has compile errors", "type": "error", "info_log": "L3"},
                {"path": "/g", "message": "Traceback", "type": "error", "source": "script"},
            ]
        }
        with mock.patch.object(api_service, "get_node_errors", return_value=report):
            with mock.patch.object(api_controller.events, "broadcast") as broadcast:
                api_controller._emit_node_errors("ws", "/g")
        broadcast.assert_called_once_with(
            "ws", "node.error", {"path": "/g", "message": "has compile errors", "type": "error"}
        )


class NodeDiagnosticsTests(unittest.TestCase):
    def test_reports_callback_exception_as_script_error(self):
        trace = 'Traceback...\n  File "/p/exec1", line 3\nNameError: x'
        self.assertEqual(
            _errors_of(_Node("/p/exec1", "executeDAT", script=trace)),
            [{"path": "/p/exec1", "message": trace, "type": "error", "source": "script"}],
        )

    def test_does_not_repeat_script_error_already_in_errors(self):
        found = _errors_of(_Node("/p/a", errors="Error: boom (/p/a)", script="boom"))
        self.assertEqual(len(found), 1)
        self.assertNotIn("source", found[0])

    def test_attaches_compile_log_of_docked_info_dat(self):
        node = _Node("/p/glsl1", "glslmultiTOP", errors="has compile errors")
        node.docked = [_info_dat("other", "wrong op"), _info_dat(node, "ERROR: 0:12: 'foo'")]
        self.assertEqual(_errors_of(node)[0]["info_log"], "ERROR: 0:12: 'foo'")

    def test_compile_log_is_capped(self):
        node = _Node("/p/glsl1", "glslTOP", warnings="has compile errors")
        node.docked = [_info_dat("glsl1", "x" * 20000)]
        self.assertEqual(
            len(_errors_of(node)[0]["info_log"]), api_service._MAX_INFO_LOG_CHARS
        )

    def test_healthy_glsl_and_non_glsl_ops_carry_no_log(self):
        healthy = _Node("/p/glsl1", "glslTOP")
        healthy.docked = [_info_dat(healthy, "Compiled Successfully")]
        self.assertEqual(_errors_of(healthy), [])
        other = _Node("/p/noise1", errors="bad")
        other.docked = [_info_dat(other, "irrelevant")]
        self.assertNotIn("info_log", _errors_of(other)[0])

    def test_op_without_script_errors_method_still_reports(self):
        node = types.SimpleNamespace(
            path="/p/old", OPType="noiseTOP", errors=lambda recurse=False: "bad"
        )
        self.assertEqual(
            _errors_of(node), [{"path": "/p/old", "message": "bad", "type": "error"}]
        )


def _perf(children, frame=1000):
    root = types.SimpleNamespace(findChildren=lambda depth=None: children)
    clock = types.SimpleNamespace(frame=frame) if frame is not None else None
    with mock.patch.object(analysis_service, "op", lambda path: root), mock.patch.object(
        analysis_service.td, "absTime", clock, create=True
    ):
        return analysis_service.performance("/p", recursive=True)


def _cooked(path, frame, **metrics):
    return types.SimpleNamespace(path=path, cookAbsFrame=frame, **metrics)


class CookMetricsTests(unittest.TestCase):
    def test_sums_cpu_and_gpu_and_reads_total_cooks(self):
        result = _perf([_cooked("/p/a", 999, cpuCookTime=1.5, gpuCookTime=2.0, totalCooks=7)])
        self.assertEqual(
            result["nodes"][0],
            {
                "path": "/p/a",
                "cook_time_ms": 3.5,
                "cpu_cook_time_ms": 1.5,
                "gpu_cook_time_ms": 2.0,
                "cook_count": 7,
                "frames_since_cook": 1,
                "stale": False,
            },
        )

    def test_idle_op_is_stale_and_left_out_of_total(self):
        result = _perf(
            [_cooked("/p/live", 990, cpuCookTime=1.0), _cooked("/p/idle", 989, cpuCookTime=50.0)]
        )
        self.assertEqual([n["stale"] for n in result["nodes"]], [False, True])
        self.assertEqual(result["total_cook_time_ms"], 1.0)
        self.assertEqual(result["stale_count"], 1)

    def test_without_a_clock_nothing_is_stale(self):
        result = _perf([_cooked("/p/a", 1, cookTime=2.0)], frame=None)
        self.assertEqual(result["total_cook_time_ms"], 2.0)
        self.assertNotIn("frames_since_cook", result["nodes"][0])
        self.assertNotIn("cook_count", result["nodes"][0])


if __name__ == "__main__":
    unittest.main()

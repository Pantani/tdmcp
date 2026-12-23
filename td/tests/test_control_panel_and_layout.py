"""Unit tests for the control-panel and layout bridge routes.

Both must work with ``TDMCP_BRIDGE_ALLOW_EXEC=0`` without becoming a way to place code in
a parameter. Runs off-TD against small fakes. Stdlib only.
"""

import enum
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
_td_stub.op = lambda path: None
sys.modules.setdefault("td", _td_stub)
_TD = sys.modules["td"]

from mcp.controllers import api_controller as ac  # noqa: E402
from mcp.services import layout_service  # noqa: E402


class ParMode(enum.Enum):
    CONSTANT = 0
    EXPRESSION = 1


class FakePar:
    def __init__(self, name):
        self.name = name
        self.val = 0
        self.expr = ""
        self.mode = ParMode.CONSTANT

    def eval(self):
        return self.val


class FakePage:
    def __init__(self, name):
        self.name = name

    def _one(self, name, label=None):
        return [FakePar(name)]

    appendFloat = appendInt = appendToggle = appendMenu = appendPulse = appendStr = _one

    def appendRGB(self, name, label=None):  # noqa: N802 (TD name)
        return [FakePar(name + channel) for channel in "rgb"]


class FakeNode:
    def __init__(self, path, op_type, pars=(), parent=None):
        self.path = path
        self.OPType = op_type
        self.par = types.SimpleNamespace(**{name: FakePar(name) for name in pars})
        self.nodeX = self.nodeY = 0
        self.nodeWidth, self.nodeHeight = 130, 90
        self.docked = []
        self.children = []
        self._parent = parent
        if parent is not None:
            parent.children.append(self)

    def parent(self):
        return self._parent


class FakeComp(FakeNode):
    def __init__(self, path):
        super().__init__(path, "baseCOMP")
        self.customPages = []

    def appendCustomPage(self, name):  # noqa: N802 (TD name)
        page = FakePage(name)
        self.customPages.append(page)
        return page


class _RouteCase(unittest.TestCase):
    allow_exec = "0"

    def setUp(self):
        self.comp = FakeComp("/sys")
        self.blur = FakeNode("/sys/blur1", "blurTOP", ["size", "callbacks"], self.comp)
        self.level = FakeNode("/sys/level1", "levelTOP", ["r", "g", "b"], self.comp)
        self.shader = FakeNode("/sys/glsl1", "glslTOP", ["speed"], self.comp)
        nodes = (self.comp, self.blur, self.level, self.shader)
        self.graph = {node.path: node for node in nodes}
        for patcher in (
            mock.patch.object(_TD, "op", self.graph.get),
            mock.patch.dict(os.environ, {"TDMCP_BRIDGE_ALLOW_EXEC": self.allow_exec}),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def panel(self, *controls, path="sys"):
        body = {"page": "Controls", "controls": list(controls)}
        return ac._route("POST", "/api/nodes/%s/control_panel" % path, {}, body)

    def layout(self, positions, **extra):
        return ac._route("POST", "/api/layout", {}, {"positions": positions, **extra})


class ControlPanelExecOffTests(_RouteCase):
    def test_creates_and_binds_a_control(self):
        report = self.panel(
            {"name": "Blur amount", "min": 0, "max": 9, "default": 4, "bind_to": ["/sys/blur1.size"]}
        )
        self.assertEqual(report["warnings"], [])
        self.assertEqual(report["created"][0]["name"], "Bluramount")
        self.assertEqual(report["created"][0]["value"], 4)
        self.assertEqual(self.blur.par.size.expr, "op('/sys').par.Bluramount")
        self.assertIs(self.blur.par.size.mode, ParMode.EXPRESSION)

    def test_name_cannot_inject_into_the_expression(self):
        self.panel({"name": "x').destroy() #", "bind_to": ["/sys/blur1.size"]})
        self.assertEqual(self.blur.par.size.expr, "op('/sys').par.Xdestroy")

    def test_refuses_code_bearing_targets_but_keeps_the_control(self):
        report = self.panel(
            {"name": "A", "type": "string", "bind_to": ["/sys/blur1.callbacks", "/sys/glsl1.speed"]}
        )
        self.assertEqual(len(report["created"]), 1)
        self.assertEqual(report["bound"], [])
        self.assertEqual(len(report["warnings"]), 2)
        for warning in report["warnings"]:
            self.assertIn("TDMCP_BRIDGE_ALLOW_EXEC=0", warning)
        self.assertEqual(self.blur.par.callbacks.expr, "")
        self.assertEqual(self.shader.par.speed.expr, "")

    def test_rgb_binds_three_targets_and_rejects_other_counts(self):
        targets = ["/sys/level1.r", "/sys/level1.g", "/sys/level1.b"]
        report = self.panel(
            {"name": "Tint", "type": "rgb", "default": "#ff0000", "bind_to": targets}
        )
        self.assertEqual([b["control"] for b in report["bound"]], ["Tint[r]", "Tint[g]", "Tint[b]"])
        self.assertEqual(report["created"][0]["value"], 1.0)
        self.assertEqual(self.level.par.g.expr, "op('/sys').par.Tintg")
        report = self.panel({"name": "Tint", "type": "rgb", "bind_to": targets[:1]})
        self.assertIn("exactly 3 targets", report["warnings"][0])

    def test_bad_targets_become_warnings(self):
        report = self.panel(
            {"name": "A", "bind_to": ["nodot", "/gone.size", "/sys/blur1.nope"]},
            {"name": "Go", "type": "pulse", "bind_to": ["/sys/blur1.size"]},
        )
        self.assertEqual(len(report["created"]), 2)
        self.assertEqual(report["bound"], [])
        self.assertEqual(len(report["warnings"]), 4)

    def test_reuses_the_page_and_reports_unusable_comps(self):
        self.panel({"name": "A"})
        self.panel({"name": "B"})
        self.assertEqual(len(self.comp.customPages), 1)
        self.assertIn("not found", self.panel({"name": "A"}, path="gone")["fatal"])
        self.assertIn("not a COMP", self.panel({"name": "A"}, path="sys/blur1")["fatal"])

    def test_rejects_malformed_controls(self):
        with self.assertRaises(ValueError):
            self.panel("not an object")


class ControlPanelExecOnTests(_RouteCase):
    allow_exec = "1"

    def test_shader_targets_bind_when_code_is_allowed(self):
        report = self.panel({"name": "Speed", "bind_to": ["/sys/glsl1.speed"]})
        self.assertEqual(report["warnings"], [])
        self.assertEqual(self.shader.par.speed.expr, "op('/sys').par.Speed")


class LayoutTests(_RouteCase):
    def test_moves_nodes_with_their_docked_dats(self):
        docked = FakeNode("/sys/blur1_info", "infoDAT")
        docked.nodeX = 10
        self.blur.docked = [docked]
        report = self.layout({"/sys/blur1": [200, -140], "/gone": [0, 0]})
        self.assertEqual(report, {"moved": ["/sys/blur1"], "missing": ["/gone"], "skipped": []})
        self.assertEqual((self.blur.nodeX, self.blur.nodeY), (200, -140))
        self.assertEqual((docked.nodeX, docked.nodeY), (210, -140))
        self.layout({"/sys/blur1": [0, 0]}, include_docked=False)
        self.assertEqual(docked.nodeX, 210)

    def test_auto_takes_the_first_free_cell(self):
        self.layout({"/sys/blur1": "auto"})
        # level1 and glsl1 both sit in the first cell.
        self.assertEqual((self.blur.nodeX, self.blur.nodeY), (0, -200))

    def test_rejects_bad_positions_before_moving_anything(self):
        for bad in ([1], "left", [float("nan"), 0], [True, 0]):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.layout({"/sys/blur1": [5, 5], "/sys/level1": bad})
        self.assertEqual(self.blur.nodeX, 0)

    def test_protects_only_the_inside_of_the_given_comp(self):
        with self.assertRaises(layout_service.ProtectedLayoutError):
            layout_service.apply_layout({"/sys/blur1": [5, 5]}, protected_path="/sys")
        self.assertEqual(self.blur.nodeX, 0)
        report = layout_service.apply_layout(
            {"/sys": [5, 5], "/sys/blur1": [5, 5]}, protected_path="/sys"
        )
        self.assertEqual(
            report, {"moved": ["/sys"], "missing": [], "skipped": ["/sys/blur1"]}
        )
        self.assertEqual((self.comp.nodeX, self.blur.nodeX), (5, 0))


if __name__ == "__main__":
    unittest.main()

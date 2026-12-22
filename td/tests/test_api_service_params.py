"""Offline tests for structured parameter-apply failures (valid_values)."""

import os
import sys
import types
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_MODULES = os.path.abspath(os.path.join(_HERE, "..", "modules"))
if _MODULES not in sys.path:
    sys.path.insert(0, _MODULES)

# api_service does `import td; op = td.op; app = td.app; project = td.project`
# at import time, so the stub must carry all three before it is imported.
_td = sys.modules.get("td")
if _td is None:
    _td = types.ModuleType("td")
    sys.modules["td"] = _td
if not hasattr(_td, "op"):
    _td.op = lambda _path: None
if not hasattr(_td, "app"):
    _td.app = types.SimpleNamespace()
if not hasattr(_td, "project"):
    _td.project = types.SimpleNamespace()

from mcp.services import api_service as svc  # noqa: E402


class _Par:
    """Minimal stand-in for a TD Par: style is a plain string like real TD."""

    def __init__(self, style="Float", names=None, labels=None):
        self.style = style
        self.menuNames = names or []
        self.menuLabels = labels or []
        self.val = None


class _ParBag:
    def __init__(self, **pars):
        for name, par in pars.items():
            setattr(self, name, par)


class _Node:
    def __init__(self, op_type="cameraCOMP", **pars):
        self.type = op_type
        self.par = _ParBag(**pars)


class MenuValidValuesTests(unittest.TestCase):
    def test_returns_names_for_fixed_menu(self):
        par = _Par(style="Menu", names=["ortho", "perspective"])
        self.assertEqual(svc.menu_valid_values(par), ["ortho", "perspective"])

    def test_none_for_non_menu(self):
        self.assertIsNone(svc.menu_valid_values(_Par(style="Float")))

    def test_none_for_strmenu(self):
        # StrMenu accepts arbitrary strings, so it is never restricted.
        self.assertIsNone(svc.menu_valid_values(_Par(style="StrMenu", names=["a"])))


class ApplyParametersTests(unittest.TestCase):
    def test_menu_failure_carries_valid_values(self):
        node = _Node(projection=_Par(style="Menu", names=["ortho", "perspective"]))
        applied, failures = svc.apply_parameters(node, {"projection": "orthographic"})
        self.assertEqual(applied, [])
        self.assertEqual(failures[0]["name"], "projection")
        self.assertEqual(failures[0]["valid_values"], ["ortho", "perspective"])
        self.assertIn("valid: ortho, perspective", failures[0]["reason"])

    def test_valid_menu_value_applies(self):
        par = _Par(style="Menu", names=["ortho", "perspective"])
        node = _Node(projection=par)
        applied, failures = svc.apply_parameters(node, {"projection": "ortho"})
        self.assertEqual(applied, ["projection"])
        self.assertEqual(failures, [])
        self.assertEqual(par.val, "ortho")

    def test_non_menu_failure_has_no_valid_values(self):
        node = _Node(projection=_Par(style="Menu", names=["ortho"]))
        applied, failures = svc.apply_parameters(node, {"missing": 1})
        self.assertEqual(failures[0]["name"], "missing")
        self.assertNotIn("valid_values", failures[0])


class UpdateParametersReportTests(unittest.TestCase):
    def test_raises_parameter_apply_error_with_structured_report(self):
        node = _Node(projection=_Par(style="Menu", names=["ortho", "perspective"]))
        original_op = svc.op
        svc.op = lambda _path: node
        try:
            with self.assertRaises(svc.ParameterApplyError) as ctx:
                svc.update_parameters("/cam", {"projection": "orthographic"})
        finally:
            svc.op = original_op
        report = ctx.exception.report
        self.assertEqual(report["code"], "invalid_parameter_value")
        self.assertEqual(report["failures"][0]["valid_values"], ["ortho", "perspective"])
        # Still a ValueError subclass, so the controller maps it to a 4xx.
        self.assertIsInstance(ctx.exception, ValueError)


if __name__ == "__main__":
    unittest.main()

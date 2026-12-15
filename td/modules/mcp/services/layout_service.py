"""First-class node placement — survives TDMCP_BRIDGE_ALLOW_EXEC=0.

Promotes the two ``nodeX``/``nodeY`` scripts in ``src/tools/layout.ts`` off
``/api/exec`` to ``POST /api/layout``. ``positions`` maps a node path to ``[x, y]``,
or to ``"auto"`` for the first free grid cell among its siblings.

Cosmetic by nature, so a stale path is reported in ``missing`` instead of aborting the
rest. Reaches TD globals via ``import td`` INSIDE the function so the module imports
cleanly off-TD.
"""

import math

from mcp.services import api_service

AUTO = "auto"


def _is_coordinate(value):
    return (
        isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
    )


def _validate(positions):
    if not isinstance(positions, dict):
        raise ValueError("layout: 'positions' must be an object of path -> [x, y] or 'auto'.")
    for path, target in positions.items():
        explicit = (
            isinstance(target, list) and len(target) == 2 and all(map(_is_coordinate, target))
        )
        if target != AUTO and not explicit:
            raise ValueError("layout: position for %s must be [x, y] or 'auto'." % path)


def _shift_docked(node, dx, dy):
    """Docked DATs do not follow programmatic moves, so carry them by the same delta."""
    for docked in getattr(node, "docked", None) or []:
        try:
            docked.nodeX += dx
            docked.nodeY += dy
        except Exception:  # noqa: BLE001, S110
            pass


def apply_layout(positions, include_docked=True):
    """Move each node and return ``{moved, missing}`` path lists."""
    import td

    _validate(positions)
    report = {"moved": [], "missing": []}
    for path, target in positions.items():
        node = td.op(path)
        if node is None:
            report["missing"].append(path)
            continue
        x, y = api_service._auto_position(node.parent(), ignore=node) if target == AUTO else target
        dx, dy = x - node.nodeX, y - node.nodeY
        node.nodeX = x
        node.nodeY = y
        if include_docked:
            _shift_docked(node, dx, dy)
        report["moved"].append(path)
    return report

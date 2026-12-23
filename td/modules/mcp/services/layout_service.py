"""First-class node placement — survives TDMCP_BRIDGE_ALLOW_EXEC=0.

Promotes the two ``nodeX``/``nodeY`` scripts in ``src/tools/layout.ts`` off
``/api/exec`` to ``POST /api/layout``. ``positions`` maps a node path to ``[x, y]``,
or to ``"auto"`` for the first free grid cell among its siblings.

Cosmetic by nature, so a stale path is reported in ``missing`` instead of aborting the
rest. Nodes inside ``protected_path`` (the bridge's own COMP) are never moved: they are
listed in ``skipped``, or the request is refused when it names nothing else. The COMP
itself sits in the artist's network, so it can move.

Reaches TD globals via ``import td`` INSIDE the function so the module imports cleanly
off-TD.
"""

import math

from mcp.services import api_service
from mcp.services.layout_guard import ProtectedLayoutError, is_inside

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


def _move(node, target, include_docked):
    x, y = api_service._auto_position(node.parent(), ignore=node) if target == AUTO else target
    dx, dy = x - node.nodeX, y - node.nodeY
    node.nodeX = x
    node.nodeY = y
    if include_docked:
        _shift_docked(node, dx, dy)


def _classify(node, protected_path):
    if node is None:
        return "missing"
    return "skipped" if is_inside(node, protected_path) else "moved"


def apply_layout(positions, include_docked=True, protected_path=None):
    """Move each node and return ``{moved, missing, skipped}`` path lists."""
    import td

    _validate(positions)
    nodes = {path: td.op(path) for path in positions}
    report = {"moved": [], "missing": [], "skipped": []}
    for path, node in nodes.items():
        report[_classify(node, protected_path)].append(path)
    if nodes and len(report["skipped"]) == len(nodes):
        raise ProtectedLayoutError(protected_path)
    for path in report["moved"]:
        _move(nodes[path], positions[path], include_docked)
    return report

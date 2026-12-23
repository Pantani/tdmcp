"""Recursive network analysis: errors, topology and performance."""

import td

from mcp.services import api_service

op = td.op  # TD globals are not available inside imported modules; reach via td


def errors(path):
    return api_service.get_node_errors(path, recursive=True)


def topology(path, recursive=False):
    root = op(path)
    if root is None:
        return {"nodes": [], "connections": []}
    nodes, connections = [], []
    if not hasattr(root, "findChildren"):
        children = []
    elif recursive:
        children = root.findChildren()  # all descendants
    else:
        children = root.findChildren(depth=1)  # direct children only
    for child in children:
        nodes.append(
            {"path": child.path, "type": api_service.op_type(child), "name": child.name}
        )
        for index, connector in enumerate(getattr(child, "inputConnectors", [])):
            # `connector.connections` yields the source-side output Connectors; each
            # carries its own `.index` (the source output index) and `.owner` (the op).
            for source in getattr(connector, "connections", []):
                owner = getattr(source, "owner", None)
                if owner is None:
                    continue
                connections.append(
                    {
                        "source_path": owner.path,
                        "source_output": int(getattr(source, "index", 0) or 0),
                        "target_path": child.path,
                        "target_input": index,
                    }
                )
    return {"nodes": nodes, "connections": connections}


# cookTime is the duration of the LAST cook, however long ago that was. An op that
# has not cooked within this many frames costs nothing now, so it is marked stale.
_STALE_AFTER_FRAMES = 10


def _number(node, *names):
    """First readable numeric attribute among `names`, else None."""
    for name in names:
        try:
            value = getattr(node, name, None)
            if value is not None:
                return float(value)
        except Exception:  # noqa: BLE001
            continue
    return None


def _cook_metrics(node, abs_frame):
    # TouchDesigner reports all of these in milliseconds; cookTime is the
    # deprecated name of cpuCookTime.
    cpu = _number(node, "cpuCookTime", "cookTime") or 0.0
    gpu = _number(node, "gpuCookTime") or 0.0
    entry = {
        "path": node.path,
        "cook_time_ms": cpu + gpu,
        "cpu_cook_time_ms": cpu,
        "gpu_cook_time_ms": gpu,
        "stale": False,
    }
    cooks = _number(node, "totalCooks")
    if cooks is not None:
        entry["cook_count"] = int(cooks)
    last_cook = _number(node, "cookAbsFrame")
    if abs_frame is not None and last_cook is not None:
        age = max(0, int(abs_frame - last_cook))
        entry["frames_since_cook"] = age
        entry["stale"] = age > _STALE_AFTER_FRAMES
    return entry


def performance(path, recursive=False):
    """Per-node cook cost (CPU + GPU). The total counts only ops cooking now."""
    root = op(path)  # noqa: F821
    if root is None:
        return {"nodes": [], "total_cook_time_ms": 0.0, "stale_count": 0}
    if not hasattr(root, "findChildren"):
        children = []
    elif recursive:
        children = root.findChildren()  # all descendants (cook time of nested nodes too)
    else:
        children = root.findChildren(depth=1)  # direct children only
    abs_frame = _number(getattr(td, "absTime", None), "frame")
    nodes = [_cook_metrics(child, abs_frame) for child in children]
    active = [node["cook_time_ms"] for node in nodes if not node["stale"]]
    return {
        "nodes": nodes,
        "total_cook_time_ms": sum(active, 0.0),
        "stale_count": len(nodes) - len(active),
    }

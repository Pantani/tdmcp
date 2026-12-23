"""Keeps the layout services out of the bridge's own component. No TD dependency."""


class ProtectedLayoutError(PermissionError):
    """The request only targets the inside of the bridge's own component (HTTP 403)."""

    status = 403

    def __init__(self, protected_path):
        super().__init__(
            "Forbidden: refusing to arrange nodes inside the tdmcp bridge's own "
            "component (%s)." % protected_path
        )


def is_inside(node, protected_path):
    """True for a node strictly inside ``protected_path``, never for that COMP itself.

    Compares the resolved node's own path, so an alias like ``/a/../a/b`` can't slip past.
    """
    return bool(protected_path) and str(node.path).startswith(protected_path + "/")

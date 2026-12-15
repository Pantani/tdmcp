"""First-class control panel build — survives TDMCP_BRIDGE_ALLOW_EXEC=0.

Promotes the ``create_control_panel`` script off ``/api/exec`` to
``POST /api/nodes/<path…>/control_panel``: append custom parameters to a COMP and
bind each one to the node parameters it drives.

A binding is an expression, but never a caller-supplied one: the bridge builds
``op('<comp>').par.<Name>`` itself, from the resolved COMP's own path and the name of
the parameter it just created. ``target_guard`` lets the router refuse targets that
would carry code (``callbacks``, ``expr``, …), matching the generic update route.

Pure functions; reach TD globals via ``import td`` INSIDE each function so the module
imports cleanly off-TD. Per-control problems are collected as warnings (fail-forward).
"""

_RGB = "rgb"
_APPENDERS = {
    "float": "appendFloat",
    "int": "appendInt",
    "toggle": "appendToggle",
    "menu": "appendMenu",
    _RGB: "appendRGB",
    "pulse": "appendPulse",
    "string": "appendStr",
}


def parameter_name(label):
    """TD custom names are one leading capital, then lowercase letters/digits only."""
    name = "".join(ch for ch in str(label) if ch.isascii() and ch.isalnum()) or "Par"
    if not name[0].isalpha():
        name = "P" + name
    return name[0].upper() + name[1:].lower()


def _parse_rgb(value):
    """``#rrggbb`` or an ``[r, g, b]`` list of 0..1 floats; None when it is neither."""
    try:
        if isinstance(value, (list, tuple)) and len(value) >= 3:
            return [float(channel) for channel in value[:3]]
        text = str(value).strip().lstrip("#")
        if len(text) == 6:
            return [int(text[i : i + 2], 16) / 255.0 for i in (0, 2, 4)]
    except (TypeError, ValueError):
        pass
    return None


def _set_default(par, value):
    par.default = value
    par.val = value


def _configure_number(pars, spec):
    par = pars[0]
    low, high, default = spec.get("min"), spec.get("max"), spec.get("default")
    if low is not None:
        par.normMin = low
        par.min = low
        par.clampMin = True
    if high is not None:
        par.normMax = high
        par.max = high
        par.clampMax = True
    if default is not None:
        _set_default(par, default)


def _configure_toggle(pars, spec):
    if spec.get("default") is not None:
        _set_default(pars[0], bool(spec["default"]))


def _configure_menu(pars, spec):
    items = [str(item) for item in spec.get("menu_items") or []]
    if items:
        pars[0].menuNames = items
        pars[0].menuLabels = items
    if spec.get("default") is not None and str(spec["default"]) in items:
        _set_default(pars[0], str(spec["default"]))


def _configure_string(pars, spec):
    if spec.get("default") is not None:
        _set_default(pars[0], str(spec["default"]))


def _configure_rgb(pars, spec):
    channels = _parse_rgb(spec.get("default"))
    for par, value in zip(pars, channels or []):
        _set_default(par, value)


_CONFIGURERS = {
    "float": _configure_number,
    "int": _configure_number,
    "toggle": _configure_toggle,
    "menu": _configure_menu,
    "string": _configure_string,
    _RGB: _configure_rgb,
}


def _resolve_target(op, target, target_guard):
    """Return the target parameter, or raise ValueError with the reason it is unusable."""
    node_path, dot, par_name = str(target).rpartition(".")
    if not dot or not node_path:
        raise ValueError("Invalid bind target '%s' (expected 'nodePath.parName')." % target)
    node = op(node_path)
    if node is None:
        raise ValueError("Bind target node not found: %s" % node_path)
    par = getattr(node.par, par_name, None)
    if par is None:
        raise ValueError("Bind target parameter not found: %s" % target)
    if target_guard is not None:
        # Judge the resolved parameter's own name, not the spelling the caller used.
        op_type = getattr(node, "OPType", None) or getattr(node, "type", "")
        target_guard(op_type, getattr(par, "name", par_name))
    return par


def _bind(op, comp, source, label, target, report, target_guard):
    try:
        par = _resolve_target(op, target, target_guard)
        par.expr = "op(%r).par.%s" % (comp.path, source.name)
        # ParMode is not importable everywhere; derive the enum from a live parameter.
        par.mode = type(par.mode).EXPRESSION
        report["bound"].append({"control": label, "target": str(target)})
    except Exception as exc:  # noqa: BLE001
        report["warnings"].append("Failed to bind '%s' to '%s': %s" % (label, target, exc))


def _bind_all(op, comp, pars, name, spec, report, target_guard):
    targets = spec.get("bind_to") or []
    kind = spec.get("type", "float")
    if not targets:
        return
    if kind == "pulse":
        report["warnings"].append(
            "bind_to ignored for '%s' (a pulse control cannot drive a single parameter)."
            % spec["name"]
        )
        return
    if kind != _RGB:
        for target in targets:
            _bind(op, comp, pars[0], name, target, report, target_guard)
        return
    if len(targets) != 3:
        report["warnings"].append(
            "bind_to for '%s' (rgb) must have exactly 3 targets, got %d."
            % (spec["name"], len(targets))
        )
        return
    for channel, par, target in zip(_RGB, pars, targets):
        _bind(op, comp, par, "%s[%s]" % (name, channel), target, report, target_guard)


def _add_control(op, comp, page, spec, report, target_guard):
    kind = spec.get("type", "float")
    if kind not in _APPENDERS:
        report["warnings"].append("Unknown control type '%s' for '%s'." % (kind, spec["name"]))
        return
    name = parameter_name(spec["name"])
    pars = getattr(page, _APPENDERS[kind])(name, label=spec.get("label") or spec["name"])
    configure = _CONFIGURERS.get(kind)
    if configure is not None:
        configure(pars, spec)
    report["created"].append(
        {
            "control": spec["name"],
            "name": name,
            "type": kind,
            "pars": [par.name for par in pars],
            "value": pars[0].eval(),
        }
    )
    _bind_all(op, comp, pars, name, spec, report, target_guard)


def _find_or_add_page(comp, name):
    for page in comp.customPages:
        if page.name == name:
            return page
    return comp.appendCustomPage(name)


def build_control_panel(path, page_name, controls, target_guard=None):
    """Append ``controls`` to ``page_name`` on the COMP at ``path`` and bind them.

    Returns ``{comp, page, created, bound, warnings}``, plus ``fatal`` when the COMP is
    unusable. ``target_guard(op_type, par_name)`` raises to refuse one bind target.
    """
    import td

    if not isinstance(page_name, str) or not page_name.strip():
        raise ValueError("control_panel: 'page' must be a non-empty string.")
    if not isinstance(controls, list) or not all(
        isinstance(spec, dict) and isinstance(spec.get("name"), str) for spec in controls
    ):
        raise ValueError("control_panel: 'controls' must be a list of objects with a 'name'.")

    report = {"comp": path, "page": page_name, "created": [], "bound": [], "warnings": []}
    comp = td.op(path)
    if comp is None:
        report["fatal"] = "COMP not found: %s" % path
        return report
    if not hasattr(comp, "appendCustomPage"):
        report["fatal"] = "%s is not a COMP, so it cannot hold custom parameters." % path
        return report

    page = _find_or_add_page(comp, page_name)
    for spec in controls:
        try:
            _add_control(td.op, comp, page, spec, report, target_guard)
        except Exception as exc:  # noqa: BLE001
            report["warnings"].append("Failed to create control '%s': %s" % (spec["name"], exc))
    return report

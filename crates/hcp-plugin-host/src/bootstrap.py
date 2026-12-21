# SPDX-FileCopyrightText: 2026 baitang_bt
#
# SPDX-License-Identifier: MPL-2.0

class PermissionDenied(Exception):
    """Raised when a plugin calls a capability it was not granted."""


class Command:
    """One plugin command. `run`, `enabled`, and `checked` may be methods."""

    def __init__(self, id, title, group="plugin", run=None, enabled=None, checked=None, shortcut=None):
        self.id = id
        self.title = title
        self.group = group
        self.run = run
        self.enabled = enabled
        self.checked = checked
        self.shortcut = shortcut


class RailButton:
    """One left-rail button. Clicking it runs `command`."""

    def __init__(self, id, title, icon, command):
        self.id = id
        self.title = title
        self.icon = icon
        self.command = command


def _shell(payload):
    """Calls the host shell and raises when the shell reports a failure."""
    raw = _hcp_shell(_json_dumps(payload))
    result = _json_loads(raw)
    if not result.get("ok"):
        raise RuntimeError(result.get("error") or "宿主调用失败")
    return result


class _Commands:
    """Commands registered by one plugin."""

    def __init__(self):
        self._items = {}

    def add(self, command):
        """Records one command and tells the host its id, title, group, and shortcut."""
        self._items[command.id] = command
        _hcp_command_add(_json_dumps({
            "id": command.id,
            "title": command.title,
            "group": command.group,
            "shortcut": command.shortcut,
        }))

    def add_group(self, id, title, group="plugin"):
        """Records a menu group. The shell maps the group id to its own menu."""
        _hcp_command_add(_json_dumps({"id": id, "title": title, "group": group, "kind": "group"}))

    def add_separator(self, group):
        """Records a menu separator inside one group."""
        _hcp_command_add(_json_dumps({"id": "", "title": "", "group": group, "kind": "separator"}))

    def get(self, id):
        """Returns a command this plugin already added."""
        return self._items.get(id)


class _Rail:
    """Left-rail buttons for one plugin."""

    def __init__(self):
        self._items = []

    def add(self, button):
        """Registers one rail button. The command must belong to this plugin."""
        command = button.command
        command_id = command.id if isinstance(command, Command) else str(command)
        if command_id not in plugin.commands._items:
            raise RuntimeError("左侧栏按钮必须指向本插件的命令")
        self._items.append(button)
        _hcp_rail_add(_json_dumps({
            "id": button.id,
            "title": button.title,
            "icon": button.icon,
            "command": command_id,
        }))


class _Preferences(dict):
    """Plugin preferences that the shell keeps between sessions."""

    def __init__(self, plugin_id):
        super().__init__()
        self._plugin_id = plugin_id
        loaded = _shell({"op": "preferences.get", "plugin": plugin_id}).get("data") or {}
        super().update(loaded)

    def __setitem__(self, key, value):
        super().__setitem__(key, value)
        self._save()

    def setdefault(self, key, default=None):
        """Returns the stored value, or saves and returns `default`."""
        if key not in self:
            self[key] = default
        return self[key]

    def _save(self):
        _shell({"op": "preferences.set", "plugin": self._plugin_id, "data": dict(self)})


class _PluginData(dict):
    """Per-document data for one plugin."""

    def __init__(self, plugin_id):
        super().__init__()
        self._plugin_id = plugin_id
        loaded = _shell({"op": "plugin_data.get", "plugin": plugin_id}).get("data") or {}
        super().update(loaded)

    def __setitem__(self, key, value):
        super().__setitem__(key, value)
        _shell({"op": "plugin_data.set", "plugin": self._plugin_id, "data": dict(self)})


class _Layers:
    """Layer list of the current document."""

    def __init__(self, document):
        self._document = document

    @property
    def active(self):
        """Id of the active layer."""
        _hcp_require("document.read")
        snap = _shell({"op": "document.snapshot"})
        return snap.get("active")

    def add(self, name=""):
        """Adds a layer and returns its id."""
        _hcp_require("document.write")
        return _shell({"op": "layer.new", "name": name}).get("id")

    def delete(self, layer):
        """Deletes one layer."""
        _hcp_require("document.write")
        _shell({"op": "layer.delete", "id": layer})

    def duplicate(self, layer):
        """Duplicates one layer and returns the new id."""
        _hcp_require("document.write")
        return _shell({"op": "layer.duplicate", "id": layer}).get("id")

    def merge_down(self, layer):
        """Merges one layer into the layer below."""
        _hcp_require("document.write")
        _shell({"op": "layer.merge_down", "id": layer})


class _Selection:
    """Selection commands on the current document."""

    def all(self):
        """Selects the whole canvas."""
        _hcp_require("document.write")
        _shell({"op": "selection.all"})

    def none(self):
        """Clears the selection."""
        _hcp_require("document.write")
        _shell({"op": "selection.none"})

    def invert(self):
        """Inverts the selection."""
        _hcp_require("document.write")
        _shell({"op": "selection.invert"})


class _Transaction:
    """Nested transactions join the outermost one."""

    def __init__(self, title):
        self.title = title

    def __enter__(self):
        _shell({"op": "transaction.begin", "title": self.title})
        return self

    def __exit__(self, exc_type, exc, tb):
        if exc_type is None:
            _shell({"op": "transaction.commit"})
        else:
            _shell({"op": "transaction.rollback"})
        return False


class _Document:
    """Current document proxy. Handles are not stored."""

    def __init__(self):
        self.layers = _Layers(self)
        self.selection = _Selection()
        self.plugin_data = _PluginData(plugin.id)

    def transaction(self, title):
        """Groups several writes into one undo step."""
        return _Transaction(title)

    def undo(self):
        """Undoes the latest document step."""
        _hcp_require("document.write")
        _shell({"op": "document.undo"})

    def redo(self):
        """Redoes the latest undone step."""
        _hcp_require("document.write")
        _shell({"op": "document.redo"})


class _Ui:
    """Declarative dialogs drawn by the shell."""

    def dialog(self, tree):
        """Shows a control tree and returns the shell result."""
        return _shell({"op": "ui.dialog", "tree": tree})

    def alert(self, text, buttons=None):
        """Shows an alert."""
        return _shell({"op": "ui.alert", "text": str(text), "buttons": buttons or ["OK"]})

    def notify(self, text):
        """Shows a short notice. Does not wait for a click."""
        _shell({"op": "ui.notify", "text": str(text)})

    def confirm(self, text):
        """Shows a confirm box and returns whether the user accepted."""
        return bool(_shell({"op": "ui.confirm", "text": str(text)}).get("confirmed"))


class _CommandsRun:
    """Host commands a plugin may invoke."""

    def run(self, command_id):
        """Runs one public host command."""
        _hcp_require("document.write")
        mapping = {
            "document.undo": "document.undo",
            "document.redo": "document.redo",
            "document.save": "document.save",
            "document.export": "document.export",
            "layer.new": "layer.new",
            "layer.delete": "layer.delete",
            "layer.duplicate": "layer.duplicate",
            "layer.merge_down": "layer.merge_down",
            "selection.all": "selection.all",
            "selection.none": "selection.none",
            "selection.invert": "selection.invert",
            "edit.cut": "edit.cut",
            "edit.copy": "edit.copy",
            "edit.paste": "edit.paste",
        }
        op = mapping.get(command_id)
        if op is None:
            raise RuntimeError("宿主没有这条命令")
        if command_id == "document.export":
            _hcp_require("document.export")
        _shell({"op": op})


class _Plugin:
    """The plugin object passed to activate and deactivate."""

    def __init__(self, plugin_id, version):
        self.id = plugin_id
        self.version = version
        self.preferences = _Preferences(plugin_id)
        self.commands = _Commands()
        self.rail = _Rail()
        self.panels = None
        self.tools = None
        self.formats = None


class _App:
    """Application object visible to the plugin."""

    def __init__(self):
        self.ui = _Ui()
        self.commands = _CommandsRun()

    @property
    def document(self):
        """Current document. Requires document.read."""
        _hcp_require("document.read")
        return _Document()

    def log(self, text):
        """Writes one host log line."""
        _hcp_log(str(text))


def _hcp_enabled(command_id):
    """Returns whether the command is currently enabled."""
    command = plugin.commands.get(command_id)
    if command is None:
        return False
    if command.enabled is None:
        return True
    if callable(command.enabled):
        return bool(command.enabled())
    return bool(command.enabled)


def _hcp_run(command_id):
    """Runs one command inside an implicit transaction."""
    command = plugin.commands.get(command_id)
    if command is None or command.run is None:
        raise RuntimeError("command missing")
    if not _hcp_enabled(command_id):
        raise RuntimeError("命令当前不可用")
    _shell({"op": "transaction.begin", "title": command.title})
    try:
        command.run()
    except Exception:
        _shell({"op": "transaction.rollback"})
        raise
    _shell({"op": "transaction.commit"})


def _json_dumps(value):
    """Encodes a JSON value. Pyawa has no json module."""
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, str):
        return _json_quote(value)
    if isinstance(value, int) or isinstance(value, float):
        return str(value)
    if isinstance(value, list) or isinstance(value, tuple):
        parts = []
        for item in value:
            parts.append(_json_dumps(item))
        return "[" + ",".join(parts) + "]"
    if isinstance(value, dict):
        parts = []
        for key in value:
            parts.append(_json_quote(str(key)) + ":" + _json_dumps(value[key]))
        return "{" + ",".join(parts) + "}"
    return _json_quote(str(value))


def _json_quote(text):
    """Quotes one JSON string."""
    out = "\""
    for ch in text:
        if ch == "\"" or ch == "\\":
            out = out + "\\" + ch
        elif ch == "\n":
            out = out + "\\n"
        elif ch == "\r":
            out = out + "\\r"
        elif ch == "\t":
            out = out + "\\t"
        else:
            out = out + ch
    return out + "\""


def _json_loads(text):
    """Decodes one JSON value produced by the host."""
    state = {"i": 0, "s": text}
    return _json_value(state)


def _json_skip(state):
    """Skips JSON whitespace."""
    text = state["s"]
    while state["i"] < len(text) and text[state["i"]] in " \n\r\t":
        state["i"] = state["i"] + 1


def _json_value(state):
    """Reads the next JSON value."""
    _json_skip(state)
    text = state["s"]
    ch = text[state["i"]]
    if ch == "{":
        return _json_object(state)
    if ch == "[":
        return _json_array(state)
    if ch == "\"":
        return _json_string(state)
    if text[state["i"]:state["i"] + 4] == "true":
        state["i"] = state["i"] + 4
        return True
    if text[state["i"]:state["i"] + 5] == "false":
        state["i"] = state["i"] + 5
        return False
    if text[state["i"]:state["i"] + 4] == "null":
        state["i"] = state["i"] + 4
        return None
    return _json_number(state)


def _json_object(state):
    """Reads a JSON object."""
    state["i"] = state["i"] + 1
    result = {}
    _json_skip(state)
    if state["s"][state["i"]] == "}":
        state["i"] = state["i"] + 1
        return result
    while True:
        key = _json_string(state)
        _json_skip(state)
        state["i"] = state["i"] + 1
        result[key] = _json_value(state)
        _json_skip(state)
        if state["s"][state["i"]] == "}":
            state["i"] = state["i"] + 1
            return result
        state["i"] = state["i"] + 1


def _json_array(state):
    """Reads a JSON array."""
    state["i"] = state["i"] + 1
    result = []
    _json_skip(state)
    if state["s"][state["i"]] == "]":
        state["i"] = state["i"] + 1
        return result
    while True:
        result.append(_json_value(state))
        _json_skip(state)
        if state["s"][state["i"]] == "]":
            state["i"] = state["i"] + 1
            return result
        state["i"] = state["i"] + 1


def _json_string(state):
    """Reads a JSON string."""
    state["i"] = state["i"] + 1
    text = state["s"]
    out = ""
    while state["i"] < len(text):
        ch = text[state["i"]]
        state["i"] = state["i"] + 1
        if ch == "\"":
            return out
        if ch == "\\":
            esc = text[state["i"]]
            state["i"] = state["i"] + 1
            if esc == "n":
                out = out + "\n"
            elif esc == "r":
                out = out + "\r"
            elif esc == "t":
                out = out + "\t"
            else:
                out = out + esc
        else:
            out = out + ch
    return out


def _json_number(state):
    """Reads a JSON number."""
    text = state["s"]
    start = state["i"]
    if text[state["i"]] == "-":
        state["i"] = state["i"] + 1
    while state["i"] < len(text) and text[state["i"]] in "0123456789.eE+-":
        state["i"] = state["i"] + 1
    raw = text[start:state["i"]]
    if "." in raw or "e" in raw or "E" in raw:
        return float(raw)
    return int(raw)


def _hcp_make_plugin(plugin_id, version):
    """Creates the plugin and app objects for this instance."""
    global plugin, app
    plugin = _Plugin(plugin_id, version)
    app = _App()

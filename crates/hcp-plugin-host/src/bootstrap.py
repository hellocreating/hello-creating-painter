# SPDX-FileCopyrightText: 2026 baitang_bt
#
# SPDX-License-Identifier: MPL-2.0

class PermissionDenied(Exception):
    """Raised when a plugin calls a capability it was not granted."""


class Cancelled(Exception):
    """Raised when the user cancels a task or a file choice."""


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


class Tool:
    """One plugin tool. `on_pointer` receives PointerSample dictionaries."""

    def __init__(self, id, title, icon, on_pointer):
        self.id = id
        self.title = title
        self.icon = icon
        self.on_pointer = on_pointer


class Importer:
    """One plugin importer. `probe` scores a header. `load` receives a stream."""

    def __init__(self, id, extensions, probe, load):
        self.id = id
        self.extensions = extensions
        self.probe = probe
        self.load = load


class Exporter:
    """One plugin exporter. `save` writes the current document to a stream."""

    def __init__(self, id, extensions, save):
        self.id = id
        self.extensions = extensions
        self.save = save


class PointerSample:
    """One pointer sample in document pixels."""

    def __init__(self, data):
        data = data or {}
        self.phase = data.get("phase") or "move"
        self.x = data.get("x") or 0
        self.y = data.get("y") or 0
        self.pressure = data.get("pressure")
        if self.pressure is None:
            self.pressure = 0.5
        self.speed = data.get("speed") or 0
        self.tilt_x = data.get("tilt_x") or 0
        self.tilt_y = data.get("tilt_y") or 0
        self.time = data.get("time") or 0
        self.pointer_type = data.get("pointer_type") or "mouse"
        self.eraser = bool(data.get("eraser"))

    def as_dict(self):
        """Returns the sample as a plain dictionary for the shell."""
        return {
            "phase": self.phase,
            "x": self.x,
            "y": self.y,
            "pressure": self.pressure,
            "speed": self.speed,
            "tilt_x": self.tilt_x,
            "tilt_y": self.tilt_y,
            "time": self.time,
            "pointer_type": self.pointer_type,
            "eraser": self.eraser,
        }


class _SampleBatch:
    """One batch of stroke samples. The handler reads `batch.samples`."""

    def __init__(self, samples):
        self.samples = samples


def _shell(payload):
    """Calls the host shell and raises when the shell reports a failure."""
    raw = _hcp_shell(_json_dumps(payload))
    result = _json_loads(raw)
    if not result.get("ok"):
        error = result.get("error") or "宿主调用失败"
        if error == "宿主不支持这项操作":
            raise RuntimeError("Unsupported")
        if error == "Cancelled":
            raise Cancelled("Cancelled")
        raise RuntimeError(error)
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
    """Per-document data for one plugin. Construction does not touch the board."""

    def __init__(self, plugin_id):
        super().__init__()
        self._plugin_id = plugin_id
        self._loaded = False

    def _ensure(self):
        """Loads document plugin data on first use. Gallery enable has no board yet."""
        if self._loaded:
            return
        loaded = _shell({"op": "plugin_data.get", "plugin": self._plugin_id}).get("data") or {}
        super().update(loaded)
        self._loaded = True

    def __getitem__(self, key):
        """Reads one key after the document data is loaded."""
        self._ensure()
        return super().__getitem__(key)

    def get(self, key, default=None):
        """Returns one key, or `default` when it is missing."""
        self._ensure()
        return super().get(key, default)

    def __contains__(self, key):
        """True when the loaded document data has this key."""
        self._ensure()
        return super().__contains__(key)

    def __iter__(self):
        """Iterates keys after the document data is loaded."""
        self._ensure()
        return super().__iter__()

    def __len__(self):
        """Number of keys in the loaded document data."""
        self._ensure()
        return super().__len__()

    def keys(self):
        """Loaded keys."""
        self._ensure()
        return super().keys()

    def items(self):
        """Loaded key and value pairs."""
        self._ensure()
        return super().items()

    def values(self):
        """Loaded values."""
        self._ensure()
        return super().values()

    def __setitem__(self, key, value):
        """Writes one key and saves the document data."""
        self._ensure()
        super().__setitem__(key, value)
        _shell({"op": "plugin_data.set", "plugin": self._plugin_id, "data": dict(self)})


class _Tools:
    """Tools registered by one plugin."""

    def __init__(self):
        self._items = {}

    def add(self, tool):
        """Records one tool and tells the host its id and title."""
        self._items[tool.id] = tool
        _hcp_tool_add(_json_dumps({"id": tool.id, "title": tool.title, "icon": tool.icon}))

    def get(self, id):
        """Returns a tool this plugin already added."""
        return self._items.get(id)

    def select(self, tool):
        """Makes this plugin tool the current canvas tool."""
        tool_id = tool.id if isinstance(tool, Tool) else str(tool)
        if tool_id not in self._items:
            raise RuntimeError("只能选中本插件的工具")
        _shell({"op": "tool.select", "id": tool_id, "plugin": plugin.id})


class _Formats:
    """Importers and exporters registered by one plugin."""

    def __init__(self):
        self._importers = {}
        self._exporters = {}

    def add_importer(self, importer):
        """Records one importer."""
        self._importers[importer.id] = importer
        _hcp_format_add(_json_dumps({
            "id": importer.id,
            "kind": "importer",
            "extensions": importer.extensions,
        }))

    def add_exporter(self, exporter):
        """Records one exporter."""
        self._exporters[exporter.id] = exporter
        _hcp_format_add(_json_dumps({
            "id": exporter.id,
            "kind": "exporter",
            "extensions": exporter.extensions,
        }))


class _Stream:
    """Byte stream owned by the host. Plugins read and write lists of bytes."""

    def __init__(self, data):
        self._data = list(data or [])
        self._pos = 0

    def read(self, n=None):
        """Reads up to `n` bytes. `None` reads the rest."""
        if n is None:
            n = len(self._data) - self._pos
        end = self._pos + n
        chunk = self._data[self._pos:end]
        self._pos = self._pos + len(chunk)
        return chunk

    def write(self, data):
        """Appends bytes written by an exporter."""
        for item in data:
            self._data.append(int(item) & 255)
        return len(data)

    def bytes(self):
        """Returns the bytes currently in the stream."""
        return list(self._data)


_EVENT_NAMES = (
    "document.changed",
    "document.activated",
    "layer.activated",
    "selection.changed",
    "color.foreground",
    "color.background",
    "command.before",
    "command.after",
    "stroke.samples",
    "tool.changed",
)


class _Events:
    """Application and document events. Unknown names raise Unsupported."""

    def __init__(self):
        self._stroke = None
        self._handlers = {}

    def on(self, name, handler):
        """Subscribes to one event. `stroke.samples` still needs `input.stroke`."""
        if name not in _EVENT_NAMES:
            raise RuntimeError("Unsupported")
        if name == "stroke.samples":
            _hcp_require("input.stroke")
            self._stroke = handler
            return
        current = self._handlers.get(name)
        if current is None:
            self._handlers[name] = [handler]
        else:
            current.append(handler)


class _Stroke:
    """One host stroke started by a plugin tool."""

    def add(self, sample):
        """Adds one sample. Missing pressure uses the host mouse default."""
        _hcp_require("document.write")
        if isinstance(sample, dict):
            payload = sample
        elif isinstance(sample, PointerSample):
            payload = sample.as_dict()
        else:
            payload = {"x": sample.x, "y": sample.y}
        _shell({"op": "stroke.add", "sample": payload})

    def end(self):
        """Finishes the stroke and keeps it as one undo step."""
        _shell({"op": "stroke.end"})


class _Layers:
    """Layer list of the current document."""

    def __init__(self, document):
        self._document = document

    @property
    def active(self):
        """Active layer. The object also compares equal to its id string."""
        _hcp_require("document.read")
        snap = _shell({"op": "document.snapshot"})
        return _Layer(snap.get("active"))

    def add(self, name=""):
        """Adds a layer and returns its id."""
        _hcp_require("document.write")
        return _shell({"op": "layer.new", "name": name}).get("id")

    def delete(self, layer):
        """Deletes one layer."""
        _hcp_require("document.write")
        _shell({"op": "layer.delete", "id": _layer_id(layer)})

    def duplicate(self, layer):
        """Duplicates one layer and returns the new id."""
        _hcp_require("document.write")
        return _shell({"op": "layer.duplicate", "id": _layer_id(layer)}).get("id")

    def merge_down(self, layer):
        """Merges one layer into the layer below."""
        _hcp_require("document.write")
        _shell({"op": "layer.merge_down", "id": _layer_id(layer)})

    def get(self, layer_id):
        """Returns one layer by id."""
        _hcp_require("document.read")
        return _Layer(layer_id)

    def stroke(self):
        """Opens one plugin stroke on the active layer."""
        _hcp_require("document.write")
        _shell({"op": "stroke.begin"})
        return _Stroke()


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

    @property
    def bounds(self):
        """Selection rectangle, or None when the selection is empty."""
        _hcp_require("document.read")
        return _shell({"op": "selection.bounds"}).get("bounds")

    @property
    def empty(self):
        """True when nothing is selected."""
        return self.bounds is None

    @property
    def mode(self):
        """How the next selection gesture combines: replace, add, subtract, or intersect."""
        _hcp_require("document.read")
        return _shell({"op": "selection.mode"}).get("mode") or "replace"

    def rect(self, x, y, w, h):
        """Replaces the selection with one rectangle in document pixels."""
        _hcp_require("document.write")
        _shell({"op": "selection.rect", "x": x, "y": y, "width": w, "height": h})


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


def _layer_id(layer):
    """Accepts a layer object or an id string."""
    if isinstance(layer, _Layer):
        return layer.id
    return layer


class _Layer:
    """One layer. Property writes are document commands."""

    def __init__(self, layer_id):
        self.id = layer_id

    def _row(self):
        snap = _shell({"op": "document.snapshot"})
        for row in snap.get("layerRows") or []:
            if row.get("id") == self.id:
                return row
        return {}

    @property
    def name(self):
        """Layer name."""
        _hcp_require("document.read")
        return self._row().get("name")

    @name.setter
    def name(self, value):
        _hcp_require("document.write")
        _shell({"op": "layer.rename", "id": self.id, "name": value})

    @property
    def visible(self):
        """Whether the layer is shown."""
        _hcp_require("document.read")
        return bool(self._row().get("visible"))

    @visible.setter
    def visible(self, value):
        _hcp_require("document.write")
        _shell({"op": "layer.visible", "id": self.id, "value": bool(value)})

    @property
    def locked(self):
        """Whether the layer rejects new edits."""
        _hcp_require("document.read")
        return bool(self._row().get("locked"))

    @locked.setter
    def locked(self, value):
        _hcp_require("document.write")
        _shell({"op": "layer.lock", "id": self.id, "value": bool(value)})

    @property
    def opacity(self):
        """Layer opacity from 0 to 1."""
        _hcp_require("document.read")
        value = self._row().get("opacity")
        if value is None:
            return 1
        return value

    @opacity.setter
    def opacity(self, value):
        _hcp_require("document.write")
        _shell({"op": "layer.opacity", "id": self.id, "value": value})

    @property
    def blend_mode(self):
        """Blend mode name."""
        _hcp_require("document.read")
        return self._row().get("blend") or "normal"

    @blend_mode.setter
    def blend_mode(self, value):
        _hcp_require("document.write")
        _shell({"op": "layer.blend", "id": self.id, "value": value})

    def stroke(self):
        """Opens one plugin stroke on the active layer."""
        _hcp_require("document.write")
        _shell({"op": "stroke.begin"})
        return _Stroke()


class _Document:
    """Current document proxy. Handles are not stored."""

    def __init__(self):
        self.layers = _Layers(self)
        self.selection = _Selection()
        self.plugin_data = _PluginData(plugin.id)

    def _snap(self):
        _hcp_require("document.read")
        return _shell({"op": "document.snapshot"})

    @property
    def id(self):
        """Document id."""
        return self._snap().get("id")

    @property
    def title(self):
        """Document title."""
        return self._snap().get("title")

    @property
    def width(self):
        """Document width in pixels."""
        return self._snap().get("width")

    @property
    def height(self):
        """Document height in pixels."""
        return self._snap().get("height")

    @property
    def revision(self):
        """History revision."""
        return self._snap().get("revision")

    @property
    def modified(self):
        """True after an edit that has not been treated as saved by the shell."""
        return bool(self._snap().get("modified"))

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

    def export(self, format, target=None):
        """Asks the shell to export. The plugin does not receive a path."""
        _hcp_require("document.export")
        _shell({"op": "document.export", "format": format, "target": target})

    def close(self):
        """Asks the shell to close. Unsaved changes are the shell's question."""
        _shell({"op": "document.close"})


class _LayerStroke:
    """Starts a stroke on the active layer."""

    def stroke(self):
        """Opens one plugin stroke. The tool finishes it with `end`."""
        _hcp_require("document.write")
        _shell({"op": "stroke.begin"})
        return _Stroke()


class Panel:
    """One plugin panel. `build` returns a control tree. `on_event` receives control changes."""

    def __init__(self, id, title, location="side", build=None, on_event=None):
        """Stores one panel. `fullscreen` is a settings card, `page` covers the board, and `popup` is a small button popup."""
        self.id = id
        self.title = title
        self.location = location
        self.build = build
        self.on_event = on_event


class _Panels:
    """Panels registered by one plugin. Opening one requires `ui.panel`."""

    def __init__(self):
        self._items = {}

    def add(self, panel):
        """Registers one panel. The id must match the manifest."""
        _hcp_require("ui.panel")
        self._items[panel.id] = panel
        _hcp_panel_add(_json_dumps({
            "id": panel.id,
            "title": panel.title,
            "location": panel.location,
        }))

    def get(self, panel_id):
        """Returns a panel this plugin already added."""
        return self._items.get(panel_id)

    def open(self, panel_id):
        """Builds the panel and asks the shell to show it."""
        self._show(panel_id, "panel.open")

    def refresh(self, panel_id):
        """Rebuilds an already open panel so labels can show new readings."""
        self._show(panel_id, "panel.refresh")

    def _show(self, panel_id, op):
        """Builds one panel tree and sends it to the shell."""
        _hcp_require("ui.panel")
        panel = self._items.get(panel_id)
        if panel is None or panel.build is None:
            raise RuntimeError("面板不存在")
        tree = panel.build()
        _shell({
            "op": op,
            "plugin": plugin.id,
            "id": panel.id,
            "title": panel.title,
            "location": panel.location,
            "tree": tree,
        })


def _safe_path(path):
    """Rejects absolute paths and `..` before the shell sees them."""
    text = str(path or "")
    if text.startswith("/") or text.startswith("\\") or ":" in text:
        raise RuntimeError("路径不合法")
    for part in text.replace("\\", "/").split("/"):
        if part == "" or part == "." or part == "..":
            raise RuntimeError("路径不合法")
    return text.replace("\\", "/")


class _File:
    """One authorized file. The plugin sees a relative name, never a host path."""

    def __init__(self, scope, path, handle=None):
        self.scope = scope
        self.path = path
        self.handle = handle
        self.name = path

    def read(self):
        """Reads bytes. Package files come back as a bytearray."""
        _require_file("read", self.scope)
        if self.scope == "package":
            return bytearray(_hcp_package_read(self.path))
        return _shell(self._payload("read")).get("bytes") or []

    def read_text(self):
        """Reads the file as UTF-8 text."""
        _require_file("read", self.scope)
        return _shell(self._payload("read")).get("text") or ""

    def write(self, data):
        """Writes bytes or text into this authorized file."""
        _require_file("write", self.scope)
        payload = self._payload("write")
        if isinstance(data, str):
            payload["text"] = data
        else:
            payload["bytes"] = data
        _shell(payload)

    def write_text(self, text):
        """Writes UTF-8 text."""
        self.write(str(text))

    def _payload(self, action):
        if self.scope == "package":
            op = "fs.package.read" if action == "read" else "fs.write"
        else:
            op = "fs.read" if action == "read" else "fs.write"
        return {
            "op": op,
            "plugin": plugin.id,
            "scope": self.scope,
            "path": self.path,
            "handle": self.handle,
        }


def _require_file(action, scope):
    """Checks the file grant. Package reads and plugin-data writes are automatic."""
    if scope == "package" and action == "read":
        return
    if scope == "plugin-data":
        return
    permission = "files.read:" + scope if action == "read" else "files.write:" + scope
    _hcp_require(permission)


class _Folder:
    """One authorized root. `file` only accepts a relative name."""

    def __init__(self, scope):
        self.scope = scope

    def file(self, path):
        """Returns a file under this root."""
        return _File(self.scope, _safe_path(path))


class _Fs:
    """Authorized file roots."""

    def __init__(self):
        self.package = _Folder("package")
        self.plugin_data = _Folder("plugin-data")


class _Tasks:
    """Long tasks. The host checks cancellation between items."""

    def map(self, items, fn, title=""):
        """Calls `fn` once per item. A cancel raises Cancelled on the next item."""
        _TASK["items"] = list(items or [])
        _TASK["fn"] = fn
        _shell({"op": "task.begin", "title": title, "plugin": plugin.id})
        try:
            index = 0
            for item in _TASK["items"]:
                step = _shell({"op": "task.step", "index": index, "plugin": plugin.id})
                if step.get("cancelled"):
                    raise Cancelled("Cancelled")
                fn(item)
                index = index + 1
        finally:
            _TASK["fn"] = None
            _shell({"op": "task.end", "plugin": plugin.id})


class _I18n:
    """Plugin strings. A missing key returns the key itself."""

    def t(self, key):
        """Looks up `key` in the package `i18n` folder for the current locale."""
        locale = app.locale
        path = "i18n/" + str(locale) + ".json"
        try:
            raw = app.fs.package.file(path).read_text()
        except Exception:
            return key
        table = _json_loads(raw) if raw else {}
        if isinstance(table, dict) and key in table:
            return table.get(key)
        return key


_TASK = {"items": [], "fn": None}


class _Ui:
    """Declarative dialogs drawn by the shell."""

    def dialog(self, tree):
        """Shows a control tree and returns the shell result."""
        return _shell({"op": "ui.dialog", "tree": tree})

    def keypad(self, value=None, min=None, max=None, integer=False):
        """Opens the host numeric pad and returns a number, or None when cancelled."""
        payload = {"op": "ui.keypad", "integer": bool(integer)}
        if value is not None:
            payload["value"] = value
        if min is not None:
            payload["min"] = min
        if max is not None:
            payload["max"] = max
        return _shell(payload).get("value")

    def alert(self, text, buttons=None):
        """Shows an alert."""
        return _shell({"op": "ui.alert", "text": str(text), "buttons": buttons or ["OK"]})

    def notify(self, text):
        """Shows a short notice. Does not wait for a click."""
        _shell({"op": "ui.notify", "text": str(text)})

    def confirm(self, text):
        """Shows a confirm box and returns whether the user accepted."""
        return bool(_shell({"op": "ui.confirm", "text": str(text)}).get("confirmed"))

    def choose_file(self, mode="open", extensions=None):
        """Asks the shell for one file. The plugin receives a handle, not a path."""
        picked = _shell({
            "op": "ui.choose_file",
            "plugin": plugin.id,
            "mode": mode,
            "extensions": extensions or [],
        })
        if not picked.get("handle"):
            raise Cancelled("Cancelled")
        return _File("user-selected", picked.get("name") or "", picked.get("handle"))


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
        self.panels = _Panels()
        self.tools = _Tools()
        self.formats = _Formats()
        self.events = None


class _App:
    """Application object visible to the plugin."""

    def __init__(self):
        self.ui = _Ui()
        self.commands = _CommandsRun()
        self.documents = _Documents()
        self.gallery = _Gallery()
        self.net = _Net()
        self.audio = _Audio()
        self.color = _Color()
        self.brush = _Brush()
        self.tool = _Tool()
        self.fs = _Fs()
        self.tasks = _Tasks()
        self.i18n = _I18n()
        self._events = _Events()
        self.events = self._events

    @property
    def platform(self):
        """Host platform name."""
        return _shell({"op": "app.info"}).get("platform") or "web"

    @property
    def locale(self):
        """Current UI language."""
        return _shell({"op": "app.info"}).get("locale") or "zh-CN"

    @property
    def ui_available(self):
        """False when this host cannot open dialogs."""
        return bool(_shell({"op": "app.info"}).get("uiAvailable"))

    @property
    def version(self):
        """Host build version. This is not the plugin API version."""
        return _shell({"op": "app.info"}).get("version")

    @property
    def api_version(self):
        """Plugin API version implemented by this host."""
        return _shell({"op": "app.info"}).get("api")

    @property
    def capabilities(self):
        """Names of API areas this host implements. A missing name is not callable yet."""
        return _shell({"op": "app.info"}).get("capabilities") or []

    @property
    def document(self):
        """Current document. Requires document.read."""
        _hcp_require("document.read")
        doc = _Document()
        doc.events = self._events
        return doc

    def log(self, text):
        """Writes one host log line."""
        _hcp_log(str(text))


class _Documents:
    """Document creation used by format importers."""

    def create(self, width, height, title=None):
        """Creates a document. The shell owns where it is stored."""
        _hcp_require("document.write")
        return _shell({
            "op": "documents.create",
            "width": width,
            "height": height,
            "title": title or "",
        })

    def open(self, document_id):
        """Opens a gallery document id. A file handle is not a path."""
        _hcp_require("document.read")
        handle = document_id.handle if isinstance(document_id, _File) else document_id
        _shell({"op": "documents.open", "id": handle})


class _Color:
    """Read-only foreground and background colors."""

    @property
    def foreground(self):
        """Foreground channels from 0 to 255."""
        return _shell({"op": "color.get"}).get("foreground")

    @property
    def background(self):
        """Background channels from 0 to 255."""
        return _shell({"op": "color.get"}).get("background")


class _Brush:
    """Read-only current brush."""

    def _read(self):
        return _shell({"op": "brush.get"})

    @property
    def name(self):
        return self._read().get("name")

    @property
    def size(self):
        return self._read().get("size")

    @property
    def opacity(self):
        return self._read().get("opacity")

    @property
    def tool(self):
        return self._read().get("tool")


class _Tool:
    """Read-only current canvas operation: brush, eraser, selection, and the rest."""

    def _read(self):
        """Asks the shell for the tool the user has selected on the open board."""
        return _shell({"op": "tool.get"})

    @property
    def id(self):
        """Stable tool id, or `plugin` when a plugin tool owns the canvas."""
        return self._read().get("id")

    @property
    def kind(self):
        """Coarse group: paint, erase, fill, pick, shape, select, view, or plugin."""
        return self._read().get("kind")

    @property
    def plugin(self):
        """Plugin id when a plugin tool is selected. Empty for host tools."""
        return self._read().get("plugin") or ""

    @property
    def plugin_tool(self):
        """Plugin tool id when a plugin tool is selected. Empty for host tools."""
        return self._read().get("pluginTool") or ""

    @property
    def selection_mode(self):
        """Selection combine mode currently chosen on the board."""
        return self._read().get("selectionMode") or "replace"


class _Gallery:
    """Read-only gallery."""

    @property
    def folders(self):
        """Folder records."""
        _hcp_require("gallery.read")
        return _shell({"op": "gallery.folders"}).get("folders") or []

    def documents(self, folder=None):
        """Documents in one folder, or in the default folder."""
        _hcp_require("gallery.read")
        return _shell({"op": "gallery.documents", "folder": folder}).get("documents") or []

    def thumbnail(self, document_id, max_size=96):
        """Thumbnail PNG bytes."""
        _hcp_require("gallery.read")
        return _shell({"op": "gallery.thumbnail", "id": document_id, "maxSize": max_size}).get("bytes") or []


class _Net:
    """HTTPS fetch limited to granted hosts."""

    def fetch(self, url):
        """Fetches one HTTPS URL whose host was granted."""
        if not str(url).startswith("https://"):
            raise RuntimeError("Unsupported")
        host = str(url)[8:].split("/")[0].split(":")[0]
        _hcp_require("network:" + host)
        fetched = _shell({"op": "net.fetch", "url": url})
        if fetched.get("unsupported"):
            raise RuntimeError("Unsupported")
        return _FetchResult(fetched)


class _FetchResult:
    """One HTTPS response. `body` is a list of bytes."""

    def __init__(self, data):
        self.status = data.get("status") or 0
        self.body = data.get("body") or []
        self.text = data.get("text") or ""


class _AudioSession:
    """One audio session. The plugin never sees the platform audio object."""

    def __init__(self, session_id, sample_rate, channels):
        self.id = session_id
        self.sample_rate = sample_rate
        self.channels = channels

    def write(self, pcm):
        """Writes interleaved float samples."""
        _shell({"op": "audio.write", "id": self.id, "pcm": pcm})

    def loop(self, pcm=None):
        """Starts looping playback. `pcm` is a short buffer. `None` uses host friction."""
        payload = {"op": "audio.loop", "id": self.id}
        if pcm is not None:
            payload["pcm"] = pcm
        _shell(payload)

    def stop(self):
        """Stops looping playback. One-shot writes are left to finish."""
        _shell({"op": "audio.stop", "id": self.id})

    def set(self, gain=None, rate=None, roughness=None):
        """Updates live gain, playback rate, and paper roughness. Does not read or write audio buffers."""
        payload = {"op": "audio.set", "id": self.id}
        if gain is not None:
            payload["gain"] = gain
        if rate is not None:
            payload["rate"] = rate
        if roughness is not None:
            payload["roughness"] = roughness
        _shell(payload)

    def read(self):
        """Returns samples already captured. Does not block."""
        return _shell({"op": "audio.read", "id": self.id}).get("pcm") or []

    def close(self):
        """Closes the session."""
        _shell({"op": "audio.close", "id": self.id})


class _Audio:
    """Plugin audio sessions."""

    def open(self, output=True, input=False):
        """Opens playback, capture, or both."""
        if output:
            _hcp_require("audio.output")
        if input:
            _hcp_require("audio.input")
        opened = _shell({"op": "audio.open", "output": output, "input": input})
        if opened.get("unsupported"):
            raise RuntimeError("Unsupported")
        return _AudioSession(opened.get("id"), opened.get("sampleRate") or 48000, opened.get("channels") or 1)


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


def _hcp_pointer(tool_id, sample_json):
    """Delivers one pointer sample to a plugin tool."""
    tool = plugin.tools.get(tool_id)
    if tool is None or tool.on_pointer is None:
        raise RuntimeError("工具不存在")
    tool.on_pointer(PointerSample(_json_loads(sample_json)))


def _hcp_probe(importer_id, header_json):
    """Scores one importer against a file header."""
    importer = plugin.formats._importers.get(importer_id)
    if importer is None or importer.probe is None:
        _hcp_store("0")
        return
    _hcp_store(str(int(importer.probe(_json_loads(header_json)))))


def _hcp_import(importer_id):
    """Runs one importer on the host-owned byte stream."""
    importer = plugin.formats._importers.get(importer_id)
    if importer is None or importer.load is None:
        raise RuntimeError("导入器不存在")
    data = _shell({"op": "format.bytes"}).get("bytes") or []
    importer.load(_Stream(data))


def _hcp_export(exporter_id):
    """Runs one exporter and stores the written bytes."""
    exporter = plugin.formats._exporters.get(exporter_id)
    if exporter is None or exporter.save is None:
        raise RuntimeError("导出器不存在")
    stream = _Stream([])
    exporter.save(app.document, stream)
    _hcp_store(_json_dumps(stream.bytes()))


def _hcp_samples(batch_json):
    """Delivers one stroke-sample batch when the plugin subscribed."""
    handler = app._events._stroke
    if handler is None:
        return
    raw = _json_loads(batch_json)
    items = []
    for item in raw.get("samples") or []:
        items.append(PointerSample(item))
    handler(_SampleBatch(items))


def _hcp_panel_event(panel_id, event_json):
    """Delivers one panel control event to `on_event`."""
    panel = plugin.panels.get(panel_id)
    if panel is None or panel.on_event is None:
        raise RuntimeError("面板不存在")
    panel.on_event(_json_loads(event_json))


def _hcp_event(name, payload_json):
    """Calls subscribers. `command.before` stores `cancel` when a handler cancels."""
    payload = _json_loads(payload_json)
    cancelled = False
    for handler in app._events._handlers.get(name) or []:
        result = handler(payload)
        if name == "command.before" and result == "cancel":
            cancelled = True
    _hcp_store("cancel" if cancelled else "")


def _hcp_task_item(index):
    """Runs the stored task callback for one item."""
    fn = _TASK.get("fn")
    items = _TASK.get("items") or []
    if fn is None or index < 0 or index >= len(items):
        raise RuntimeError("任务不存在")
    step = _shell({"op": "task.step", "index": index, "plugin": plugin.id})
    if step.get("cancelled"):
        raise Cancelled("Cancelled")
    fn(items[index])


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


class _ByteSeq:
    """Byte sequence stored as a bytearray. A slice returns a bytearray so later indexes stay cheap."""

    def __init__(self, source):
        """Keeps a bytearray. Lists and other byte sources are copied into one."""
        if isinstance(source, bytearray):
            self._data = source
            return
        if isinstance(source, list) or isinstance(source, tuple):
            data = bytearray(len(source))
            index = 0
            for value in source:
                data[index] = int(value) & 255
                index = index + 1
            self._data = data
            return
        self._data = bytearray(source)

    def __len__(self):
        """Returns the number of bytes."""
        return len(self._data)

    def __getitem__(self, key):
        """Returns one byte, or a bytearray slice. A runtime bytes slice would copy on each index."""
        if isinstance(key, slice):
            return bytearray(self._data[key])
        return self._data[key]

    def __eq__(self, other):
        """Compares with another byte sequence, a bytearray, a byte list, or runtime bytes."""
        if isinstance(other, _ByteSeq):
            return self._data == other._data
        if isinstance(other, list):
            return list(self._data) == other
        try:
            return self._data == other
        except Exception:
            return False

    def __iter__(self):
        """Yields each byte value."""
        return iter(self._data)


def bytes(source=None):
    """Builds a byte sequence whose indexes stay cheap on a multi-megabyte file."""
    if source is None:
        return _ByteSeq(bytearray())
    if isinstance(source, _ByteSeq):
        return source
    if isinstance(source, int):
        return _ByteSeq(bytearray(source))
    return _ByteSeq(source)


def _hcp_make_plugin(plugin_id, version):
    """Creates the plugin and app objects for this instance."""
    global plugin, app
    plugin = _Plugin(plugin_id, version)
    app = _App()

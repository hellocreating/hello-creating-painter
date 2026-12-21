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
    """Per-document data for one plugin."""

    def __init__(self, plugin_id):
        super().__init__()
        self._plugin_id = plugin_id
        loaded = _shell({"op": "plugin_data.get", "plugin": plugin_id}).get("data") or {}
        super().update(loaded)

    def __setitem__(self, key, value):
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


class _Events:
    """Document events. This stage only delivers stroke samples."""

    def __init__(self):
        self._stroke = None

    def on(self, name, handler):
        """Subscribes to stroke samples. Other event names are not in this stage."""
        if name != "stroke.samples":
            raise RuntimeError("本阶段不支持这个事件")
        _hcp_require("input.stroke")
        self._stroke = handler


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


class _LayerStroke:
    """Starts a stroke on the active layer."""

    def stroke(self):
        """Opens one plugin stroke. The tool finishes it with `end`."""
        _hcp_require("document.write")
        _shell({"op": "stroke.begin"})
        return _Stroke()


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
        self._events = _Events()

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

# SPDX-FileCopyrightText: 2026 baitang_bt
#
# SPDX-License-Identifier: MPL-2.0

class PermissionDenied(Exception):
    pass


class Command:
    def __init__(self, id, title, group="plugin", run=None, enabled=None, checked=None, shortcut=None):
        self.id = id
        self.title = title
        self.group = group
        self.run = run
        self.enabled = enabled
        self.checked = checked
        self.shortcut = shortcut


class _Commands:
    def __init__(self):
        self._items = {}

    def add(self, command):
        self._items[command.id] = command
        _hcp_command_add(command.id, command.title)

    def get(self, id):
        return self._items.get(id)


class _Preferences(dict):
    def setdefault(self, key, default=None):
        if key not in self:
            self[key] = default
        return self[key]


class _Plugin:
    def __init__(self, plugin_id, version):
        self.id = plugin_id
        self.version = version
        self.preferences = _Preferences()
        self.commands = _Commands()
        self.rail = None
        self.panels = None
        self.tools = None
        self.formats = None


class _App:
    @property
    def document(self):
        _hcp_require("document.read")
        return None

    def log(self, text):
        _hcp_log(str(text))


def _hcp_run(command_id):
    command = plugin.commands.get(command_id)
    if command is None or command.run is None:
        raise RuntimeError("command missing")
    command.run()


def _hcp_make_plugin(plugin_id, version):
    global plugin, app
    plugin = _Plugin(plugin_id, version)
    app = _App()

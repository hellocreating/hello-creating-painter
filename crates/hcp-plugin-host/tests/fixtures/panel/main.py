class PanelPlugin:
    """Registers a panel and a few v0 checks used by the host tests."""

    def activate(self, plugin):
        self.plugin = plugin
        plugin.preferences.setdefault("clicked", 0)
        plugin.commands.add(Command(
            id="org.example.panel.open",
            title="Open panel",
            run=self.open_panel,
        ))
        plugin.commands.add(Command(
            id="org.example.panel.files",
            title="Files",
            run=self.files,
        ))
        plugin.commands.add(Command(
            id="org.example.panel.task",
            title="Task",
            run=self.task,
        ))
        plugin.commands.add(Command(
            id="org.example.panel.layer",
            title="Layer",
            run=self.layer,
        ))
        plugin.panels.add(Panel(
            id="org.example.panel.main",
            title="Panel",
            location="side",
            build=self.build,
            on_event=self.on_event,
        ))
        app.events.on("document.changed", self.on_changed)
        app.events.on("command.before", self.on_before)

    def build(self):
        """Returns the panel control tree."""
        return {
            "type": "column",
            "children": [{"type": "button", "id": "ok", "text": "OK"}],
        }

    def on_event(self, event):
        """Records a panel click in preferences."""
        self.plugin.preferences["clicked"] = self.plugin.preferences.get("clicked", 0) + 1

    def open_panel(self):
        """Opens the registered panel."""
        self.plugin.panels.open("org.example.panel.main")

    def files(self):
        """Writes plugin data, reads it back, and reads the chosen file name."""
        app.fs.plugin_data.file("note.txt").write_text("ok")
        self.plugin.preferences["note"] = app.fs.plugin_data.file("note.txt").read_text()
        try:
            app.fs.plugin_data.file("../escape.txt").write_text("no")
            self.plugin.preferences["escape"] = "wrote"
        except Exception:
            self.plugin.preferences["escape"] = "blocked"
        picked = app.ui.choose_file(mode="open", extensions=["txt"])
        self.plugin.preferences["picked"] = picked.name
        self.plugin.preferences["pickedText"] = picked.read_text()

    def task(self):
        """Maps three items and records how many finished."""
        self.plugin.preferences["done"] = 0

        def step(item):
            n = 0
            while n < 4000:
                n = n + 1
            self.plugin.preferences["done"] = self.plugin.preferences.get("done", 0) + 1

        app.tasks.map(list(range(40)), step, title="Export")

    def layer(self):
        """Reads the document and lowers the active layer opacity."""
        doc = app.document
        self.plugin.preferences["size"] = str(doc.width) + "x" + str(doc.height)
        layer = doc.layers.active
        self.plugin.preferences["layer"] = layer.name
        layer.opacity = 0.4
        doc.selection.rect(0, 0, 2, 2)
        bounds = doc.selection.bounds
        self.plugin.preferences["sel"] = bounds.get("width")

    def on_changed(self, payload):
        """Counts document changes."""
        self.plugin.preferences["changes"] = self.plugin.preferences.get("changes", 0) + 1

    def on_before(self, payload):
        """Cancels the host command named by the test preference."""
        if payload.get("id") == self.plugin.preferences.get("cancel"):
            return "cancel"
        return None

    def deactivate(self, plugin):
        pass

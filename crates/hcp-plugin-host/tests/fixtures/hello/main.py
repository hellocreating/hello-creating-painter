class HelloPlugin:
    def activate(self, plugin):
        self.plugin = plugin
        plugin.preferences.setdefault("count", 0)
        plugin.commands.add(Command(
            id="org.example.hello.run",
            title="Hello",
            group="document",
            run=self.run,
            enabled=self.enabled,
        ))
        plugin.rail.add(RailButton(
            id="org.example.hello.rail",
            title="Hello",
            icon="extension",
            command=plugin.commands.get("org.example.hello.run"),
        ))

    def run(self):
        self.plugin.preferences["count"] += 1
        result = app.ui.dialog({
            "type": "column",
            "children": [{"type": "label", "text": "Hello"}],
        })
        if result.get("confirmed"):
            app.document.layers.add("Hello")

    def enabled(self):
        return True

    def deactivate(self, plugin):
        pass

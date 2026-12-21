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

    def run(self):
        self.plugin.preferences["count"] += 1

    def enabled(self):
        return True

    def deactivate(self, plugin):
        pass

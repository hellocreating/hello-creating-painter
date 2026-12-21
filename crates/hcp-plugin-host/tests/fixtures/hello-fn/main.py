def activate(plugin):
    plugin.preferences.setdefault("count", 0)

    def run():
        plugin.preferences["count"] += 1

    plugin.commands.add(Command(
        id="org.example.hellofn.run",
        title="Hello",
        group="document",
        run=run,
    ))


def deactivate(plugin):
    pass

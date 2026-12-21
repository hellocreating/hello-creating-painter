class StampPlugin:
    """Selects the stamp tool and draws one host stroke from pointer samples."""

    def activate(self, plugin):
        self.plugin = plugin
        self.stroke = None
        plugin.commands.add(Command(
            id="org.example.stamp.run",
            title="Stamp",
            run=self.run,
        ))
        plugin.tools.add(Tool(
            id="org.example.stamp",
            title="Stamp",
            icon="star",
            on_pointer=self.on_pointer,
        ))

    def run(self):
        """Selects this plugin's tool."""
        self.plugin.tools.select("org.example.stamp")

    def on_pointer(self, sample):
        """Draws the pointer path with the current brush."""
        if sample.phase == "down":
            self.stroke = app.document.layers.stroke()
            self.stroke.add(sample)
        elif sample.phase == "move" and self.stroke is not None:
            self.stroke.add(sample)
        elif sample.phase == "up" and self.stroke is not None:
            self.stroke.add(sample)
            self.stroke.end()
            self.stroke = None
        elif sample.phase == "cancel":
            self.stroke = None

    def deactivate(self, plugin):
        self.stroke = None

class StrokeSoundPlugin:
    """Observes host strokes and loops a short paper-friction buffer."""

    def activate(self, plugin):
        """Registers commands and the panel, then listens for stroke samples."""
        self.plugin = plugin
        self.session = None
        self.looping = False
        self.last_phase = "idle"
        self.last_pressure = 0
        self.last_speed = 0
        self.last_pointer = "mouse"
        self.sample_count = 0
        plugin.preferences.setdefault("volume", 25)
        plugin.preferences.setdefault("paper", "fine")
        plugin.commands.add(Command(
            id="org.hellocreating.stroke-sound.open",
            title="书写音",
            run=self.open_panel,
        ))
        plugin.commands.add(Command(
            id="org.hellocreating.stroke-sound.preview",
            title="试听书写音",
            run=self.preview,
        ))
        plugin.rail.add(RailButton(
            id="org.hellocreating.stroke-sound.rail",
            title="书写音",
            icon="extension",
            command=plugin.commands.get("org.hellocreating.stroke-sound.open"),
        ))
        plugin.panels.add(Panel(
            id="org.hellocreating.stroke-sound.panel",
            title="书写音",
            location="fullscreen",
            build=self.build,
            on_event=self.on_event,
        ))
        app.document.events.on("stroke.samples", self.on_samples)

    def build(self):
        """Returns paper, volume, preview, and the last observed sample."""
        paper = self.plugin.preferences.get("paper", "fine")
        volume = self.plugin.preferences.get("volume", 25)
        status = (
            "最近采样 "
            + str(self.sample_count)
            + "  "
            + str(self.last_phase)
            + "  压感 "
            + str(self.last_pressure)
            + "  笔速 "
            + str(int(self.last_speed))
            + "  "
            + str(self.last_pointer)
        )
        return {
            "type": "column",
            "children": [
                {"type": "label", "text": "纸面"},
                {
                    "type": "select",
                    "id": "paper",
                    "value": paper,
                    "options": [
                        {"value": "smooth", "label": "光滑"},
                        {"value": "fine", "label": "细纹"},
                        {"value": "paper", "label": "纸面"},
                        {"value": "rough", "label": "粗糙"},
                    ],
                },
                {"type": "label", "text": "音量"},
                {"type": "slider", "id": "volume", "min": 0, "max": 100, "value": volume},
                {"type": "button", "id": "preview", "text": "试听", "tone": "primary"},
                {"type": "label", "text": status},
                {"type": "label", "text": "先点试听打开声音。之后落笔开始循环，抬笔停止。"},
            ],
        }

    def on_event(self, event):
        """Applies paper and volume as soon as the slider or dropdown changes."""
        values = event.get("values") or {}
        if "paper" in values:
            self.plugin.preferences["paper"] = values.get("paper") or "fine"
        if "volume" in values:
            self.plugin.preferences["volume"] = int(float(values.get("volume") or 25))
        self.apply_live_params(self.last_pressure, self.last_speed, self.last_pointer)
        if event.get("id") == "preview":
            self.preview()

    def open_panel(self):
        """Opens audio after the click, then shows the writing-sound panel."""
        self.ensure_session()
        self.plugin.panels.open("org.hellocreating.stroke-sound.panel")

    def preview(self):
        """Starts the friction loop briefly so the current paper and volume can be heard."""
        session = self.ensure_session()
        if session is None:
            return
        self.start_loop()
        self.apply_live_params(0.55, 180, "pen")

    def ensure_session(self):
        """Opens output after a user command so the browser allows sound."""
        if self.session is not None:
            return self.session
        try:
            self.session = app.audio.open(output=True, input=False)
        except Exception as error:
            app.ui.notify("无法打开音频：" + str(error))
            self.session = None
        return self.session

    def start_loop(self):
        """Loops a short self-synthesized friction buffer. Does not wait on later samples."""
        session = self.session
        if session is None or self.looping:
            return
        session.loop(self.make_loop_pcm(session.sample_rate))
        self.looping = True

    def stop_loop(self):
        """Stops the looping friction. The session stays open for the next stroke."""
        if self.session is None or not self.looping:
            return
        self.session.stop()
        self.looping = False
        self.session.set(gain=0)

    def apply_live_params(self, pressure, speed, pointer_type):
        """Updates gain, rate, and roughness from the latest sample. No audio buffer I/O."""
        if self.session is None:
            return
        volume = float(self.plugin.preferences.get("volume", 25)) / 100.0
        drive = float(speed) / 800.0
        if pointer_type != "mouse" and float(pressure) > 0:
            drive = drive * 0.45 + float(pressure) * 0.55
        if drive > 1:
            drive = 1
        gain = volume * drive
        rate = 0.7 + drive * 0.9
        self.session.set(gain=gain, rate=rate, roughness=self.paper_roughness())

    def paper_roughness(self):
        """Maps the paper dropdown to the host roughness range."""
        paper = self.plugin.preferences.get("paper", "fine")
        if paper == "smooth":
            return 0.12
        if paper == "paper":
            return 0.45
        if paper == "rough":
            return 0.7
        return 0.25

    def make_loop_pcm(self, sample_rate):
        """Builds about 0.18s of paper noise. Original synthesis, not a third-party recording."""
        roughness = self.paper_roughness()
        frames = int(sample_rate * 0.18)
        pcm = []
        state = 2463534242
        prev = 0.0
        index = 0
        while index < frames:
            state = (state * 1664525 + 1013904223) % 4294967296
            noise = (state / 4294967296.0) * 2.0 - 1.0
            bright = noise - prev
            prev = noise
            pcm.append((noise * (1.0 - roughness) + bright * roughness) * 0.28)
            index = index + 1
        return pcm

    def on_samples(self, batch):
        """Starts or stops the loop and only updates live parameters on this hot path."""
        samples = batch.samples or []
        for sample in samples:
            self.sample_count = self.sample_count + 1
            self.last_phase = sample.phase
            self.last_pressure = sample.pressure
            self.last_speed = sample.speed
            self.last_pointer = sample.pointer_type
            if sample.phase == "down":
                if self.session is not None:
                    self.start_loop()
                    self.apply_live_params(sample.pressure, sample.speed, sample.pointer_type)
            elif sample.phase == "move":
                if self.looping:
                    self.apply_live_params(sample.pressure, sample.speed, sample.pointer_type)
            elif sample.phase == "up" or sample.phase == "cancel":
                self.stop_loop()
                try:
                    self.plugin.panels.refresh("org.hellocreating.stroke-sound.panel")
                except Exception:
                    pass

    def deactivate(self, plugin):
        """Stops playback and closes the audio session."""
        self.stop_loop()
        if self.session is not None:
            self.session.close()
            self.session = None

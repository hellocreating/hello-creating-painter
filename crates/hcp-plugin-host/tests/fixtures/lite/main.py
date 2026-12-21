def probe(header):
    """Scores a file that starts with LITE."""
    data = header.get("bytes") or []
    if len(data) >= 4 and data[0] == 76 and data[1] == 73 and data[2] == 84 and data[3] == 69:
        return 100
    return 0


def load(stream):
    """Creates a document from a lite file."""
    stream.read()
    app.documents.create(8, 8, "Lite")


def save(doc, stream):
    """Writes a tiny lite header."""
    stream.write([76, 73, 84, 69])


def activate(plugin):
    plugin.formats.add_importer(Importer(
        id="org.example.lite",
        extensions=["lite"],
        probe=probe,
        load=load,
    ))
    plugin.formats.add_exporter(Exporter(
        id="org.example.lite",
        extensions=["lite"],
        save=save,
    ))


def deactivate(plugin):
    pass

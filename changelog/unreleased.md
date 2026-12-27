# Unreleased

### Fixed

- The corral pane, the status line, and `roundup status` show what a teammate is doing for the whole life of the team. They read every teammate as `gone` ("session ended") once herdr had dropped its name for the session, which herdr does whenever `agent start` times out, and a teammate the mod kicks off never reaches the idle prompt that wait is for. Teammates are now found by the herdr pane they were spawned in, followed through a move to another workspace, and never by name, so an agent elsewhere that holds a teammate's name is never taken for it.
- `roundup spawn` no longer sits through a teammate's first turn, or fails with exit 3 when that turn outlasts the start wait. It waits 10 seconds for an idle prompt, then watches the pane itself, takes a teammate that is already working as started, and gives the session its herdr name back. A start herdr refuses, and a session that never appears, are reported as what they are instead of as a dialog.
- `roundup read`, `wait`, `prompt`, `keys`, and `release`, and the pane's focus button, reach a teammate herdr no longer has a name for. `release` types `/exit` before closing such a teammate's pane, and in the workspace layout closes a teammate's tab only while its pane is still in it.

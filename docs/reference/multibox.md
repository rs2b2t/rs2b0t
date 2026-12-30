[Manual](../README.md) › [MultiBox](../MULTIBOX.md) › Reference

# MultiBox reference

`multibox.html` locally, `/rs2b0t/wall` on the hosted build.

## Slots

Each slot is an iframe running the ordinary single-instance `bot.html`, unmodified.
`MultiBoxController` owns the model; `DomSlotOps` owns the DOM. A slot exposes a narrow
`SlotHandle` (`setRenderMode`, `setCredentials`, `setAutoLogin`,
`setLoginCoordination`, `status`).

| Fact | Detail |
|---|---|
| Startup | Tiles appear immediately. Four clients initialize at a time. The rest show `Queued to load`. A startup that takes over three minutes releases its place so the queue can continue. |
| Asset loading | Multibox clients request maps and optional models as needed during play and share the on-disk asset cache. |
| Paint rate | Rail slots ~1 fps, focused slot every frame; the logical game loop stays full speed |
| Click handling | A `.mbx-hit` overlay sits above each iframe, because a click landing in the iframe goes to the game |
| Storage | Boxed per account via `?box=<account>`; same-origin iframes share one `sessionStorage` |
| `SlotStatus.player` | The logged-in character once known; a bot is added empty, so the tile has no name before that |
| Keyboard | Up/Down selects a neighbour, Shift+Up/Down moves the selected bot |
| Green dot | Logged in **and** script running; every other state is gray |
| Reordering | Preserves the client in each slot, rebuilding the iframe would drop the session |

## Tabs

`Main` always exists and cannot be renamed, deleted or moved. Deleting a custom tab
folds its bots into the tab to its left. New bots join the active tab; dropping a tile
on a chip files that bot there. Right-click a bot preview or name in the rail and
choose a destination under **Send to tab** to move it. The current tab is marked.
Moving a bot keeps its client and running script alive and saves the assignment.
The active tab stays put; select the destination tab to view the moved bot.

| Fact | Detail |
|---|---|
| Hidden tiles | Keep their iframe, session and slot position, reparenting an iframe reloads its client |
| Background tab | Bots run at render mode `hidden`, gating the same draw call the renderer switch does |
| Renderer switch | The user's own setting, never touched; a bot already off stays off |
| Focus memory | Per tab, per session; not vaulted |
| Persistence | Tab list, per-account membership and active tab live in the encrypted vault payload |
| Deleting a tab | Also clears it from saved profiles not currently loaded; those land in Main |

## Manage bots

**manage bots**, below the rail tabs, opens a roster modal over the current client.
Close, Done, Escape or clicking outside returns to the focused bot. Opening the
modal does not reload clients or change which wall tab is active.

Filter by tab or profile name, then select profiles individually or use **Select
tab**. Changing a filter clears the selection. The list includes loaded bots and
unloaded profiles from the unlocked vault. Results appear next to each profile;
one failed or skipped bot does not stop the others.

| Action | Behavior |
|---|---|
| Assign script | Changes the selected script without starting it or changing its settings |
| Copy settings | Copies one script's configuration from a source profile, replacing the target's settings for that script only; leaves the selected script unchanged |
| Travel to | Stops the current script, waits for it to finish stopping, then starts WalkTo to a named destination such as Seers' Village; stops on arrival |
| Join world | Uses the existing world-switch and login queue; saves the preferred world for unloaded profiles; scripts remain stopped |
| Start / Stop | Applies to the selected loaded bots |
| Edit | Closes the roster, focuses that bot, and opens its existing parameter editor |

Copied settings are independent. Later edits to a source or target do not change
other profiles. Global settings, credentials, loadouts, order books and other
scripts are not copied.
Running, paused, stopping, loading and world-switching bots skip configuration
changes; stop the script first. Travel requires a loaded, logged-in bot. Edit
requires a loaded client.

Ready clients supply the script catalog. Previously saved script selections and
settings also appear when their clients are unloaded. Load a bot to discover more
scripts. A ready source supplies its effective script settings; an unloaded source
supplies its saved overrides, and target-only overrides are cleared to defaults.

World-switch results report the request, while the world column reports the
connected world and switch progress. World controls are unavailable on a local
engine without world routing.

## Profiles and the vault

`ProfileVault` encrypts profiles at rest in `localStorage` with AES-GCM under a
PBKDF2-derived key (SHA-256, 310 000 iterations, per-vault salt) via WebCrypto,
using a fresh IV for each write.

WALL opens profiles automatically on the same device. An existing encrypted vault needs its WALL passphrase once. Remembering the unlock key preserves the original passphrase and ciphertext. Desktop stores the key under OS protection. The browser stores a non-exportable key in IndexedDB. If the key store is unavailable during setup, WALL offers passphrase setup before moving saved profiles.

Choose **Settings → Profile unlock → Ask every time** on a shared device. WALL asks you to set a passphrase if your vault was created automatically. Keep a profile export before clearing browser or desktop profile data.

`VaultStatus` is `'empty' | 'locked' | 'plaintext-legacy' | 'unlocked'`.
`plaintext-legacy` is the migration state from an older build that stored profiles
unencrypted under a different key; it is detected rather than silently discarded.

`ProfileChooser` is the load-or-create screen and `VaultPrompt` the unlock prompt. Both
are DOM view modules named explicitly in the [DOM fence](import-fences.md).
Settings exports the unlocked vault plus each account's box storage (selected script, script parameters, Global settings) as plaintext JSON, and replaces both on import.

## Login coordination

The wall spaces logins one second apart. It waits 16 seconds after four attempts
and 65 seconds after 28 attempts. Both timers run from the latest permit because
the server refreshes its device and address counters with each attempt.

A server throttle pauses the wall for at least 65 seconds. An account that's still
logged in waits 60 seconds without holding up other accounts. Native reconnects
and retries also need a permit. A socket that hasn't opened in 15 seconds closes.

Clients queue in arrival order. When a permit is available and the first client
has stopped polling, the next client can take its place after ten seconds.
The suspended client can rejoin at the back.

## Resource telemetry

`ResourcePanel` shows bot count, CPU, RAM and bot traffic.

| Metric | Source |
|---|---|
| CPU (Linux) | Delta of cumulative `cpu.stat usage_usec` in the viewer's transient systemd cgroup-v2 scope |
| RAM (Linux) | `memory.current` in that scope |
| CPU/RAM (macOS) | The dedicated viewer's process tree |
| Traffic | Each bot client and cache worker counts its WebSocket application payload both ways and publishes deltas |

cgroup counters cover every browser thread and process and stay valid as content
processes come and go. HTTP assets, headers and transport overhead are not counted. The
card updates once per second by changing its own text, it never reloads or reparents an
iframe.

Bot count and traffic are measured in-browser and work on any wall.

## Diagnostics storage

Samples land in fixed-capacity columnar `DiagRing`s on two tiers: 1s for the last 10
minutes, 30s for the last 24 hours. A 27-bot wall costs about 6 MB for the full 24
hours.

Input lag comes from Event Timing, which Firefox implements while lacking Long Tasks.

## Backgrounding

The wall does not survive being backgrounded: the game loop is `setTimeout`-driven and
Chrome clamps hidden tabs to 1/sec, starving every bot at once. For unattended running
use the [Electron shell](../../desktop/README.md).

## See also

- [Telemetry never guesses](../decisions/multibox-telemetry-honesty.md)
- [Diagnose a slow wall](../how-to/diagnose-multibox.md)
- [Quest runs and failure reports](failure-reports.md)

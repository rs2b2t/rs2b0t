[Manual](../README.md) › [Dev and deploy](../DEV.md) › Live wall

# Run the live wall

## OG worlds 1, 2 and 3

Open [hosted WALL](https://w1.rs2b2t.com/rs2b0t/wall) or the
[single client](https://w1.rs2b2t.com/rs2b0t/). Create a character in
[Manage characters](https://rs2b2t.com/account) if you need one. In WALL,
click **+ add bot**, select the character's world and enter your game login.
Pick a script and click **Start**.

## NextGen beta

The [NextGen rules](https://nextgen.rs2b2t.com/rules) allow bots. You can play
one NextGen character at a time across all your Discord profiles, including
manual and bot sessions. Your OG sessions and progress are separate.

1. Sign in to [Manage characters](https://rs2b2t.com/account/nextgen) with Discord.
2. Choose **Use for NextGen** on one character and click **Confirm selection**.
   You can't switch characters during the beta. The choice and progress reset at launch.
3. Wait for the login to sync. Close any other NextGen session, then open
   [NextGen WALL](https://v1.rs2b2t.com/rs2b0t/wall). Click **+ add NextGen character**.
   If prompted, create or unlock your local vault. Enter the selected character's
   name and usual game password. Pick a script and click **Start**.

You can also use the [single bot client](https://v1.rs2b2t.com/rs2b0t/) or
[play manually](https://v1.rs2b2t.com/client). The one-character limit applies
across all three. Never paste your Discord or website cookies into a bot.

### Run NextGen WALL from source

Install [Bun](https://bun.sh) and Node 24 or later. From the checkout, run

```bash
bun install --frozen-lockfile
bun run b0t:nextgen
```

Open [local NextGen WALL](http://127.0.0.1:18896/multibox.html) once the
terminal says it's ready. Keep the terminal open. The launcher downloads the
public v1 login key, checks the revision 295 assets and builds your local
scripts. You don't need an AWS account, a tunnel or an engine checkout.

### Connect a custom NextGen client

A standalone client needs revision **295**. Use the v1 game files at
`https://v1.rs2b2t.com`, including `/crc` and `/client/client.js`. Open
`wss://v1.rs2b2t.com/rs2b0t/socket` for game and cache connections. The
native endpoint accepts clients without browser Origin or Cookie headers.
Use the normal game login for your selected character. Account restrictions
and login limits still apply.

**WebSocket 403** occurs before game login. Browser clients use the hosted
v1 origin and its root socket. If you're running a browser UI locally, use
the NextGen launcher above. Changing the OG server URL alone leaves the client
on revision 289.

## Run OG WALL from source

Install [Bun](https://bun.sh) and Node 24 or later. On a fresh checkout, run
these commands from the repository root to use the hosted OG maps without
building a game server.

```bash
bun install --frozen-lockfile
mkdir -p out
assets=https://w1.rs2b2t.com/rs2b0t/bot
curl -fsS "$assets/collision.lcnav.gz" -o out/collision.lcnav.gz
curl -fsS "$assets/worldmap.jag" -o out/worldmap.jag
bun tools/map/build-basemap.ts --jag out/worldmap.jag --revision 289
```

Choose one launcher. Each connects to the live OG worlds.

```bash
bun run b0t                         # dedicated Electron viewer (default)
B0T_VIEWER=chrome bun run b0t       # dedicated Chrome; CDP listens on :9223
B0T_VIEWER=firefox bun run b0t      # dedicated Firefox profile
B0T_VIEWER=none bun run b0t         # proxy only; CPU/RAM unavailable
```

The multibox rail reports bot count, CPU, RAM, and bot traffic.
[MultiBox](../reference/multibox.md#resource-telemetry) explains the readings.

Run `bun run b0t` again in another terminal to open another instance from the same
checkout. Each launch builds the current code into a private directory and chooses
the first free port starting at 8081. Source edits and later builds leave running
instances on their original build, including when you reload a window.

After a game cache update, reload the affected clients to fetch the selected world's current CRC table and archives. If the client code also changed, launch a fresh wall with `bun run b0t`. Run `bun tools/proxy-check.ts localhost:8081` with the wall's port to check the CRC endpoint, client files and game handshake.

Electron instances share one set of saved accounts and settings, including across
different ports. Unlock the same vault passphrase in each window. Concurrent account
edits preserve each other's changes; bot sessions and builds remain independent.
`PORT=8082 bun run b0t` chooses a fixed port and fails if that port is busy.

For Shield of Arrav and Hero's Quest, run AIOQuester on both accounts in the
same world. Local Electron windows with the same profile directory exchange
partner status across ports. A waiting partner can move a selected, ready quest
to the front of the queue when the current quest ends. A saved partner name
alone doesn't start the other account.

To recover stranded pairs, open **Manage bots**, choose **All profiles**, click
**Select visible**, then choose **Rescue quest pairs**. Check the profile count
and click the green **Rescue quest pairs** button. Repeat in each WALL.
The action starts idle loaded profiles with AIOQuester selected and asks active
unmatched questers to find a replacement. It skips unloaded profiles, paused
bots, other scripts and clients switching worlds. A live pair or open trade stays
together. Each row shows the result.

After a missed handoff, the bot can search beyond its saved partner name.
It continues other ready quests and waits for a compatible partner if its queue
runs out. **Skip quest** cancels the wait for this run. If there is no match,
start an unfinished quester from the opposite gang on the same world. For
Hero's Quest, both bots need to be at compatible stages of the Grip encounter.

Active and waiting partners share quest progress, item counts and pairing
requests in the profile's `Quest Peers` directory. Updates expire after 15 seconds.
Each process removes its file on normal exit. Relaunch the desktop instances with
`bun run b0t` to pick up the new controls and cross-window matching.

The first launch migrates saved data from the existing localhost:8081 Electron
storage. Older app versions keep using their old storage, so restart those windows
once with the updated launcher to participate in shared settings. The old storage
is preserved. `B0T_PROFILE_DIR` can override the common saved-data directory.

Chrome and Firefox still use browser storage, with a dedicated profile for each
port under `~/.local/state/rs2b0t/` (or `$XDG_STATE_HOME/rs2b0t/`). Shared saved data
across ports is available in the Electron viewer.

One wall can run accounts on all three live worlds. Start it with `bun run b0t`, open
**Add bot**, and choose **World 1**, **World 2** or **World 3** beside each saved profile or in
the new-profile form. **load all profiles** uses those saved choices. Existing
profiles keep the wall's default world until you assign one. Scripts, settings,
tabs and profile order stay attached to the account.

Saved world choices survive vault unlocks and profile imports. Profiles already
assigned to World 2 stay there until you change them. Relaunch Electron with
`bun run b0t` to load World 3 support. Close older instances before saving World 3
choices because their vault code still changes World 3 assignments to World 2.

Each rail tile shows its script name, with a state label when paused, stopped or
crashed. The bot panel's status shows the connected world, or the target while
logged out. To move a loaded bot, choose its destination and click **Switch** on
that tile. Its script stops, the client logs out, and the switch completes
automatically. Only that bot reloads; the other bots keep running. A logged-in
account signs back in on the destination world. Its selected script and settings
stay attached to the account; start the script again when ready. **Cancel** keeps
the original world and leaves scripts and auto-login stopped. The in-game logout
button also stops the script and auto-login so the account stays logged out.

The launcher builds one local client and starts one proxy for all three worlds. No
second Electron window or launcher is needed. Profile export/import preserves
world choices. Importing over an already-loaded profile changes its saved choice;
it does not interrupt that profile's current session.

For Chrome DevTools MCP, launch the managed Chrome viewer and configure MCP with
`--browser-url=http://127.0.0.1:9223`. Set `B0T_CDP_PORT` to choose another loopback
port. Additional Chrome instances select a free CDP port, recorded in their profile's
`DevToolsActivePort` file. A dedicated profile is intentional: an ordinary shared browser process includes
unrelated tabs and cannot provide honest bot-only CPU/RAM attribution.

Firefox automation must likewise use a dedicated profile. Do not attach an automation
agent to an everyday Firefox profile: it exposes that profile's cookies and sessions,
and its other tabs/extensions would contaminate capacity numbers.

For an externally managed *dedicated* browser, use
`B0T_RESOURCE_PID=<browser-root-pid> B0T_VIEWER=none bun run b0t`. On Linux that browser
must already be in a dedicated `rs2b0t-viewer-*` cgroup;
otherwise CPU/RAM are explicitly unavailable instead of silently including the terminal
or unrelated tabs.

The managed viewer and local proxy have separate lifecycle states:

- While the Electron/Chrome/Firefox viewer is running, its PID is registered and the
  CPU/RAM rows become live after the first sampling interval.
- If that viewer closes or crashes, the launcher immediately unregisters its PID and
  reports CPU/RAM as unavailable. The proxy deliberately remains available on `PORT`, so
  another already-loaded wall is not cut off merely because the managed window exited.
  The launcher continues supervising the proxy until the proxy exits or you explicitly
  stop it with Ctrl-C/TERM.
- If the proxy exits while a managed viewer is still open, the launcher reports the
  failure, closes and reaps only that owned viewer, and exits nonzero.
- `B0T_VIEWER=none` remains proxy-only. With `B0T_RESOURCE_PID`, it observes that
  externally managed dedicated browser; without one, CPU/RAM stay unavailable. The
  launcher never owns or kills an external PID.

Shutdown cleanup signals only the exact managed viewer and proxy child PIDs launched by
that invocation; it never searches for or kills a shared Firefox/Chrome process.

Each launch removes its private build directory at shutdown. Electron keeps saved
data in `Shared Storage/storage.json` under its original user-data directory and
removes its temporary browser cache at exit. The shared `out/` is only read for
cached navigation and worldmap assets.

To verify multiple instances with real Electron windows and temporary test data:

```bash
bun e2e/desktop-instances-test.ts
```

The [recorded proof](../e2e/desktop-instances/README.md) includes launcher output
from both instances and the shared-account checks.

## See also

- [Build targets](../reference/build-targets.md)

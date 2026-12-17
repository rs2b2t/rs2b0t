# Quest runs and failure reports

Open **Manage bots**. To start everyone, choose **All profiles**, **Select visible**, then **Start AIOQuester** and apply. You can also select individual profiles. Each profile uses its saved quest queue and partners. Check the per-profile result for skipped or failed starts.

Open **Failure reports** on the wall to see quest incidents, abandoned or blocked clue steps, script crashes, and stall guard restarts. Clue reports identify the scroll and the script that was solving it. Select an issue from the list, then expand a profile to inspect the evidence captured before recovery. The bank snapshot opens separately. Copy, download, and close are in the header. Copy or download the group's JSON to share an example with a developer or an LLM. **Export and resolve all** saves the entire inbox as JSON (or copies it to the clipboard in browsers without a file picker), then marks the exported unresolved occurrences as resolved. Their evidence stays in the inbox.

**Clear inbox** hides the current reports and resets the badge for this WALL in this browser. **View cleared** opens their history, including evidence and resolution status. New failures and status updates appear in the inbox.

With the local WALL proxy, reports persist in `quest-inbox/reports.sqlite` under `$B0T_PROFILE_DIR`, or `~/.local/state/rs2b0t` by default (`XDG_STATE_HOME` is supported). Hosted WALL keeps reports in browser storage. Use the inbox export there.

From the checkout, `bun run failure:inbox` prints one example per unresolved failure and its affected profile count. `bun run failure:inbox --monitor` hands one new failure to Codex for local diagnosis and testing. A blocked incident is eligible immediately. An open incident is eligible after ten minutes. An identical failure on the same build is reviewed once. `bun run failure:inbox --reviews` prints the saved results. Expand an occurrence in WALL to read the same review. The monitor needs the local Codex CLI and an authenticated session.

Local WALL instances check the inbox every minute when the Codex CLI is available. The monitor runs the regression tests named in a verified review and records the source fingerprint. Each matching profile checks for a script update. The inbox resolves that occurrence after the profile loads the tested source. Running scripts restart, paused scripts stay paused, and idle profiles keep their selection. Unverified reports stay open. A resolved occurrence records that the fix loaded. Quest completion is tracked separately.

Set `B0T_AUTO_REPAIR=0` before launching WALL to disable its review worker. A separately scheduled `failure:inbox --monitor` can still review reports.

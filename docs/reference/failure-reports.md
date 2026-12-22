# Quest runs and failure reports

Open **Manage bots**. To start everyone, choose **All profiles**, **Select visible**, then **Start AIOQuester** and apply. You can also select individual profiles. Each profile uses its saved quest queue and partners. Check the per-profile result for skipped or failed starts.

Open **Failure reports** on the wall to see quest incidents, abandoned or blocked clue steps, script crashes, and stall guard restarts. Clue reports identify the scroll and the script that was solving it. Select an issue from the list, then expand a profile to inspect the evidence captured before recovery. The bank snapshot opens separately.

**Export unresolved JSON** downloads every active and in-progress occurrence with its full evidence and available review, including reports cleared in this browser. Exporting leaves their workflow states intact. Under **More actions**, you can copy or download a single group, or choose **Export and resolve inbox** to close outstanding reports in the visible inbox after a successful export.

On local WALL, the issue the worker picks up moves to the top of the inbox with a **Codex reviewing** badge. Select it to see the pickup time. The badge changes to **Checking regression tests** during verification and **Reviewed by Codex** when the review is saved. Expand an occurrence to read the result. A stopped review shows **Review interrupted** until another attempt starts.

Use **Start work** when investigating an issue and **Close issue** when it is resolved. The **Closed** view also includes automatically recovered reports. Use **Archive** on a selected issue or **Archive all closed** for the backlog. Open **Archived** and choose **Return to active** to reopen an issue. Group actions apply to matching occurrences in that view. Expand a profile to change a single occurrence.

**Clear inbox in this browser** hides the visible reports on this WALL. **View cleared** shows them again. Choose **Restore to active** for a group or **Restore all to active** for the whole cleared list.

With the local WALL proxy, reports persist in `quest-inbox/reports.sqlite` under `$B0T_PROFILE_DIR`, or `~/.local/state/rs2b0t` by default (`XDG_STATE_HOME` is supported). Hosted WALL keeps reports in browser storage. Use the inbox export there.

From the checkout, `bun run failure:inbox` prints one example per unresolved failure and its affected profile count. Use `bun run failure:inbox --export-unresolved` to print the full outstanding reports as JSON. `bun run failure:inbox --monitor` hands one new failure to Codex for local diagnosis and testing. A blocked incident is eligible immediately. An open incident is eligible after ten minutes. An identical failure on the same build is reviewed once. `bun run failure:inbox --reviews` prints the saved results. Expand an occurrence in WALL to read the same review. The monitor needs the local Codex CLI and an authenticated session.

Local WALL instances check the inbox every minute when the Codex CLI is available. The monitor runs the regression tests named in a verified review and records the source fingerprint. Each matching profile checks for a script update. The inbox resolves that occurrence after the profile loads the tested source. Running scripts restart and paused scripts stay paused. If a script crashes, stops on a failure, or ends its quest queue with blocked quests, WALL restarts it when a verified update matches an occurrence from that run. Pressing Stop or changing scripts cancels that automatic restart. Other idle profiles stay idle. Unverified reports stay open. A resolved occurrence records that the fix loaded. Quest completion is tracked separately.

Set `B0T_AUTO_REPAIR=0` before launching WALL to disable its review worker. A separately scheduled `failure:inbox --monitor` can still review reports.

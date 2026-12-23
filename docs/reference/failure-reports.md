# Quest runs and failure reports

Open **Manage bots**. To start everyone, choose **All profiles**, **Select visible**, then **Start AIOQuester** and apply. You can also select individual profiles. Each profile uses its saved quest queue and partners. Check the per-profile result for skipped or failed starts.

Open **Failure reports** on the wall to see quest incidents, abandoned or blocked clue steps, script crashes, and stall guard restarts. Clue reports identify the scroll and the script that was solving it. Select an issue from the list, then expand a profile to inspect the evidence captured before recovery. The bank snapshot opens separately.

## Export and manage reports

Choose **Export all JSON** to save `failure-reports-all.json` for an LLM. The file includes every occurrence across all profiles, including archived reports and those hidden in this browser. Each entry includes the original evidence, workflow, and any Codex review. Check profile names, bank contents and other evidence before sharing the file. Exporting leaves reports unchanged.

The buttons at the top apply across all views, including hidden reports.

- **Close all** closes active, in-progress and Codex-resolved reports.
- **Archive all closed** moves closed and automatically recovered reports to **Archived**.
- **Clear archive** permanently deletes archived reports and their evidence after confirmation. Export first if you need a copy.

Use **Start work** to track an investigation and **Close issue** to close a group in the current view. Expand a profile for individual actions. Use **Return to active** to reopen a closed or archived report.

On local WALL, a **Codex reviewing** badge marks the issue under investigation. **Checking regression tests** appears during verification. **Reviewed by Codex** means a review was saved without a verified fix. **Review interrupted** means the worker stopped.

**Codex resolved** shows verified fixes awaiting your approval. Choose **Close issue** for one group or **Close Codex resolved** for all groups in this view. In the JSON, `agentReview.phase` records the verdict (`resolved` for a verified fix), `review.result` contains the review, and `repairLoadedAt` records when the profile loaded the fix. The separate `workflow` field tracks your actions.

Under **More actions**, you can export open reports, copy or download one group, or choose **Export and resolve inbox** to close open reports in the visible inbox after a successful export.

**Clear inbox in this browser** hides the visible reports on this WALL. **View cleared** shows them again. Choose **Restore to active** for a group or **Restore all to active** for all cleared reports.

## Storage and automatic reviews

With the local WALL proxy, reports persist in `quest-inbox/reports.sqlite` under `$B0T_PROFILE_DIR`, or `~/.local/state/rs2b0t` by default (`XDG_STATE_HOME` is supported). Hosted WALL keeps reports in browser storage. Use the inbox export there.

From the checkout, `bun run failure:inbox` prints one example per unresolved failure and its affected profile count. Use `bun run failure:inbox --export-all` for the full JSON or `bun run failure:inbox --export-unresolved` for open reports. `bun run failure:inbox --monitor` hands one new failure to Codex for local diagnosis and testing. A blocked incident is eligible immediately. An open incident is eligible after ten minutes. An identical failure on the same build is reviewed once. `bun run failure:inbox --reviews` prints the saved results. Expand an occurrence in WALL to read the same review. The monitor needs the local Codex CLI and an authenticated session.

Local WALL instances check the inbox every minute when the Codex CLI is available. The monitor runs the regression tests named in a verified review and records the source fingerprint. Each matching profile checks for a script update. Loading the tested source leaves the occurrence open for you to close. Running scripts restart and paused scripts stay paused. If a script crashes, stops on a failure, or ends its quest queue with blocked quests, WALL restarts it when a verified update matches an occurrence from that run. Pressing Stop or changing scripts cancels that automatic restart. Other idle profiles stay idle. Quest completion is tracked separately.

Set `B0T_AUTO_REPAIR=0` before launching WALL to disable its review worker. A separately scheduled `failure:inbox --monitor` can still review reports.

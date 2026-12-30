[Manual](../README.md) › [Live WALL](run-the-live-wall.md) › Quest pairs

# Pair accounts for quests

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

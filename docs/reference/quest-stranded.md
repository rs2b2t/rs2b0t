[Manual](../README.md) › [Quests](../QUESTS.md) › Stranded walk-out

# Stranded walk-out

Some places have no walk out: an instanced room, a one-way drop, a waiting room
whose exit is a scripted portal. A bank walk from inside plans nothing, and every
quest started from the same tile fails the same way. Before this page, the engine
blocked each quest in turn and then stopped the run.

Now a failed bank walk asks the planner whether the tile is the cause, and if so
takes the account out before it parks anything.

## When it runs

A bank walk fails on any of these: a `scanBank`, `withdraw`, `deposit` or `buy`
step, banking the pack before a quest, banking spillover, banking for a resumed
quest, the walk back after a finished quest, or a preparation or restart that
misses its bank three times. Under attack, a preparation or restart asks as soon
as one exit or bank walk fails, and so does the restore after a preparation, which
asks at no other time. The engine then asks the planner for a pure-walk path to
the six nearest banks by air.

| Answer | Verdict | What happens |
|---|---|---|
| any bank has a path | routable | the old failure path, unchanged; not asked again from this tile for a minute |
| every bank answers `unreachable` | stranded | the walk-out below |
| a timeout, a spent budget, an unwalkable tile | unknown | the old failure path |

`unreachable` is the only answer that searched everything the planner can reach,
so one other answer keeps the old behaviour.

## The walk-out

1. **Declared pockets.** A module lists the pockets it can leave in
   `QuestModule.pockets`, each with `contains(tile)` and `leave(log)`. The pocket
   the account stands in is left by its own way out. When that lands it in
   another pocket, that one is left in turn, up to four deep.
2. **A teleport the pack pays for.** Spells first (runes, Magic level and quest
   gates from the teleport catalog, with a worn elemental staff supplying its
   runes), then one destination for each held piece of jewellery. The
   catalog's Wilderness limits apply, and landings within 30 tiles or inside the
   pocket are skipped before a piece's destination is chosen, so a glory beside
   Edgeville still offers Karamja. Up to three are sent, each through
   `executeTeleportHop`.
3. **Park.** When nothing moved the account, the running quest parks with the
   reason `stranded at (x,z): ...`. It's a park, not a block, so the usual three
   parks still give up on it.

A way out that failed is not run again from the same tile for 3 minutes. A
stranded tile is held for 10 minutes: a bank walk that fails from it parks at
once, without another walk-out or teleport.

## While stranded

Only the quests whose legs go on from the tile may start: those with a declared
pocket that contains it, or a `resumeAt` that covers it. When no selected quest
qualifies, the run stops with the stranding as its reason.

A park whose reason was the tile lifts once the account stands anywhere else, a
death or a random event for instance, and its park count goes back down by one.

## Areas the engine already knew

Two places stopped the run before, and now try the walk-out first:

- **A failed `recover` step**, four times running. The other declared pockets
  and the teleport get a turn. When they fail and a selected quest goes on from
  inside, the recovery is held 3 minutes and that quest runs; otherwise the run
  stops with the same reason as before.
- **Standing in a blocked or unselected quest's `resumeAt` area.** When the tile
  lies in a declared pocket, that pocket's way out runs, then the teleport.
  Areas no module declares as a pocket stop the run as before.

## Declaring a pocket

```ts
const cell: QuestPocket = {
    name: 'the prison cell',
    contains: tile => inCell(tile),
    leave: log => pickTheCellLock(log)
};

export const jailbreak: QuestModule = {
    // ...
    pockets: [cell]
};
```

`leave` runs only when a bank walk or a quest switch cannot be planned from inside.
The quest's own legs inside the pocket never call it, so a pocket costs nothing
until the account is stuck. `decide()` stays pure: the pocket is module data, and
the engine runs it outside the snapshot.

## Walk graph additions

The Castle Wars waiting rooms' exit portals (locs 4389 and 4390) are curated
travel edges to the lobby, from the tile south of each portal. Accounts left in a
waiting room now plan an ordinary bank walk out.

## Source

| File | Holds |
|---|---|
| [`engine/stranded.ts`](../../src/bot/api/ai/quests/engine/stranded.ts) | pure: the verdict, the holds, pocket lookup, the teleport choice |
| [`exec/walkout.ts`](../../src/bot/api/ai/quests/exec/walkout.ts) | live: the planner probe, pockets left in turn, the teleport sends |
| [`engine/QuestEngine.ts`](../../src/bot/api/ai/quests/engine/QuestEngine.ts) | where a failed bank walk, recovery or quest switch calls it |
| [`castleWarsExit.ts`](../../src/bot/event/webwalk/castleWarsExit.ts) | the waiting-room portal edges |

## See also

- [Quest engine](quest-engine.md)
- [Module shape](quest-module-shape.md)
- [Preparation and recovery](../decisions/quest-preparation-recovery.md)

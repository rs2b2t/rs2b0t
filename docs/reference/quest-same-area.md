[Manual](../README.md) › [Quests](../QUESTS.md) › Same-area quests

# Same-area quests together

AIOQuester runs its queue one quest at a time. With **Work same-area quests together** set, the
quests of a ticked combination run side by side, so one bank visit and one walk serve several of
them. No combination is ticked by default, and then the engine never leaves its one-quest path.

| Piece | Where |
|---|---|
| Combinations, pack slots, extra kit | [`data/areaGroups.ts`](../../src/bot/api/ai/quests/data/areaGroups.ts) |
| Bank list, choice of the next quest, whose item is whose | [`engine/sameArea.ts`](../../src/bot/api/ai/quests/engine/sameArea.ts) |
| Turn change between two steps | [`engine/QuestEngine.ts`](../../src/bot/api/ai/quests/engine/QuestEngine.ts) |

## Which quests take part

A quest takes part when it is in the quest queue, meets its requirements, and has nothing left to
train or gather. A parked, blocked, skipped or held-out quest leaves the combination until the
queue lets it run again; the others go on. A quest that still has to train waits, and the queue
picks it up after the rest. When two ticked combinations share a quest, the one under way is
finished first.

## The bank visit

The first visit draws the record items of every quest that fits the pack, the extra `kit` of
`AREA_QUESTS`, the largest coin float among them, and the food of the quest that eats most. `slots`
is the most pack slots a quest fills at once. Quests are added in the order of the combination
while their slots, the coins and the food stay within 28. A quest left out joins later, when there
is room, with a bank visit of its own.

A bank step goes to the nearest bank instead of the quest's own. A quest that has started gets no
record items: its own steps know what is left. A visit cut short before the bank opened is tried
again, three times in all; after that each quest makes its own bank trips.

The quests share one ration. A quest that has to eat and takes the turn with less than half of its
food left goes to the bank for the rest first, when the bank has any. It looks once for each turn it
takes, and not below ground, in a fight or right after a restart.

A script that starts with quests half done takes them up together. When such a quest gets the turn
and the pack has no room for its slots, the coins and the food, the spillover is banked first.

## Whose turn it is

After each step the engine asks where the running quest goes next. A step within 16 tiles is done
at once. Otherwise the next step of each other quest is priced with the navigator, and the shortest
walk gets the turn if it saves 10 tiles or more. These rules keep the turn from bouncing:

- a quest that took the turn does one step before the next comparison;
- a step that is failing stays with its quest, whose watchdog parks it;
- a combination changes hands at most 60 times.

A step says where it is done through its `anchor`, `shop` or `stop`. A `custom` step says so with
`at`. A step without a place is neither left nor chosen, which suits a leg inside a maze or a
quest-only door. Out of a cellar, only a quest with the same `hops` can take over.

## Items

A quest sees neither the items of the other quests nor what a finished one left behind, so a module
that banks what it does not know leaves them alone. A quest that has to eat does see the shared
food. Its deposits keep what an open quest needs, the coins, and the food of a quest that has to
eat. A deposit made for room is skipped when that leaves nothing to bank. Ownership comes from the record items, the
module's `tools` as whole words, and `items` in `AREA_QUESTS`. A quest marked `bare` there sees
everything: Waterfall Quest empties the pack and takes off what is worn, and the tomb turns away
whoever still carries a weapon. The others fetch their things again. While a quest decides,
`QuestFood.name` is the food in the pack, whichever quest it was drawn for.

A finished quest skips its walk back to a bank when another one under way has a step from there.
It still runs its module's `exit`, which for Plague City also reads the teleport scroll.
After a death the bank visit is made again. It draws coins and food; a quest that has started
fetches what else it lost by its own steps.

## Add a combination

Add a line to `AREA_GROUPS`, and one to `AREA_QUESTS` for each quest that has none. List a
combination only when an account has finished all of it in one interleaved go: the map shows how
near two quests are, and says nothing about what their kits do to each other. Leave out quests
that need a partner. Put quests with small kits first, since the order decides who gets the pack.

## See also

- [Quest engine](quest-engine.md)
- [Quest provisioning](quest-provisioning.md)
- [Module shape](quest-module-shape.md)

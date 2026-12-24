[Manual](../README.md) › [Quests](../QUESTS.md) › Kits and pack room

# Kits, pack room and banked draws

Opt-in additions to [quest provisioning](quest-provisioning.md). A module that sets none of
the fields below behaves as before: `freshenPack`, the food and coin floats, and the
resume trim are unchanged.

| Piece | Where | Turned on by |
|---|---|---|
| Kits by id | [`engine/kit.ts`](../../src/bot/api/ai/quests/engine/kit.ts) | a module calling `kitStep` |
| Room for a withdrawal | [`exec/room.ts`](../../src/bot/api/ai/quests/exec/room.ts) | `room` on a `withdraw` step |
| Room for a deposit | [`engine/room.ts`](../../src/bot/api/ai/quests/engine/room.ts) | `room` and `roomKeep` on a `deposit` step |
| Spent items | `QuestModule.spent`, `deposit.shed` | the module |
| Banked draws | [`engine/bankedDraw.ts`](../../src/bot/api/ai/quests/engine/bankedDraw.ts) | `QuestModule.toolIds` |
| Food redraw | `foodRedrawPlan` in [`engine/provisioning.ts`](../../src/bot/api/ai/quests/engine/provisioning.ts) | `QuestModule.foodAgain` |
| Blade for the fights | `bladeForHand` in [`weapons.ts`](../../src/bot/api/ai/quests/weapons.ts) | `QuestModule.melee` |
| Drop guard | [`engine/dropGuard.ts`](../../src/bot/api/ai/quests/engine/dropGuard.ts) | `QuestModule.keepFromDrop` |

## Kits

A `KitLine` names one item by exact object id, with a quantity and four optional flags:
`stackable` (one slot whatever the count), `worn` (a worn copy counts as held), `optional`
(drawn when banked, never waited for) and `alts` (other objects that serve as well, best
first). `resolveKitAlts` settles a line on the first alternate the pack or worn slots hold,
else the first the cached bank holds, else the line's own id.

`kitStep(kit, lines, snap, { bank, room })` returns:

| Pack and bank | Step |
|---|---|
| every required line held | `null` |
| bank unread | `scanBank` |
| bank holds none of what is short | `wait` naming each missing line |
| otherwise | one `withdraw` by id, labelled `kit`, carrying `room` |

Kits only draw from the bank. Shops, gathering and training stay with the module's `gather`
functions and with `questPreparationRequest`.

## Room at the bank

A keep list is by id, so a pack full of kept items has no room for a kit, and a deposit over
it banks nothing. A `RoomKeep` says what may still go:

- `caps`: the most copies of a kept id the next steps use. Copies above a cap are surplus.
  An id with no cap is never banked for room.
- `foods`: the quest's food ids, best first. `foodFloor` is the least food, all ids together,
  that stays; it defaults to `ROOM_FOOD_FLOOR` (5).

`planRoomTrims` banks every surplus copy first, then food above the floor, worst first, and
only as many as the room still lacks. It never takes an id below what the kit itself wants. A
capped stack frees its slot only when all of it is banked, so a cap of 10 on 95 runes frees
nothing.

**Withdraw.** With `room` set, the step counts the slots its items take. A stack takes one
slot, or none when the pack already holds it. Stackability comes from the object cache. When
the items do not fit, the step banks the trims, draws back the copies each keeps, then
withdraws. A line that still fails at a full pack logs `no room in the pack`, so the log
blames the pack, not the bank.

**Deposit.** `room: N` asks for N free slots. After the usual keep and `caps` pass, the step
runs the same trim with `roomKeep`. `shed` ids are banked even when a `keep` name matches them,
which is how a step says the quest is done with one pickaxe of several.

`roomDepositFrees(snap, keepIds, keep)` counts the least number of slots such a deposit frees:

- every item it does not keep, a stack as one slot;
- copies over a cap, and every copy when the cap is 0;
- food above the floor;
- slots the pack read does not account for.

A plan asks for its deposit only while this is above 0. `shedAllBut(snap, ids, keep)` caps
at 0 every held alternate but the one in use. Items in `UNBANKABLE_IDS` are never counted:
the bank refuses a bloated toad.

The engine remembers a deposit for room that left the pack short (`RoomNotes`). Asked again
over the same pack, it parks at once, naming what fills the pack, instead of running the
watchdog's eight steps.

A trim checks the pack after its redraw. When a kept count did not come back, it logs the count
the pack holds, not the count it meant to keep, and fails the step while the bank is still open,
so the quest can retry there. A withdrawal that fails this way draws none of its kit.

## Spent items

`QuestModule.spent(snap)` lists ids the quest is done with. The banked-item draw never draws
them, and the resume trim banks them even though they are quest items.

## Banked draws

`freshenPack` banks the pack to nothing when a quest starts, so another quest underway can find
its key, seal or feather in the bank and fetch it again. With `toolIds` set, the engine puts a
`withdraw` of one copy ahead of the decided step when:

- the step names the item: a `useOn` or `equip` item, or a `custom` step's `needIds`; or
- one copy moved from the bank to the pack changes `decide` (`withOneDrawn`, compared by
  `decisionKey`), and the changed decision is not a deposit that would bank it again.

It skips coins, runes, the quest's and the host's foods, spent ids, a decided step that is
already a bank visit, and any id drawn `BANKED_DRAW_CAP` (2) times this run. Alternates are
tried in order with the earlier ones drawn, so of two banked pickaxes only one comes out. A
failed draw stops the draws for the run.

`decide` is called on what-if snapshots, so a module that sets `toolIds` must keep `decide`
free of side effects, as [Add a quest](../how-to/add-a-quest.md) already asks.

## Food redraw

The food float closes once drawn, and eating does not reopen it. A module whose next fight or
walk needs the food back returns true from `foodAgain(snap)`. The engine then redraws up to
`food` once per run, before the decided step. A walk cut short leaves the one redraw unspent.
Death, completion and skip reset it.

## Blade for the fights

The pack is banked when a quest starts, blade included, and what is worn stays worn. So an account
that last cast spells came to a melee fight with its staff. With `melee` set, the engine looks at the
hand before it provisions:

- empty, or a staff with no runes in the pack: the best blade of pack and bank that the account may
  wield is drawn and wielded;
- any other weapon stays, even when the bank holds a better one.

It spends three steps on this at most, so a refused wield does not hold the quest. The staff, or a
blade that could not be wielded, goes back to the bank before the supplies are drawn. Leave the flag
out where a fight is cast or no weapon may come along, and for a module that arms itself or owns its
inventory.

## Drop guard

Some quests drop anything not on their own keep list to free a slot: Lost City's axe and
branch steps, and Elemental Workshop's ore. A module lists its half-made, unbuyable items in
`keepFromDrop`. The engine registers them on start, and `dropProtected(id, self)` names the
owner for any other quest.

## See also

- [Quest provisioning](quest-provisioning.md)
- [Module shape](quest-module-shape.md)
- [Quest engine](quest-engine.md)

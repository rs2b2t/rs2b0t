[Manual](../README.md) › [Quests](../QUESTS.md) › Sourcing

# Where a missing item comes from

A quest module names one place for an item: a shop, a spawn or its own `gather` function.
[`engine/sourcing.ts`](../../src/bot/api/ai/quests/engine/sourcing.ts) looks for another one
when that place cannot give it. The engine passes every decision outside a sealed quest area
through `sourceStep`, which returns the step, or the step that gets what it is missing.
`decide()` itself does not change.

## What is checked

| Step | Replaced when |
|---|---|
| `buy` | the bank has the item, the shop has failed, or the coins are short |
| `withdraw` | the bank has some of the items, or none |
| `grabGround` | the bank has the item, or the spawn has failed |
| `useOn`, `equip` | the item it uses is not in the pack |
| `wait` with `prepareItems` | the bank has them, or the host's preparation has failed at them |
| `wait` with `prepareFood` or `prepareSkills` | the host's preparation has failed at them |

A step that takes something into a full pack is preceded by a deposit of what the quest does
not use. A `custom` step runs as the module returned it, so a module checks the items of its
own legs.

## The order

`sourceItem` returns the first of these that has not failed:

1. The bank. An unread bank is read first, and a noted copy in the pack is turned back there.
2. The module's own `gather` function, unless it returns a wait. What that step lacks in turn
   is looked for in the same way, three ingredients deep.
3. The shops and ground spawns in
   [`data/sources.ts`](../../src/bot/api/ai/quests/data/sources.ts), nearest first. A shop the
   account cannot pay yet comes last.
4. The host's preparation, which gathers, makes, buys and trains through AccountLeveler. It is
   not asked for an item only a quest gives.

`data/sources.ts` lists the shops an ordinary account can walk to. Shops behind a quest, a guild
or the Wilderness are left out.

### Coins

The bank pays first. The engine pickpockets up to 500 missing coins at once. The host earns more
than that, up to 30,000, and the engine takes on as much as 2,500 when the host cannot. A purchase
the account cannot cover at the module's estimate goes ahead when it can pay the shelf's own price.

## Failed sources

[`engine/sourceLedger.ts`](../../src/bot/api/ai/quests/engine/sourceLedger.ts) counts failures in
a row by item and source. A source that is out of tries is passed over for a time, then asked again.
A success clears its count.

| Source | Tries | Passed over for |
|---|---|---|
| shop | 2 | 10 minutes |
| ground spawn | 2 | 5 minutes |
| the module's own way | 3 | 10 minutes |
| pickpocketing | 3 | 10 minutes |
| the host's preparation | 1 | 20 minutes |

After the first miss at a spawn the account stands by it until the item is back, for 62 seconds
at most and only while nothing attacks it. A step cut short by a death, a skip or a random event
is not counted.

The first move on to each further source resets the quest's watchdogs, so a search across
several towns is not taken for standing still.

## When nothing is left

The step becomes a blocked wait, which [sets the quest aside](quest-stuck.md#set-aside) at once.
Its reason names the item, the count and what was tried:

```text
cannot get 1 Hammer: tried Arhein's shop at (2803,3430), the preparation run
```

A quest that has not started checks all its record items first. It names each one nothing is left
for before any time goes into the others.

## Steps a module can return

| Helper | Asks for |
|---|---|
| `prepareItem(item, count, reason)` | an item the module has no way to get |
| `needCoins(count, reason)` | coins, pack and bank together |
| `needLevels(levels, reason)` | levels the next step needs |
| `needRations(count, reason)` | food the bank has none of |
| `blockedStep(reason)` | nothing; the quest is set aside with that reason |

`waitStep` is for something that comes by itself, a respawn or a boat. A `waitStep` for an item
nobody brings costs two recoveries before the quest is set aside.

## Lost gear

A death keeps three items. [`shopGear.ts`](../../src/bot/api/ai/quests/shopGear.ts) arms and
dresses the account from the pack, the bank and the shops:

| Function | Does |
|---|---|
| `armAgain` | wields the pack's best melee weapon, else draws the bank's, else buys one |
| `buyGear` | buys the best piece the levels allow for a fifth of the coins, else the cheapest |
| `dressAgain` | puts back what was worn: the same piece, else the best there is for its slot |

## See also

- [Stuck quests](quest-stuck.md)
- [Quest provisioning](quest-provisioning.md)
- [Death guard](quest-death-guard.md)
- [Preparation and recovery](../decisions/quest-preparation-recovery.md)

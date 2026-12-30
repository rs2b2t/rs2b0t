[Manual](../README.md) › [Testing](../TESTING.md) › Quest harness method

# Quest harness method

## Choosing a starting state

An inventory seed exercises the quest with supplies already in hand. A bank seed
also tests withdrawals and loadout selection. For a bank run, clear open dialogs
before depositing the `bank:obj:qty` items and start with an empty pack. The
[seeding helper](seeding-test-accounts.md) handles noted items for bulk stock.
A full run checks journal completion and a clean stop.

For an individual stage, [the Shilo harness](../../e2e/shilo-solo-test.ts) accepts
`--stage` and `--bits` for quest state and `--tele` for the starting tile. A tool
added to the fixture can hide a missing acquisition step, as in
[Watch Tower](../decisions/quest-pitfalls-habits.md#watch-tower).

## Death and timing

`::death` applies `~damage_self(999)` and respawns the account at Lumbridge
`(3221,3218)`. The engine keeps one of each of the three most valuable items.
A stack of coins comes back as a single coin.

At `--speed 300`, the engine runs twice as many ticks per second as a 600 ms
world. [Rogue's Purse](../../e2e/roguespurse-test.ts) uses the change in
`host.tickCount` to compare herbs per tick across speeds. The engine accepts
up to five user events per tick.

## Deployment

The engine serves `public/bot/` to every session. Deploy `botclient.js`,
`navworker.js` and their source maps together so the client and navigator
use the same build. A concurrent deploy during startup can change which
bundle loads. The AIOQuester queue log shows which quest actually started.

## See also

- [Quest harness recipes (A–D)](quest-harness-recipes.md)
- [Quest harness recipes (Ea)](quest-harness-recipes-22.md)
- [Quest harness recipes (El–Er)](quest-harness-recipes-4.md)
- [Quest harness recipes (Fam–Figh)](quest-harness-recipes-2.md)
- [Quest harness recipes (Fis)](quest-harness-recipes-21.md)
- [Quest harness recipes (G)](quest-harness-recipes-11.md)
- [Quest harness recipes (Haz–Hol)](quest-harness-recipes-8.md)
- [Quest harness recipes (Her)](quest-harness-recipes-19.md)
- [Quest harness recipes (Hor)](quest-harness-recipes-10.md)
- [Quest harness recipes (I–L)](quest-harness-recipes-3.md)
- [Quest harness recipes (Leg)](quest-harness-recipes-20.md)
- [Quest harness recipes (M)](quest-harness-recipes-6.md)
- [Quest harness recipes (N–O)](quest-harness-recipes-14.md)
- [Quest harness recipes (P–R)](quest-harness-recipes-5.md)
- [Quest harness recipes (Sea–Shades)](quest-harness-recipes-7.md)
- [Quest harness recipes (Sheep–Shield)](quest-harness-recipes-12.md)
- [Quest harness recipes (Tai–Temple)](quest-harness-recipes-9.md)
- [Quest harness recipes (Tree–Tribal)](quest-harness-recipes-13.md)
- [Seeding test accounts](seeding-test-accounts.md)

[Manual](../README.md) › [Quests](../QUESTS.md) › Add a quest

# Add a quest

1. Add the ID, name, quest points, requirements and items to [`data/quests.ts`](../../src/bot/api/ai/quests/data/quests.ts).
2. Write a [quest module](../reference/quest-module-shape.md) in `defs/`. Its `decide()` function chooses the next step from the current snapshot.
3. Register the module in [`defs/index.ts`](../../src/bot/api/ai/quests/defs/index.ts).
4. Test `decide()` with [snapshots](../../test/api/ai/quests/). A [bank-seeded run](../reference/quest-harness-method.md) also exercises provisioning.

[Cook's Assistant](../../src/bot/api/ai/quests/defs/cooksassistant.ts) is a small example.
[Priest in Peril](../../src/bot/api/ai/quests/defs/priestperil.ts) covers level changes and gated doors.
[Watch Tower](../../src/bot/api/ai/quests/defs/watchtower/) handles [areas connected by scripted crossings](../decisions/quest-pitfalls.md#sealed-pockets-and-the-baked-graph).

## See also

- [Quest engine](../reference/quest-engine.md)
- [Exec primitives](../reference/quest-primitives.md)
- [Stranded walk-out](../reference/quest-stranded.md), for a quest with places no walk leaves
- [Quest pitfalls](../decisions/quest-pitfalls.md)

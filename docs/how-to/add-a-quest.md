[Manual](../README.md) › [Quests](../QUESTS.md) › Add a quest

# Add a quest

1. Add the record to [`data/quests.ts`](../../src/bot/api/ai/quests/data/quests.ts), id, name, quest points, requirements, items.
2. Write `defs/<quest>.ts`: anchors as `Tile` constants, `NpcStop`s with `prefer`
   lists, `gather` functions for anything the bot must fetch, and a `decide()` that
   reads only the snapshot.
3. Register it in [`defs/index.ts`](../../src/bot/api/ai/quests/defs/index.ts).
4. Add a unit test for `decide()`. It is a pure function, so every branch is
   testable without a client. See [`test/api/ai/quests/`](../../test/api/ai/quests/).
5. Add the quest's journal stages to `QUEST_STAGES` in
   [`quest-stages.fixture.ts`](../../test/api/ai/quests/regression/quest-stages.fixture.ts), one
   line. The regression suite then runs `decide()` at each stage with the pack lost and the bank
   stocked, unread or empty, with no coins, with a pack full of junk and at the lowest levels
   the quest allows. It fails on a step the account cannot do, so ask for a missing item with a
   [sourcing helper](../reference/quest-sourcing.md#steps-a-module-can-return), not with `waitStep`.
6. Polish non-required stats: ideal smoke first, then realistic bank-seed, then
   **lower combat (etc.) until red**, store proven floor + failed floor + next
   probe in the module; wire `warnReadiness`; update [Testing](../TESTING.md) when
   a headed run moves the floor. Later add power-level tactics (safespots, …).
7. Prefer bank-first realistic harnesses (`bank:` seeds) before
   claiming the quest is done, inv+max only proves the mid-quest loop.

Start from [`defs/cooksassistant.ts`](../../src/bot/api/ai/quests/defs/cooksassistant.ts) for
the simple shape, [`defs/priestperil.ts`](../../src/bot/api/ai/quests/defs/priestperil.ts)
for one with level changes, gated doors, and a long item chain, or
[`defs/watchtower/`](../../src/bot/api/ai/quests/defs/watchtower/) for one large enough to need a
directory.

Watch Tower is also the reference for a quest whose map is **sealed pockets**. Nine

## See also

- [Quest engine](../reference/quest-engine.md)
- [Sourcing](../reference/quest-sourcing.md)
- [Stuck quests](../reference/quest-stuck.md)
- [Exec primitives](../reference/quest-primitives.md)
- [Stranded walk-out](../reference/quest-stranded.md), for a quest with places no walk leaves
- [Quest pitfalls](../decisions/quest-pitfalls.md), the lessons each quest paid for

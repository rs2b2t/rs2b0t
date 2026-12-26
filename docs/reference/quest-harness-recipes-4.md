[Manual](../README.md) › [Testing](../TESTING.md) › Quest harness recipes

# Quest harness recipes (El–Er)

Per-quest seed and stage commands, with what each recipe has proven.

## Elemental Workshop, harness recipes and combat floor search

Polish goal (all quests with non-required combat): find the **bare minimum**
stats that still clear, record fails, then later branch tactics by power level
([Quests, proven floors](../reference/quest-eligibility.md#bot-proven-floors-polish-goal)).

| Recipe | What it proves | Status |
|---|---|---|
| Inv seed + `statsCsv=max` | Mid-quest loop | **PASS** |
| Bank seed + skills 20 + combat 40/40/25/40 | Low combat | **FAIL** (Water elemental death, before the change below) |
| Bank seed + skills 20 + combat 50/50/40/50 | Bare-min combat (so far) | **PASS** (~270s, local bank fixture) |
| Bank seed + combat 20/20/20/23 | Next lower probe | not run yet |
| Official skills only (20/20/20) | Server eligibility | required; combat not gated |

The run that died had attacked the Water elemental itself. None of those that roam the workshop
hunts, so the quest leaves them alone now and fights only the Earth elemental a rock sets down,
which the [fight model](quest-fight-model.md) prices: with a sword four lobsters at level 20 and
none from 30, or Strikes from past its leash from Magic 6.

The ideal smoke run is this:

```sh
HEADED=1 bun e2e/aio-quest-test.ts http://localhost:8890 ew1 elemental_workshop 15 \
  'knife:1,hammer:1,bronze_pickaxe:1,thread:1,leather:1,needle:1,coal:4,lobster:15,steel_scimitar:1' \
  max Lobster 'speed 300' '2716,3481'
```

Realistic bank-seed at **proven floor** (safe default for writers):

```sh
HEADED=1 bun e2e/aio-quest-test.ts http://localhost:8890 ewreal elemental_workshop 25 \
  'bank:knife:1,bank:hammer:1,bank:bronze_pickaxe:1,bank:thread:2,bank:leather:1,bank:needle:1,bank:coal:8,bank:lobster:20,bank:steel_scimitar:1,bank:coins:50000' \
  'mining:20,smithing:20,crafting:20,attack:50,strength:50,defence:40,hitpoints:50' \
  Lobster 'speed 300' '2725,3491'
```

## Ernest the Chicken, stage-scoped harness

[`e2e/ernest-chicken-229-live.ts`](../../e2e/ernest-chicken-229-live.ts) drives
the quest from a clean account, or one stage of it. `--stage N` sets
`%haunted` and relogs; the module reads the quest tab, not the varp.

```sh
HEADED=1 bun e2e/ernest-chicken-229-live.ts --stage 0 --until 3 --minutes 90   # end to end
HEADED=1 bun e2e/ernest-chicken-229-live.ts --stage 2 --until 3 --minutes 60   # the three parts
HEADED=1 bun e2e/ernest-chicken-229-live.ts --stage 1 --until 2 --minutes 20   # Oddenstein, on L2
HEADED=1 bun e2e/ernest-chicken-229-live.ts --stage 2 --until 3 --poisoned     # Search-first branch
```

The bank is seeded with coins and food and nothing else. The spade, poison, fish
food and closet key all have sources in the world, and seeding one hides whether
the bot can find it.

Measured end to end at the default `--tick 300`: **11 minutes** from a clean
account, no parks.

Three details govern this harness:

- **`--poisoned` sets `haunted_manor_fountain_poisoned`.** The gauge leg Searches
  the fountain first and only fetches poison and fish food if the piranhas bite,
  because the latch is not readable. A fresh account always takes the bitten
  branch, so the other half is only reachable on a resume, or with this flag.

- **Stats are set to 70, not `~maxme`.** A maxed account hides reach and damage
  problems, and nothing in Draynor Manor is aggressive anyway, the only
  guaranteed damage in the quest is the 1 hp piranha bite from searching the
  fountain before it has been poisoned.
- **The harness defaults to :8890.** Ernest is free-to-play; the shared bank
  seed helper uses noted deposits and verifies the food float before starting.

Next lower probe of the Elemental Workshop:

```sh
HEADED=1 bun e2e/aio-quest-test.ts http://localhost:8890 ewprobe elemental_workshop 25 \
  'bank:knife:1,bank:hammer:1,bank:bronze_pickaxe:1,bank:thread:2,bank:leather:1,bank:needle:1,bank:coal:8,bank:lobster:25,bank:steel_scimitar:1,bank:coins:50000' \
  'mining:20,smithing:20,crafting:20,attack:20,strength:20,defence:20,hitpoints:23' \
  Lobster 'speed 300' '2725,3491'
```

Expect `check the bank` / `withdraw` after book/key. After journal **ENTERED**,
death recovery re-enters with **Push** (no key) and re-withdraws bank tools.

## See also

- [Quest harness recipes (A–D)](quest-harness-recipes.md)
- [Quest harness recipes (Big)](quest-harness-recipes-17.md)
- [Quest harness recipes (Dig)](quest-harness-recipes-15.md)
- [Quest harness recipes (Ea)](quest-harness-recipes-22.md)
- [Quest harness recipes (Fam–Figh)](quest-harness-recipes-2.md)
- [Quest harness recipes (Fis)](quest-harness-recipes-21.md)
- [Quest harness recipes (Fre)](quest-harness-recipes-18.md)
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
- [Quest harness recipes (U)](quest-harness-recipes-16.md)
- [Quest harness method](quest-harness-method.md)
- [Seeding test accounts](seeding-test-accounts.md)

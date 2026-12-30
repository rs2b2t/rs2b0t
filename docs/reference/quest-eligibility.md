[Manual](../README.md) › [Quests](../QUESTS.md) › Eligibility

# Quest eligibility

[`EligibilityEvaluator`](../../src/bot/api/ai/quests/EligibilityEvaluator.ts) reports each quest
as `DONE`, `READY`, or `BLOCKED` **with reasons**, combining
[`RequirementChecker`](../../src/bot/api/ai/quests/RequirementChecker.ts) (quest points, skill
levels, prerequisite quests) and [`ItemChecker`](../../src/bot/api/ai/quests/ItemChecker.ts)
(inventory and bank).

Items are `mustHave` or `acquirable`, the difference between "you cannot start this"
and "the bot will go and get it". `AIOQuester` consumes eligibility to choose what to run.

## Combat readiness

[`data/quests.ts`](../../src/bot/api/ai/quests/data/quests.ts) lists the server requirements.
A character can meet those requirements and still die in combat. On first activation,
the engine logs any message from the module's optional `warnReadiness()` hook.
The warning leaves the quest in the queue.

The lowest combat profile that completed a run depends on the gear and supplies
used in that run. [Elemental Workshop results](quest-harness-recipes-4.md) include
both a successful profile and a death at lower stats.

Elemental Workshop reference constants
([`supplies.ts`](../../src/bot/api/ai/quests/defs/elementalworkshop/supplies.ts)):

| Constant | Role |
|---|---|
| `EW_OFFICIAL_SKILLS` | Server gates (20 mining / smithing / crafting) |
| `EW_PROVEN_COMBAT_FLOOR` | Lowest profile that cleared with a bank seed (50/50/40/50) |
| `EW_FAILED_COMBAT` | Died to the Water elemental (40/40/25/40) |
| `EW_PROBE_COMBAT` | Untested profile (45/45/30/45) |

## See also

- [Seeding test accounts](seeding-test-accounts.md)
- [Quest engine](quest-engine.md)

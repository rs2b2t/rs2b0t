<!-- Quest fight step: the shared fight loop, its leave rule and the prayer hold. -->

# Quest fight step

A quest that fights one npc to its death can return a `fight` step instead of a `custom` loop
of its own, or call `fightByHand` ([`exec/openFight.ts`](../../src/bot/api/ai/quests/exec/openFight.ts))
inside one with the fight it planned. It builds on the [fight model](quest-fight-model.md).

```ts
return { kind: 'fight', npc: 'Monk of Zamorak', anchor: MONK_ROOM, pray: 'melee' };
```

| Field | Default | Meaning |
|---|---|---|
| `npc`, `npcId` | | the target by name, or by exact id when the name is shared |
| `anchor`, `radius` | radius 16 | where the step walks first, and how far the target may stand |
| `budgetMs` | 3 minutes | an unfinished fight gives up after this |
| `pray` | none | a protection prayer held until the step ends |
| `strikes` | none | Strikes are thrown at the target in place of blows, for as long as the pack pays for them |
| `foe` | from content stats | the npc as the quest planned for it, when it also casts, shoots or breathes |
| `pricedPerMinute` | from the foe's stats | hitpoints a minute the fight is priced to cost |
| `retreat` | nearest bank | where a fight that is left walks to |
| `leave` | none | a quest's own reason to leave, asked at every look |
| `escape` | none | leave by teleport, see the [death guard](quest-death-guard.md) |

## Files

| File | Holds |
|---|---|
| [`fight/decide.ts`](../../src/bot/api/ai/quests/fight/decide.ts) | `FightWatch` folds the looks into a reading; `decideFight` judges it; `startGate` |
| [`fight/leave.ts`](../../src/bot/api/ai/quests/fight/leave.ts) | the leave rule and the price a minute |
| [`exec/fight.ts`](../../src/bot/api/ai/quests/exec/fight.ts) | `fightLoop` over a `FightEnv`, and the live step |

`decideFight` is pure. `fightLoop` reads and acts only through `FightEnv`, so the tests run it
against a scripted fight.

## The loop

1. Walk to the anchor, then wait up to 10 ticks for a target to spawn. The pick prefers an npc
   already on the account, then one it can walk to, and skips one another player is fighting.
2. Price the fight from `NPC_COMBAT_DB` and the worn bonuses, unless the step names a price.
3. Top up before the first blow to `fightStartHp`. A fight the leave rule would end at once,
   at the eat line with no food, is refused.
4. Raise the held prayer, at the target, not on the walk, and wait until it shows on before the
   first attack, so it covers the opening hit. A prayer that can't go up, under its level or out
   of points, is logged and the fight goes on food alone.
5. Each tick: look, judge, then run the host's `Sustain` (a bite or a prayer), and only on a
   tick it did not spend send the attack again.

The host waits to eat until a bite heals in full. On a small bar that is one hit from death, so
the step itself eats once the account stands at the eat line. Outside a fight step the host eats
at [`biteLine`](../../src/bot/api/ai/quests/blows.ts), one hardest hit of every npc on the account
up to three quarters of its bar.

A fight step eats anything edible in the pack. The host eats the food picked for the quest, cake and
what the module's `sustain` lists, so a module that packs by the fight lists `PACKED_FOODS`
([`food.ts`](../../src/bot/api/ai/quests/food.ts)), less any food the quest needs as an item.

The leave is judged before the bite. Eating clears the attack, so after a bite the next look
sends the attack again.

A target gone from the scene, or showing an empty bar, for three looks is won.

## Sending the attack again

| When | Action |
|---|---|
| a bite since the last click | attack again |
| a level-up box is open | attack again, which closes it |
| no hitmark on the target for 3 seconds | attack again |
| 8 seconds since the last click, or 2.1 with `strikes` | attack again |
| under 1.5 seconds since the last click | never |

The server holds an account's blows and spells back for as long as a chat box is open. A click
throws one Strike; the next waits its turn on the server when it is sent a tick early.

## Leaving a fight

A fight is left only when it is being lost, never on an early burst. The account then
turns auto-retaliate off and walks to `retreat` or the nearest bank, or teleports out when the
step declares an `escape`, and the step fails. A left fight is a near-death, which parks the
quest; see the [death guard](quest-death-guard.md).

| Rule | Leaves when |
|---|---|
| last food | hitpoints at the eat line with one bite or none left |
| stall | six bites with the target's bar never falling |
| the quest's own | `leave(reading)` names a reason |
| rate | the loss rate is over the price, and the account is threatened |
| race | `raceLost` calls the pace lost, and the account is threatened |

The eat line is twice the foe's hardest hit by `foeEatLine`, never under a quarter of max HP
and never over three quarters.

The loss rate is the hitpoints `FightRace` has seen lost, since the fight began, after its 20
second warm-up. It is over the price at twice the price or 15 a minute more, whichever is more,
and over 45 a minute for an unpriced fight. The account is threatened when:

- the rate passes 120 a minute, more than the bites can keep up with, unless the foe is in its last quarter and five food are left;
- its hitpoints are under half; or
- fewer than three bites are left.

So an opening burst, taken before the prayer is up, at near full health with food, fights on.

## Giving a target up

These end the step without walking, as a dropped target, not a lost fight:

| After | With |
|---|---|
| 6 seconds | no hit on the target and another npc on the account: turn to that npc, up to 3 times |
| 15 seconds | the target hit but unhurt and another npc on the account: turn to it |
| 6 seconds | no route to an unhit target |
| 90 seconds | no hitmark on the target: refused, or a weapon that never swung |
| 2 minutes | hitmarks with the bar never falling |

After a turn the loop resumes the first target once the one it turned to is gone.

## Scripted losses

`scriptedLoss(npcId)`, read at every look because a form changes under one npc index, turns off
every leave and drop rule. Only the attack is sent again. Koschei's fourth form is the one such
foe; Fremennik Trials still fights him with its own loop.

## The prayer hold

`pray` holds the protection until the step ends through `holdProtection`. The module-wide upkeep
drops a protection whenever combat pauses, which flickers it between swings. While held,
`prayerUpkeepAction` never drops it and drinks at the same floor in or out of combat. Protect
from Melee is [flicked](prayer-flicking.md) instead of held, or renewed between two casts with
`strikes`. The step releases the hold when it ends, and turns the prayer off unless the quest's own
`pray` declares the same one. Its button would close a dialogue that the beaten foe opened, so then
the prayer stays up until the box is gone.

Prayer is still gated on the base level, as the upkeep does.

## See also

- [Quest death guard](quest-death-guard.md)
- [Quest fight model](quest-fight-model.md)
- [Quest combat](quest-combat.md)
- [Module shape](quest-module-shape.md)

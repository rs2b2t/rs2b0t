<!-- Quest fight model: pricing a fight from content stats before it starts. -->

# Quest fight model

[`quests/fight/`](../../src/bot/api/ai/quests/fight/) prices a quest fight before the account
starts it: whether the pack and the account's levels win it with a margin, and how much food it
costs. Every function is pure. The [fight step](quest-fight-step.md) reads it to price a fight,
top up and leave.

| File | Holds |
|---|---|
| [`melee.ts`](../../src/bot/api/ai/quests/fight/melee.ts) | hit rolls, max hits, one exchange, foes by npc id, worn bonuses |
| [`model.ts`](../../src/bot/api/ai/quests/fight/model.ts) | the tick simulation, the judge, eat lines, cast plans, food bites |
| [`chain.ts`](../../src/bot/api/ai/quests/fight/chain.ts) | several foes fought one after the other with one pack |
| [`plan.ts`](../../src/bot/api/ai/quests/fight/plan.ts) | the least food that wins a fight at the account's levels, and the step that packs it |
| [`casts.ts`](../../src/bot/api/ai/quests/fight/casts.ts) | the casts that bring down foes shot from cover |
| [`style.ts`](../../src/bot/api/ai/quests/fight/style.ts) | whether an account takes a foe by hand or with Strikes, and the step that packs for it |
| [`race.ts`](../../src/bot/api/ai/quests/fight/race.ts) | the fight's own pace while it runs, and fights scripted to be lost |

## Content formulas

The numbers are the content's own, from `combat.rs2`, `npc_combat_melee.rs2` and
`player_combat.rs2`:

| Quantity | Formula |
|---|---|
| combat stat | effective level times (bonus + 64) |
| max hit | (stat + 320) / 640, rounded down |
| npc attack roll | (attack + 9) × (attackbonus + 64) |
| npc max hit | from (strength + 9) × (strengthbonus + 64) |
| npc defence roll | (defence + 9) × (the npc's defence bonus + 64) |
| player attack roll | (attack + 8) × (weapon bonus + 64) |
| player defence roll | (defence + 8) × (worn bonus against the npc's damage type + 64) |
| player magic defence | ((7 × magic + 3 × defence) / 10 + 8) × (magic defence + 64) |

A roll hits when `randominc(attack) > randominc(defence)`, and a hit deals `randominc(maxhit)`.
`rollHit` is the closed form of that chance. The combat style's 0 to 3 is left out, the
pessimistic end.

A foe may have a zap: an attack that is not its melee. It lands on a magic roll, a ranged roll
against the melee defence, every time (dragonfire), or at a fixed chance. The config cannot say
which, so the caller passes it to `foeByNpc(id, zap)`.

## The simulation

`simulateFight` plays one fight tick by tick on expected values:

- the foe lands its expected damage every `attackrate` ticks, scaled by
  `FIGHT_INCOMING_SCALE` (1.25) for the rolls and for bonuses a caller leaves out;
- the account eats by the host's sustain rule (`pickBite`): the first bite that heals without overheal,
  else any bite at `MIN_EAT_HP`, or at the caller's `eatLine` when one is given;
- a bite adds `BITE_TICKS` (3) to the action delay (`consume.rs2`), and bites are 2 ticks apart;
- with a `prayer` supply at Prayer 43 or over (`PROTECT_LEVEL.melee`), Protect from Melee holds
  while points last, drains a point every 5 ticks, and a dose is drunk at `PRAYER_FLOOR` in combat,
  as `prayerUpkeepAction` does; under that level the supply is left untouched;
- a `flicked` supply drains a point every 20 ticks instead and drinks at `FLICK_FLOOR`;
- otherwise the account performs the next action of its phases when its delay is up.

A fight ends won, dead, out of offence, or out of time at `FIGHT_MAX_TICKS` (ten minutes).

## The judge

`judgeFight` accepts a simulated fight only when:

1. it is won;
2. the lowest hitpoints never fall under the foe's hardest hit, melee or zap;
3. a tenth of the bites, at least one, is left for the walk out.

A pack with no food fails the third rule, and the reason says that the food is missing rather
than calling the fight lost.

## Planning the food

A level floor turns away an account that food would carry through, and lets through one that
packed none. `rationStep` asks the simulation instead. It takes a `PlannedFight` (the foe, how
long it stays and how fast it heals, what the quest adds to the account's hits, whether it is
flicked or cast at) and returns the step that packs the fewest bites `judgeFight` accepts:

1. null when the pack already wins, or while a level is unread;
2. a prayer at an altar, for a flicked fight with the level and under ten points;
3. a bank draw, the food that heals most without overheal first;
4. a `wait` with `prepareFood`, for the configured food or a stronger one;
5. a `wait` that names why no pack of food wins.

An account that wins without a bite and keeps half its hitpoints is asked for no food. A list of
fights is planned as one row on one pack, each starting on the hitpoints and food the last one left.
Where the bank lies between them, `rowRations` packs for as many from the front as one pack wins.

`fightStyle` picks between blows and Strikes. A foe with a cover is fought by hand when the eight food
every quest carries win it, which is sooner, else shot; one without on up to 14 bites, else
[within its reach](quest-combat.md#within-the-foes-reach). `fightSupplies` packs for its pick.

## Chains and casts

`fightChain` prices foes in order with one pack. Between foes the account tops up by the same
rule the host uses, and the bites, runes and prayer the earlier foes spent are gone for the
later ones. A reason for a later foe names how many bites the earlier ones left.

With a `casts` supply, `castPlan` asks a `SpellChooser` before each cast, so passing
`strikeSpell` prices the quest casting rule, which never melees once the runes run out.
`meleeAfterCasts` adds the swing after the last cast. A cast is worth its max hit over 2.6.

`fightChain` judges nothing when max HP, or the levels the offence needs, are unread; it
reports `judged: false`.

`castsToKill` prices a chain shot from [cover](quest-covers.md), where no blow lands back and only
the runes can run out. It walks the foes' hitpoints down cast by cast on the content's rolls, counts
what they heal between casts and the Magic levels gained on the way, and adds two standard deviations
and ten casts. Played out on random rolls, that covers over 95 fights in 100 for every foe tried. A
foe that heals faster than the spell hurts it returns null, and `strikesFor` turns that into a wait.

## Helpers for a fight step

| Function | Gives |
|---|---|
| `foeEatLine(base, peak, maxHp)` | twice the peak hit, never under `base`, never over three quarters of max HP |
| `fightStartHp(maxHp, peak)` | four peak hits or four fifths of max HP, whichever is more |
| `meleeOdds(...)` | whether the swing alone finishes a foe from where the fight stands |
| `fighterVs(levels, wornBonuses(ids), foe)` | the account against this foe's damage type, its weapon in the best style |

## The race

`FightRace` sums the hitpoints lost poll by poll; `raceLost` reads the fight's pace with no
model. After a 20 second warm-up it calls a fight lost when:

- the foe's bar has not moved for a minute and a third of the hitpoints and food is gone; or
- the pace so far says finishing costs more than the hitpoints and food can pay, with 15%
  spare, once the sample has run 45 seconds or taken 15% of the bar.

`scriptedLoss(npcId)` names fights the content scripts the account to lose, where leaving gives
up the pass: Koschei's fourth form, whose trial ends on a hit that lands at 0 hitpoints.

## Data

Two generated tables feed the model, drift-gated like `itemdb.ts`:

| Table | Regenerate | Holds |
|---|---|---|
| [`npccombatdb.ts`](../../src/bot/data/npccombatdb.ts) | `bun run gen:npccombatdb` | stats, attack rate, bonuses and damage type of every npc with hitpoints or an Attack op |
| [`itembonusdb.ts`](../../src/bot/data/itembonusdb.ts) | `bun run gen:itembonusdb` | attack, defence, strength and prayer bonuses and weapon speed of every wearable item that has any |

Both read `CONTENT_DIR`. A value the config leaves out takes the content default: stat level 1,
`attackrate` 4, `damagetype` crush.

## See also

- [Quest fight step](quest-fight-step.md)
- [Quest combat](quest-combat.md)
- [Quest provisioning](quest-provisioning.md)

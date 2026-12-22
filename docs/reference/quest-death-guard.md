<!-- Quest death guard: the escape teleport a fight step carries, the near-death caps that park a quest, and what follows a death. -->

# Quest death guard

A [`fight` step](quest-fight-step.md) leaves a fight it is losing. The death guard is what
happens next: how the account gets out, and how often a quest may lose the same fight before
the engine stops sending the account back. Both are opt-in. They act only on `fight` steps, and no quest
returns one yet. What [follows a death](#after-a-death) holds for every quest.

```ts
return { kind: 'fight', npc: 'Brute', anchor: CAMP, escape: 'unsafe' };
```

| Field | Default | Meaning |
|---|---|---|
| `FightStep.escape` | none | `unsafe` teleports out when the walk could kill; `always` never walks out |
| `QuestModule.maxNearDeaths` | 2 | near-deaths in one fight step inside a day before the quest is held out |

## Files

| File | Holds |
|---|---|
| [`fight/escape.ts`](../../src/bot/api/ai/quests/fight/escape.ts) | the escape jewellery, `walkOutRisk`, `escapeTeleports` |
| [`engine/escapeKit.ts`](../../src/bot/api/ai/quests/engine/escapeKit.ts) | `escapeDraw`, the withdraw before a fight with no way out in the pack |
| [`engine/nearDeaths.ts`](../../src/bot/api/ai/quests/engine/nearDeaths.ts) | `NearDeathLedger` and `nearDeathHoldUntil` |
| [`exec/fight.ts`](../../src/bot/api/ai/quests/exec/fight.ts) | the live teleport out, and `takeLostFight` for the engine |

All but the last are pure. `decideFight` is unchanged: when to leave is still the fight step's
leave rule. The guard only decides how.

## The escape kit

Before a fight step that declares `escape`, the engine looks at the pack. When it holds no
charged teleport jewellery and the last bank view does, the engine runs one withdraw of the best
piece first. The order is:

1. Ring of dueling, landing in the open at the Duel Arena.
2. Amulet of glory, landing in Edgeville.
3. Games necklace, landing in the Burthorpe Games Room.

Within a kind, the piece with the most charges comes first. An uncharged glory is no way out.

A quest run draws at most twice, so a deposit step that banks the kit gets one more draw, and a
withdraw that keeps failing does not loop. A death or a near-death resets the count.

## Leaving by teleport

When a fight with `escape` is left, `walkOutRisk` reads the account as it stands:

| Rule | Teleports when |
|---|---|
| `always` | the step says the walk out is the danger, poison on the way for one |
| next hit | the hitpoints are at or under the foe's hardest hit |
| no food | no bites left and the hitpoints at or under two of its hardest hits |
| danger line | under 30% of max hitpoints with two bites or fewer |

Otherwise the account walks out, as a fight step without `escape` does. A walk out that does
not land tries the teleport too.

`escapeTeleports` lists the ways out the pack pays for from where the account stands: the
teleport spells its runes, Magic level and finished quests pay for, then one destination for
each piece of jewellery it holds. A worn elemental staff pays its runes, so a staff of air, a law
rune and a fire rune pay for Varrock Teleport. The Wilderness rules of the teleport catalog apply, so at
level 25 only a glory leaves. Each send goes through `executeTeleportHop`, which waits for the
landing. A send that does not land is followed by the next way out in the list, up to 4 sends.
If none lands the account walks out.

The fight step runs inside one engine pass, so the random-event handler does not run between
the send and the landing.

## Near-death caps

A near-death is a fight step that ended badly:

- the step left the fight, by teleport or on foot;
- the account died while that fight step was the last step run.

A fight given up for other reasons is not one: a dropped target, a refused start, or a budget
that ran out. A fight step that fails for those reasons stays with the failure watchdog as
before.

The engine counts near-deaths per quest and step in a `NearDeathLedger`. On each one it:

1. clears the quest's provisioning, so the next run draws its food again, as after a death;
2. parks the quest with the reason, and the queue moves on.

When one step reaches its cap inside 24 hours, the quest is also held out of the queue. A held
quest is not picked, not even as the fallback when every other quest is parked. The hold runs
two hours from the last near-death, doubled for each near-death past the cap, up to a day.
When the hold ends the quest is an ordinary parked quest again.

## After a death

`DeathWitness` notes where the account lies and what it has on it in the four ticks it spends at 0
hitpoints. The pack and the floats are drawn anew after each death. The rest depends on how many
there were at this stage:

| Death | What follows |
|---|---|
| first | it goes back for the pile when that is safe, and puts its gear on again |
| second | it draws more food, half the quest's count and six at most, and fills every armour slot |
| third | the quest is [set aside](quest-stuck.md#set-aside) for 45 minutes and then tried once more |

A stage or flag seen for the first time starts the count again.

### The dropped pile

The server (`death.rs2`) keeps the three items with the highest price, one of each. The rest lies where the
account died for 200 ticks, and what can be traded is open to everybody from the first. A stack of
coins is never kept. [`engine/deathPile.ts`](../../src/bot/api/ai/quests/engine/deathPile.ts)
goes back only when all of these hold:

- it is the first death at this stage, outside the Wilderness, on a tile a walk leaves;
- the path from the respawn is 160 tiles or less, about 80 ticks at a run;
- the pile holds a quest item or another untradeable one, or is worth 500 coins.

It takes quest items first and the rest by value, and leaves when half its hitpoints are gone.

### Before a fight

A `fight` step, or a custom one built with `fightStep`, is where a pack is lost. With a bank within
64 tiles, [`engine/fightStash.ts`](../../src/bot/api/ai/quests/engine/fightStash.ts) first banks:

- the coins, down to a purse of 200, when there are more than the float;
- each untradeable item whose absence leaves `decide()` as it is and that `needIds` does not name.

They are drawn again once no fight is ahead.

## See also

- [Quest fight step](quest-fight-step.md)
- [Quest fight model](quest-fight-model.md)
- [Stuck quests](quest-stuck.md)
- [Quest engine](quest-engine.md)

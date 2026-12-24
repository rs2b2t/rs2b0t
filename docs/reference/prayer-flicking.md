<!-- Prayer flicking: how a protection prayer stops every blow of a quest fight without draining. -->

# Prayer flicking

A protection prayer matters only in the tick a foe swings. [`PrayerFlick`](../../src/bot/api/prayer/PrayerFlick.ts)
raises Protect from Melee for that tick and drops it before it costs a point, and keeps up the
other two without paying for them, so a fight needs the level and one point instead of potions.

## What the server does

| Fact | Where |
|---|---|
| A tick reads every player's packets, then runs the npcs, then the players' timers | `World.cycle` |
| A melee swing reads the protection as it is rolled, and its hitmark shows the same tick | `playerhit_n_melee` |
| An npc waits out its `attackrate` after a swing | `%npc_action_delay` |
| Raising a prayer starts a five-tick timer if none runs, and points go only when it fires | `prayer_activate`, `[timer,prayer_drain]` |
| Dropping the last prayer clears that timer | `prayer_deactivate` |
| The prayer's button drops the player's target | `p_clearpendingaction` |

A press sent on seeing tick T is up for the swings of T+1. With a blow at tick A and an attack
rate of 4:

| Seen | Press | Prayer during the next tick |
|---|---|---|
| A, the blow | off | down |
| A+1 | | down |
| A+2 | on | up, one tick to spare |
| A+3 | | up, the foe swings |

It is up two ticks in four, so the five-tick timer never fires. The next blow is never sooner than
the rate after the last, so a foe that pauses is waited for with the prayer up.

## When it holds instead

[`FlickTimer`](../../src/bot/api/prayer/flickTimer.ts) decides what to press from what the tick
showed. It keeps the prayer up while:

- fewer than two blows of this foe have been seen in step;
- a second npc is on the account;
- the foe's rate is under 3 ticks or unknown;
- a blow hurt through the timing, for the rest of that foe;
- the prayer is one against arrows or spells, which land ticks after they were decided.

A prayer that has to stay up is pressed down and up again in one tick, every third tick. The
server reads both presses before a single npc moves, so nothing gets through, and the timer starts
anew. Only an account that is not attacking pays, a point every five ticks: a press would drop its
walk to a door.

Another client's port of this, on the live server over a link of 270 ms, had both presses and the
attack read in one tick: the Jungle Demon took 174 blows in 932 ticks with no hitpoint and no point
lost, and Nezikchened 59 blows the same way.

## When the account casts

A spell waits for the account's delay, and any press drops it, so a fight that casts presses its
prayer afresh itself, where no spell is waiting: once the rune of the last one is gone, or while
the caster stands idle. [`renewProtection()`](../../src/bot/api/ai/quests/prayer.ts) is that press.
One that comes later than five ticks after the last costs a point.

Horror from the Deep fights the Dagannoth mother that way, with 26 points for the longest fight.

## The live side

`PrayerFlick.start(prayer)` presses from the server's tick, so a loop that waits on a bite or a
walk does not miss one. After each press it sends the attack again in the same tick, which costs
no swing because a swing waits on the weapon's delay. `stop()` puts the prayer down. A script that
ends stops it too. It reads the account's own hitmarks, blocked blows included, and the npcs that
face it, ten tiles off for arrows and spells. Any press closes an open box, so with nothing on the
account it leaves a dialogue alone and puts the prayer down once that is over.

## In quests

[`prayerUpkeep()`](../../src/bot/api/ai/quests/prayer.ts) flicks the protection a quest declares
or a fight step holds, and drinks a dose at `FLICK_FLOOR` (8 points) instead of `PRAYER_FLOOR` (25).
A quest that declares none has `WALK_PRAYER`: Protect from Melee against the npcs that turn on it on
the way, up once five of their hardest blows could kill the account and down with the end of the
fight. `protectedWalk(kind, threat, walk)` holds another one while `threat()` stands near.

A fight that casts its own spells calls `raiseProtection(kind)`, which holds it steadily, as each
press would drop the spell that is waiting. One fought [from cover](quest-covers.md) against a foe
that only swings runs in `unprayed(leg)`, which keeps all of them down.

## See also

- [Quest combat](quest-combat.md)
- [Quest fight step](quest-fight-step.md)
- [Skills and prayer API](api-skills.md#prayer)

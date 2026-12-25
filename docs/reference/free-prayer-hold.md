<!-- Free prayer hold: how a prayer that has to stay up is kept up without draining. -->

# Free prayer hold

A protection prayer held through a long walk or a fight costs a point every five ticks.
[`FreeHold`](../../src/bot/api/prayer/freeHold.ts) keeps one up without paying for it, by pressing
it down and up again in the same tick, every third tick.

## What the server does

| Fact | Where |
|---|---|
| Raising a prayer starts a five-tick timer if none runs, and points go only when it fires | `prayer_activate`, `[timer,prayer_drain]` |
| Dropping the last prayer clears that timer | `prayer_deactivate` |
| A tick reads every player's packets, then runs the npcs, then the players' timers | `World.cycle` |
| It reads five user events a tick from one player; the rest wait for the next | `ClientGameProtCategory` |
| The button drops the player's target and closes an open box, and leaves a walk alone | `p_clearpendingaction`, `if_close` |

Both presses are read before a single npc moves, so nothing gets through, and the timer starts
anew. In a delay the server drops both, and the prayer stays up.

## The live side

`FreeHold.start(prayer, { quiet, after })` renews on the server's tick from there until `end()`. It
does not raise the prayer: the leg does that, and drinks for it, as for a plain hold.

- `quiet()` is true while a press would drop something: a click that still walks to a ladder, a
  spell that waits for its turn.
- `after()` sends what the press drops, behind it in the same tick: a bow's next attack.
- `renew()` is a renewal in front of a cast, for a loop that sends its own spells.
- `up(prayer)` answers whether the prayer is up. The server answers down and then up, so a look at
  the varp between the two reads down, and a press then would put the prayer down for good.

With no tick there is no press, so a tab that sleeps pays what a plain hold pays. The missed ticks
arrive at once when it wakes, and the renewals are also kept 900 ms apart, or their presses would
be read over several ticks with the prayer down between two of them.

## Measured

With the same presses from another client on the live server, on a link of 270 ms: Monkey Madness'
trap dungeon to Zooknock cost 7 points instead of 96, and the Jungle Demon took 174 blows in 932
ticks with no hitpoint and no point lost. The browser client's own numbers are not measured, so a
kit still counts a point for every 20 ticks and a spare potion.

## See also

- [Skills and prayer API](api-skills.md#prayer)
- [Quest provisioning](quest-provisioning.md)

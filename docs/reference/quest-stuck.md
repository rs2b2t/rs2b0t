[Manual](../README.md) › [Quests](../QUESTS.md) › Stuck quests

# When a quest gets stuck

A quest that stops moving must not hold up the others, and one failure should not cost it the
session. The engine notices that it is stuck, tries to free it, and then sets it aside with a time
for the next try.

## The signs

| Sign | Seen by |
|---|---|
| steps that fail or change nothing | `ProgressWatchdog` in [`engine/watchdog.ts`](../../src/bot/api/ai/quests/engine/watchdog.ts) |
| steps that work and come round again | `LoopWatch` in [`engine/loopWatch.ts`](../../src/bot/api/ai/quests/engine/loopWatch.ts) |
| five minutes without journal, pack, gear or combat progress | the progress clock in `QuestEngine` |
| a `wait` marked `blocked` | the step itself |
| three errors in a row out of the module or a step | `questThrew` |
| two minutes in which the quest list does not show the quest | `journalLoading` |

## Loops

Every step of a circle works and changes something, for example a key that is taken from the bank
and banked again. `LoopWatch` remembers each step together with the pack, the worn gear, the bank and
the experience in all skills at one journal stage. A state that comes round 20 times over 10 minutes
or more is a loop.

A fight adds experience in each round, and so does a skill the quest trains, such as the Mining for
Doric's iron ore. Their states never repeat. The same check without the experience has a limit of 90
minutes. The tile is left out, as it differs from round to round. A new stage or flag starts the
count again.

## The way back

1. **Refresh.** The engine closes what is open, reads the journal again, steps to an open tile
   beside the account and calls the module's `onStart`.
2. **Bank restart.** It banks the pack and the gear, and the quest packs again.
3. **Set aside.** The queue moves on.

A lost fight, a partner who does not come and a tile [no walk leaves](quest-stranded.md) park the
quest without a recovery: the other quests go first, and its third park sets it aside.

## Set aside

[`engine/setAside.ts`](../../src/bot/api/ai/quests/engine/setAside.ts) holds the quest for 5 minutes,
then 15, then 45. After those three tries it stays out for the session. A quest that killed the
account three times at one stage waits the 45 minutes at once and has one try, as each death costs
the pack.

- The queue shows the reason and the time of the next try.
- Each try starts with new counts, a new pack and a cleared module memory.
- A stage or flag seen for the first time clears the tries, the recoveries, the parks and the
  deaths, as they say nothing about the new stage.
- While no other quest can run, the account waits at a bank for the next try. The script ends once
  no selected quest has one left, or at once when another script, such as AccountLeveler, runs it.
- During that wait "Restart quest" tries every quest set aside at once, and "Skip quest" drops the one
  that is next. A skip is final for the session.

## What a module remembers

A module may keep something the client cannot see, such as a chest that turned out empty. It
clears that in `onStart`, which the engine calls when it picks the quest up, after a recovery, after
a death and before another try. A memory nothing clears ends in a step the quest cannot leave.

## What still stops the script

- a finished quest, or a quest area, the account cannot leave by any walk, way out or teleport;
- a skip whose pack cannot be given back;
- a preparation that threw three times.

## See also

- [Quest engine](quest-engine.md)
- [Sourcing](quest-sourcing.md)
- [Death guard](quest-death-guard.md)
- [Stranded walk-out](quest-stranded.md)

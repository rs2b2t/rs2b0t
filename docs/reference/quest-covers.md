<!-- Quest covers: tiles a quest foe cannot get beside, how they are checked and how a fight is cast from them. -->

# Quest covers

A cover is a tile from which the account can shoot a foe that has no way to get beside it. Strikes
from cover need Magic 1 and runes, no armour, food or prayer, so they open a fight to an account
far below the melee levels for it. [`covers.ts`](../../src/bot/api/ai/quests/fight/covers.ts)
holds the tiles and [`coverFight.ts`](../../src/bot/api/ai/quests/coverFight.ts) fights from them.

## What the server does

| Fact | Where |
|---|---|
| A foe aims at one waypoint beside the player, picked from the two positions alone | `findNaivePath` |
| It takes one step a tick toward it, and goes along one axis where the other is blocked | `Npc.pathToTarget`, `takeStep` |
| Only a one-tile foe steps diagonally | `takeStep` |
| It never walks around an obstacle | no path search for npcs |
| Melee lands side by side with no wall between, never corner to corner | `reachedEntity` |
| A spell needs the target within 10 tiles and in the server's sight ray | `isApproached` |
| A foe drops a player more than `maxrange + 1` tiles from its spawn | `targetWithinMaxRange` |
| A splash turns a foe on the player as a hit does | `npc_retaliate` |
| A spell clicked early waits for the delay and still goes off, on the fifth tick | `pvm_combat_spell_checks` |

So a foe behind one blocked tile stands still for as long as the account does.

## How a tile is checked

[`npcChase.ts`](../../tools/nav/npcChase.ts) walks a foe by those rules over the packed collision.
[`covers.test.ts`](../../test/api/ai/quests/fight/covers.test.ts) starts it from every tile it can
stand on inside its leash and counts the chases that end short of the account, within 10 tiles and
in sight. The ground comes from `test/fixtures/quest-arenas.json`, which
[`quest-arenas.ts`](../../tools/nav/quest-arenas.ts) cuts from the packed maps.

| Foe | Size | Stand | Held and in sight |
|---|---|---|---|
| Dagannoth junior and mother | 2, 3 | (2523, 4634) | 95% and up, all of the tiles they are set down on |
| Dad | 3 | (2897, 3618) | all |
| Troll General, south room | 2 | (2826, 10078) level 2 | all |
| Black demon, Grand Tree | 3 | (2472, 9865) | all |
| Chronozon | 3 | (3089, 9932) | all |
| Othainian | 3 | (2122, 4569) level 1 | all |
| Doomion, Holthion | 3 | (2135, 4560) level 1 | all |
| Gorad | 2 | (2573, 3024) | all |
| Blue dragon, Taverley | 4 | (2900, 9809) | all |
| Tree spirit | 1 | (2859, 9731) | 77%, with its own lure |
| Jailer | 1 | (2934, 9691) | 94% |
| Ice Queen | 1 | (2866, 9960) | 64% |
| Sick mourners, West Ardougne | 1 | (2549, 3321) level 1 | 94%, and all past the northern one's leash |
| Entrana zombie | 1 | (2841, 9767) | 39% to 68%, by its spawn |

The rest are starts from which the foe stops out of sight or gets beside the account. Troll Stronghold,
Watchtower, Regicide and the Underground Pass do not use their stands yet; they fight by hand.

## The fight

`CoverCaster.act(foe)` makes one move a call, so a quest's own loop can use it where it would
click Attack:

1. **Place.** Walk to the stand.
2. **Cast.** The strongest Strike the pack pays for, one every five ticks.
3. **Wait** six ticks for a foe out of sight to come.
4. **Draw.** Step to the nearest tile that sees the foe, four tiles or more from it where there is
   one, cast once and walk back.
5. **Change stand** when the foe is beside the account and its blow shows. With one stand it is
   drawn again.

`fightFromCover` runs that to the foe's death for a quest with no loop of its own. Both take off
what lowers magic attack and turn auto-retaliate and autocast off, since either would walk the
account out of cover. No prayer is raised: nothing lands there, and a press drops a waiting spell.

## A room with more of them

Both tiles for the Watchtower quest lie among other foes, so the test walks those too. None
of the four ogres of Toban's camp gets beside the ledge over Gorad. Two more grown dragons share the
cave behind Taverley's dusty-key gate, and `waits: true` on `COVERS.blueDragon` keeps the account in
its pocket until one comes into sight. They hunt from four tiles: the way in and out by (2911, 9811)
gives them no blow, and the bones are fetched when the others stand five tiles off.

## A foe that shoots as well

The Dagannoth mother picks melee or a ranged volley of up to 24 at each change of colour, and
turns to melee for good when she finds Protect from Missiles up. Behind the rock at (2523, 4634)
melee gets her nowhere, so under that one prayer she lands nothing.
[The caster keeps it from draining](prayer-flicking.md#when-the-account-casts). Her junior only
swings and needs no prayer.

Jossik calls them, and his scene holds the account still while the junior is set down two to five
tiles from it. A walk clicked on his last page closes that page and goes on under the hold, so
the account talks from (2519, 4635) and is on the stand when the scene ends. From there none of
the tiles the junior can land on leads to the account.

Each colour takes its own element, or a weapon the account does not carry, and those two windows
are waited out in cover. The junior takes any spell, so he gets the strongest that leaves the
mother her share of the runes.

## Past the leash

The Khazard Warlord can walk to every tile that sees him inside his yard, but he gives up on a
player more than 11 tiles from his spawn. Hit from out there he never swings: the content sends him
running to the far wall, where he sticks, forgets the account and wanders again. `COVERS.khazardWarlord`
holds tiles south and west of the yard, `beyond: true`, that together see 72% of the ground he
wanders. A caster on such stands never steps in to draw him. It goes to the nearest stand that sees
him, casts, and waits out what he spends out of sight: a cast every 10 ticks, with runes for 20.

Delrith keeps within five tiles, so (3234, 3375) shoots him every 6 ticks and sees all he wanders.
The tile is for the two dark wizards who hunt combat 40 and under beside him, as in single-way combat
a cast of theirs refuses the attack. It is one past the eight tiles they see, the walk there avoids
`WIZARD_SIGHT`, and the quest waits for combat 16: up to 14 the young dark wizards hunt there too.

The guard of the crossing into King Tyras's camp never wanders, so with `stays: true` he is shot from
the full ten tiles, at (2188, 3181), every 6 ticks: a hit has nowhere to send him but out of reach.
The brown bear west of Lumbridge is hit as often from (3161, 3241), and Alomone from (2605, 9669).

The three paladins of the Underground Pass share a shelf with two passages off it, and each of them
drops an account nine tiles from his own spawn. From two stands each, out along those passages, a
cast lands on them every 6, 9 and 14 ticks.

Packs are shot the same way. The ledge at (2612, 2948) is ten tiles from the spawn of every Feldip
wolf and sees one of the six 74% of the time; the river bank at (2909, 3059) is past the leash of all
eight Jogres of Karamja's jungle edge and sees three. `pickFromHerd` shoots the most hurt in sight, a
cast every six to nine ticks, and the drop is fetched from among the rest. The Elemental Workshop's
Earth elemental appears where the account mines, so it mines from (2707, 9905), in its stand's sight.

## A leash of one tile

The Black Knight Titan never moves and drops a player two tiles away. A hit turns him on the
account, and his answer comes three ticks later, half his attack rate. `TitanDance` steps back as
soon as he turns, waits the tick in which he lets go and clicks Attack again, so the account is
beside him when its weapon is ready and gone when his is. Played by the server's tick order that is
a swing every five ticks and no blow taken, also when every click arrives a tick late. Excalibur
wants Attack 20; at 20 in Attack and Strength he falls in half an hour, at 40 in nine minutes.

## Foes without a cover

Count Draynor, Melzar, Sir Mordred and the Weaponsmaster reach every tile that sees them, so the last
two get their Strikes [within their reach](quest-combat.md#within-the-foes-reach).
Kalrag cannot get at (2355, 9900), but thirty blessed spiders roam her cave and hunt an account that
she is not hitting, and one of them on it refuses every cast at her. Those are fought in melee with
the food the [fight model](quest-fight-model.md) asks for and a [flicked prayer](prayer-flicking.md)
where the account has the level.

## Adding one

1. Take the size, wander range and `maxrange` from the npc's content file and its map spawn.
2. Add the area to `CUTS` in `quest-arenas.ts` with room around it and run it against the engine.
3. Add the stands to `COVERS`, best first, and a row to `FOES` in the test.

## See also

- [Quest combat](quest-combat.md) and the [quest fight model](quest-fight-model.md)

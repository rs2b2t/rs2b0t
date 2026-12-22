[Manual](../README.md) › [Quests](../QUESTS.md) › Quest pitfalls

# Quest pitfalls: Nature Spirit

Eleven, and the first three are dialogue and NPC-lifetime facts rather than quest ones.

- **A topic that re-offers its own list loops until the driver gives up.** Every branch
  of Filliman's tree ends by re-printing the same four or five options, so a prefer list
  naming one picks it again on every pass and the conversation only ends when
  `driveDialog` hits its iteration cap, 54 seconds a talk, five talks a quest. The fix
  is a driver that takes the topic **once** and the goodbye from then on.
- **An NPC that exists because you summoned it is gone a minute later.** Filliman is
  `npc_add`ed with a 100-tick life by `Enter` on the grotto door, so a step that merely
  reads the scene fails on every pass once he despawns, and a failing step feeds no
  watchdog, so the quest never parks. The summon also stands two tiles off the faith
  stone the ritual is judged on, so the order is summon, stand, then talk. Anything
  conjured by an op is re-conjured by that op, never waited for.
- **A grown loc reverts on a timer, so growing it and taking it cannot be two steps.**
  `loc_change(…, 25)` puts the bloomed log back twenty-five ticks after the bloom, and a
  resume holding no fungus goes looking for a log that has already gone. Cast and pick
  belong in one step whose oracle is the item in the pack.
- **Filliman's camp is a sealed pocket whose only exit is an agility jump.** A flood from
  the camp reaches nothing without the stepping-stone `Bridge`, and no bloomable stands
  inside it, so every harvest crosses the water. `stat_random(agility, 60, 252)` is not a
  certainty even at 99: a failed jump drops the character in the swamp and leaves the
  walker repathing, which the leg has to tolerate rather than read as unreachable. It also
  takes two to seven hitpoints, and three jumps in four fail at Agility 1, so an account
  under 35 hitpoints takes eight rations in, and the scroll is cast on the log inside the
  gate, which spares a jump in and one out.
- **What fills the pouch sets how many ghasts it shows.** Three pears are nine charges, three
  stems six and three fungi three, and any ghast's attack on an account with a charged pouch
  spends one. The harvest is taken from a pear tree for that: one stands by the stones to
  the camp and two share a tile inside the gate, where no ghast reaches.
- **A hidden ghast eats the food packed for the fight.** Three in ten of its attacks rot a
  bite, or take one to three hitpoints from an account that carries none; a charged pouch
  shows the ghast before that is rolled. The food for the ghasts is therefore packed on the
  way back with the sickle, for one ghast more than the quest wants.
- **The three ghasts are one planned fight each.** They are level 30 with 45 hitpoints, hit 3
  and are stopped by Protect from Melee. An account with it takes no food from about level
  5; one without takes ten lobsters for three of them at level 20 with a sword, two at 40
  and none from 50, or casts Strikes from beside them on ten at level 10 and Magic 13.
- **The furnace's `Smelt` op is the ore-to-bar menu and nothing else.** Silver craft is
  `[oplocu]` on the furnace, so the bar is *used on* it. An op-based step lists eight
  bars and no sickle, which reads as a missing mould and is not one.
- **A shared sourcing helper carries its own map.** `pickaxeAt`'s last resort is the
  bronze pickaxe ground spawn at Rimmington, 360 tiles the wrong side of Al Kharid for a
  quest that mines there; Bob's counter in Lumbridge stocks five, seventy tiles from the
  rocks. Re-use the bank-first half and replace the fallback.
- **Fetch what is not quest-gated before starting the quest.** The ghostspeak amulet is
  wanted from the first word with the spirit and nothing about it is gated, yet starting
  first sends the bot east to the mausoleum, west to Lumbridge, and east again.

- **The grotto's Altar of nature is one level above the grotto the quest teleports you
  into.** Both sit on (3441,9740): `druidic_spirit_grotto` (Search) on level 0 and
  `druidic_spirit_grotto_naturealtar` (Pray-at) on level 1, and `oploc1,grotto_door` picks
  between them by stage, `p_teleport(1_53_152_50_6)` only at `^druidspirit_complete` and
  `0_53_152_50_6` for everything before it. A mid-quest recharge therefore stands one
  floor under the altar it is querying for, and the bloom leg is the only thing that
  spends prayer, so the bar empties and the step fails on every pass. The recharge is
  Paterdomus instead: one `altar` (loc 409) at (3416,3488,0), the temple the swamp route
  already passes through.

## See also

- [Quest pitfalls](quest-pitfalls.md)
- [More pitfalls](quest-pitfalls-2.md)
- [Nature Spirit's harness recipe](../reference/quest-harness-recipes-14.md)
- [Add a quest](../how-to/add-a-quest.md)

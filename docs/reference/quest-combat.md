<!-- Quest combat: spell supplies, prayer upkeep and weapon selection. -->

# Quest combat

## Strike spells

Fight Arena, Witch's House, The Grand Tree and Lost City cast their boss fights from cover. Tree
Gnome Village, Troll Stronghold, Hero's Quest and Scorpion Catcher do for an account that would lose
by hand to the warlord, Dad, a Troll General, the Ice Queen or the Jailer, Big Chompy for one that
would to a wolf, Watchtower to Gorad or for want of a shield, and Demon Slayer where the dark wizards hunt. The
Underground Pass does for the paladins and demons when its seven fights would take more food than the
pack holds. Horror from the Deep does at any level, with the best tier the account casts.
[`casts.ts`](../../src/bot/api/ai/quests/fight/casts.ts) prices the casts from the Magic level and
the foes still to come, so an account at Magic 1 packs what it needs and one at 60 no more:

| Foes | Magic 1 | 5 | 9 | 13 | 30 | 60 |
|---|---|---|---|---|---|---|
| Khazard Ogre, Scorpion and Bouncer | 389 | 195 | 129 | 96 | 86 | 81 |
| the four witch's experiments | 283 | 141 | 93 | 70 | 63 | 59 |
| the Black demon under the Grand Tree | 281 | 142 | 95 | 72 | 66 | 62 |
| the Tree spirit | 190 | 95 | 63 | 48 | 43 | 41 |
| the Tree spirit and five Entrana zombies | 438 | 219 | 143 | 106 | 94 | 87 |
| the Khazard Warlord, healing between casts | 411 | 180 | 114 | 84 | 74 | 70 |
| a Troll General | 777 | 398 | 250 | 170 | 101 | 73 |
| the Ice Queen | 241 | 118 | 77 | 58 | 51 | 47 |
| the Jailer | 125 | 62 | 42 | 33 | 30 | 29 |
| four Feldip wolves | 509 | 247 | 161 | 119 | 107 | 100 |
| the Jailer, a blue dragon and Gorad | 507 | 259 | 166 | 119 | 98 | 89 |
| three paladins and three demons of the Underground Pass | 673 | 333 | 221 | 165 | 152 | 144 |

Dad heals ten times as fast as the rest and leaves after 1000 ticks, so he takes Magic 15: 193 casts
there, 101 at 30. By hand he takes about level 31 under a flicked prayer, as a weaker sword hurts him
slower than he heals, and level 40 on 15 lobsters without one. An account that beats him by hand and
would lose to the general takes its armour off for the second. He gives up under 20 hitpoints.

[`strike.ts`](../../src/bot/api/ai/quests/strike.ts) chooses the strongest Strike the Magic level
permits, withdraws available bank stacks, and buys the missing runes from Betty or Aubury, whoever
is nearer. Rune stacks survive quest inventory clearing. Combat can use a weaker Strike if its runes
are all that remain, and a fight broken off beside its cover goes on with them. A pack that casts
nothing more leaves for runes, except in the arena: no door lets the account out between the ogre
and Bouncer, so there it finishes by hand.

Witch's House equips a held or banked usable fire staff before provisioning Fire Strike. If fire
runes are short, it can buy a Staff of fire from Zaff. A complete rune supply or insufficient
staff funds keeps the rune path available. Casting and provisioning both account for the
equipped staff's elemental runes.

Fight Arena lures around the northern rock, Grand Tree uses the root passage, and Witch's
House uses the southern gap for the bear and a northeast corner lure for the wolf. Its first
two forms use ordinary Strike casts. Casting disables retaliation and staff autocast, removes
equipment that lowers magic attack, and checks position, range and line of sight before each cast.
Lost City keeps its existing Tree Spirit lure. Its axe comes from the Entrana zombies: by bare hands
where the [fight model](quest-fight-model.md) says they win on the food carried, else shot from
behind a rock. The tiles other fights cast from, and how they are checked, are in
[Quest covers](quest-covers.md).

### Within the foe's reach

Where every tile that sees a foe is in its reach, Strikes are thrown at it from there, on the food
its blows cost. The account goes by hand on up to 14 bites, which saves the trip for runes, and casts
where that takes fewer. No metal is worn, as it spoils the spells. In lobsters, without a prayer:

| Foe | Defence and hitpoints | By hand | Magic 5 | 9 | 13 | 30 |
|---|---|---|---|---|---|---|
| Sir Mordred | 12 | never | never | 17 | 12 | 10 |
| | 15 | never | 16 | 10 | 7 | 6 |
| | 20 | 23 | 9 | 5 | 4 | 3 |
| giant bat | 5 | never | 15 | 9 | 6 | 5 |
| | 10 | 19 | 11 | 6 | 4 | 4 |

With Protect from Melee flicked neither takes any.

## Prayer

A quest declaring `pray: { protect, potions }` keeps that protection up through its fights,
[flicked](prayer-flicking.md) so that it costs no points. Food comes first, then prayer.
`optional: true` marks a quest whose fights are won without it, so preparation does not train the
level, and a function there marks one won without it by an account of enough level. Quest fights come
in three shapes and `prayerUpkeep()` is called from each:

| Fight shape | Called from | Quests |
|---|---|---|
| a loop that already runs `Sustain` | the quester's `Sustain` hook | Horror from the Deep, Troll Stronghold |
| a loop that owns the bot for minutes | the loop itself | Fremennik Trials, Vampire Slayer |
| a [`fight` step](quest-fight-step.md) with `pray` | the quester's `Sustain` hook, for as long as the step holds it | Tree Gnome Village, Hero's Quest, Dragon Slayer, Legends' Quest, Underground Pass, Shilo Village, Fight Arena without runes |
| a leg run by `underProtection` | the same, until the leg ends | Family Crest's gold room |

| Situation | Action |
|---|---|
| in combat, points at `PRAYER_FLOOR`, or `FLICK_FLOOR` when flicked, a dose held | drink |
| in combat, protection down and available | raise it, or start the flick |
| the fight ends | drop it, held through the walk out it empties the flask |
| a `fight` step holds it | keep it up between swings, drink at the floor in or out of combat |
| Prayer below the prayer's level | log once, fight on food alone |

Doses join the float like food, drawn once. A fight from cover needs no prayer. A quest that declares
none still prays past the npcs that turn on it on its way, once five of their blows could kill.
`protectedWalk` holds the prayer a walk needs for as long as its threat is near: Missiles past the
Thrower Trolls, Magic past the blue dragons of Scorpion Catcher.

## Weapons

No quest names a weapon. [`quests/weapons.ts`](../../src/bot/api/ai/quests/weapons.ts) derives the
table from `ITEM_DB`, so every one-handed melee type the item db knows is offered at every tier,
and a quest asks only for "a weapon".

| Tier | Attack | Also needs |
|---|---|---|
| Dragon | 60 | Lost City for the longsword and dagger, Hero's Quest for the battleaxe and mace |
| Rune | 40 | |
| Adamant | 30 | |
| Mithril | 20 | |
| Black | 10 | |
| Steel | 5 | |
| Iron, Bronze | 1 | |

The level buys the tier; within a tier any type will do. `tier60.rs2` gates dragon melee on a quest
as well as the level, so a level check alone withdraws a weapon the wield is refused for and the
quest fights bare-handed. `snap.attack` carries the level, the way `snap.prayer` carries points.
[`kit.ts`](../../src/bot/api/ai/quests/kit.ts) adds the best armour the account owns, and
`kittedSupplies` puts that kit on for a fight it wins by hand in it, or packs runes instead.

Goblin Diplomacy checks banked mail and dye ingredients before gathering. Missing redberries
get one purchase attempt at Wydin, then ground gathering southeast of Varrock; shared shop
stock cannot trap the quest in repeated purchase attempts. When mail still needs
farming, it equips the best usable carried or banked melee weapon, including two-handed swords,
and clears space for displaced equipment. An account that eight bites do not carry through 38 of
the village's goblins farms the level 2 ones by Lumbridge, which cost it half the food a mail and
save it two walks to the village. It selects reachable targets before attacking. Its
combat loop tracks an encounter through death or a bounded stall, resumes attacks after eating, and keeps incoming damage separate from
the player's own attack progress.

Merlin's Crystal climbs to Sir Mordred past the knights in one step, and hears Morgan Le Faye out
before any other click, as he never dies and her plea is lost with its box. It leaves by the front
door, which opens from the inside only, and takes the bat bones from the three giant bats outside.
The quest excludes the Wilderness north of the Chaos temple approach on both altar
journeys. This prevents the Ardougne lever shortcut through poison spiders. A blocked route
returns to the quest engine without an unrestricted scene-walking fallback.
The crystal step waits for the shatter result and recognizes the already-freed dialogue after
the crystal respawns, then proceeds to King Arthur instead of repeating the altar journey.

## See also

- [Prayer flicking](prayer-flicking.md)
- [Quest covers](quest-covers.md)
- [Quest fight model](quest-fight-model.md)
- [Quest fight survey](quest-fight-survey.md)
- [Quest provisioning](quest-provisioning.md)
- [Quest engine](quest-engine.md)

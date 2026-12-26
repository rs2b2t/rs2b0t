<!-- Quest combat: spell supplies, prayer upkeep and weapon selection. -->

# Quest combat

## Strike spells

Fight Arena, Witch's House, The Grand Tree and Lost City provision 150 casts before their boss
fights. [`strike.ts`](../../src/bot/api/ai/quests/strike.ts) chooses the strongest Strike the
Magic level permits, withdraws available bank stacks, and buys the missing runes from Betty.
Rune stacks survive quest inventory clearing. Combat can use a weaker Strike if its runes are
all that remain; it never switches to melee when runes run out.

Witch's House equips a held or banked usable fire staff before provisioning Fire Strike. If fire
runes are short, it can buy a Staff of fire from Zaff. A complete rune supply or insufficient
staff funds keeps the rune path available. Casting and provisioning both account for the
equipped staff's elemental runes.

Fight Arena lures around the northern rock, Grand Tree uses the root passage, and Witch's
House uses the southern gap for the bear and a northeast corner lure for the wolf. Its first
two forms use ordinary Strike casts. Casting disables retaliation and staff autocast, removes
melee equipment, and checks position, range and line of sight before each cast. Lost City keeps
its existing Tree Spirit lure.

Troll Stronghold fights Dad, one Troll General and both prison guards from
[cover tiles](../../src/bot/api/ai/quests/defs/trollstronghold/cover.ts) when the carried runes are
expected to finish the troll. One Strike from a lure tile draws him to the cover. The supply is
optional and comes from the bank alone. `strikeSupplies` counts the casts each troll takes at the
Magic level, adds a quarter, and leaves out the last trolls when the stock runs short. Short runes,
blows taken on the cover, or a troll who stays out of sight return the fight to melee under
Protect from Melee.

The server keeps the number of the combat style when the weapon changes. The third style is defensive
on a staff and on bare hands, where a Strike pays Defence experience. `readyStrikes` leaves that style
before the first cast, and Troll Stronghold restores it with the weapon.

A Dad who has reset refuses every spell. The Arena Exit then sets another one on the player, and
the fight goes on with him. If a random event interrupts a fight, the armour and weapon are still
in the pack, and `redressStep` puts them back on before any other step.

## Dagannoth cavern

Horror from the Deep casts at the junior and the mother from one tile, `HD_TILE.SAFESPOT` beside the
injured Jossik. Both walk straight at the player and catch on the cavern's edge 2 tiles north of it.
Protect from Missiles makes the mother give up her ranged attack to walk at the player, so she does
nothing from there. This was measured against the 289 server content, and
[`horror-safespot.test.ts`](../../test/api/ai/quests/defs/horror-safespot.test.ts) walks both over the
packed map from the tiles the server puts them down on. A junior put down on Jossik himself is beside
the tile, so his fight keeps Protect from Melee.

[`fight.ts`](../../src/bot/api/ai/quests/defs/horror/fight.ts) returns to the tile when moved off it
and casts only with the target in range and sight. It waits through the colours no spell touches. If
the tile cannot be reached, or no spell goes off for 40 ticks while one is wanted, that fight goes on
in the open, where a staff also fights the mother's melee colour. A defensive style is left before
anything is cast.

[`runes.ts`](../../src/bot/api/ai/quests/defs/horror/runes.ts) keeps 24 casts for the mother, six for
each of her four spell colours, and the junior gets the strongest Wind spell the rest pays for. Runes
for both fights are topped up before the junior is summoned. An account that runs short leaves the
lighthouse for more.

## Prayer

A quest declaring `pray: { protect, potions }` holds that protection prayer through its fights.
One op per tick: food first, then prayer, because the server drops the rest. Quest fights come in
three shapes and `prayerUpkeep()` is called from each:

| Fight shape | Called from | Quests |
|---|---|---|
| a step that returns to the engine each pass | `QuestEngine` tick | Dragon Slayer, Witch's House |
| a loop that already runs `Sustain` | the quester's `Sustain` hook | Fight Arena, Heroes' Quest, Horror from the Deep, Troll Stronghold |
| a loop that owns the bot for minutes | the loop itself | Fremennik Trials, Underground Pass (via `driveUntil`), Vampire Slayer |
| a [`fight` step](quest-fight-step.md) with `pray` | the quester's `Sustain` hook, with the protection held | none yet |

| Situation | Action |
|---|---|
| in combat, points at `PRAYER_FLOOR`, a dose held | drink |
| in combat, protection down and available | raise it |
| the fight ends | drop it, held through the walk out it empties the flask |
| a `fight` step holds it | keep it up between swings, drink at the floor in or out of combat |
| Prayer below the prayer's level | log once, fight on food alone |

Doses join the float like food, drawn once. Declared only on the nine quests above, whose fights
threaten the account. Lost City, Scorpion Catcher and Legends drive prayer inside their own fight
loops and declare nothing here.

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

Goblin Diplomacy checks banked mail and dye ingredients before gathering. Missing redberries
get one purchase attempt at Wydin, then ground gathering southeast of Varrock; shared shop
stock cannot trap the quest in repeated purchase attempts. When mail still needs
farming, it equips the best usable carried or banked melee weapon, including two-handed swords,
and clears space for displaced equipment. It selects reachable targets before attacking. Its
combat loop tracks an encounter through death or a bounded stall, resumes attacks after eating, and keeps incoming damage separate from
the player's own attack progress.

Merlin's Crystal excludes the Wilderness north of the Chaos temple approach on both altar
journeys. This prevents the Ardougne lever shortcut through poison spiders. A blocked route
returns to the quest engine without an unrestricted scene-walking fallback.
The crystal step waits for the shatter result and recognizes the already-freed dialogue after
the crystal respawns, then proceeds to King Arthur instead of repeating the altar journey.

## See also

- [Quest fight model](quest-fight-model.md)
- [Quest provisioning](quest-provisioning.md)
- [Quest engine](quest-engine.md)

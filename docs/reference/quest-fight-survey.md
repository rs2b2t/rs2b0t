<!-- Quest fight survey: the lowest levels that win each quest fight, and the levels the bot asks for. -->

# Quest fight survey

The lowest levels that win each quest fight, and what the bot asks for next to what the content does.
[`quest-fight-survey.ts`](../../tools/combat/quest-fight-survey.ts) prints the first table from the
npc data, the [covers](quest-covers.md) and the [fight model](quest-fight-model.md), and a test holds
this page to it. The levels are the model's; none of them was tried on a live server.

## The fights

The account has one level in attack, strength and defence, three more hitpoints, a scimitar of that
level and up to 14 lobsters.

| Column | Reads |
|---|---|
| Hit / ticks | the foe's hardest hit, and the ticks from one attack to the next |
| Hunts | the tiles within which it turns on a passer-by |
| By hand, In armour | the lowest level that wins with the sword alone, and in the metal of that level |
| Flicked | the same with the sword alone and [Protect from Melee flicked](prayer-flicking.md), at Prayer 43 |
| Strikes | the casts to pack at Magic 1 and at Magic 13 |
| From | the tile they are cast from, its reach where no tile is out of it, or what the quest does instead |

| Foe | Level | Hitpoints | Hit / ticks | Hunts | By hand | In armour | Flicked | Strikes | From |
|---|---|---|---|---|---|---|---|---|---|
| Vampire Slayer: Count Draynor, under garlic | 34 | 25 | 2 / 4 | no | 1 | 1 | 1 | none | by hand |
| Lost City: Tree spirit | 101 | 85 | 10 / 4 | no | 53 | 38 | 20 | 190 / 48 | (2859, 9731) |
| Lost City: Entrana zombie | 25 | 30 | 3 / 4 | 1 | 11 | 9 | 5 | 104 / 27 | (2841, 9767) |
| Tree Gnome Village: Khazard warlord | 112 | 170 | 9 / 4 | no | 66 | 40 | 30 | 411 / 84 | (2457, 3290) |
| Fight Arena: Khazard Ogre | 63 | 60 | 8 / 6 | 2 | 30 | 25 | 13 | 148 / 38 | (2594, 3167) |
| Fight Arena: Khazard Scorpion | 44 | 40 | 5 / 4 | 2 | 20 | 17 | 8 | 112 / 30 | (2594, 3167) |
| Fight Arena: Bouncer | 137 | 116 | 13 / 4 | 2 | 88 | 49 | 30 | 240 / 60 | (2594, 3167) |
| Witch's House: first form | 19 | 21 | 2 / 4 | no | 5 | 5 | 1 | 74 / 22 | (2936, 3465) |
| Witch's House: fourth form | 53 | 51 | 5 / 4 | no | 26 | 20 | 12 | 132 / 35 | (2936, 3465) |
| Holy Grail: Black Knight Titan | 120 | 142 | 15 / 7 | no | 81 | 49 | 31 | none | out of his reach |
| Demon Slayer: Delrith | 27 | 7 | 3 / 4 | no | 5 | 5 | 1 | 40 / 16 | (3234, 3375) |
| The Grand Tree: Black demon | 172 | 157 | 16 / 4 | no | never | 69 | 38 | 281 / 72 | (2472, 9865) |
| Family Crest: Chronozon | 170 | 60 | 18 / 4 | 3 | never | 57 | 27 | none | blasts from (3089, 9932) |
| Family Crest: Hellhound | 122 | 116 | 11 / 4 | 2 | 72 | 42 | 27 | none | passed |
| Troll Stronghold: Dad, to 19 hitpoints | 101 | 101 | 27 / 8 | no | 72 | 42 | 31 | never / never | (2897, 3618) |
| Troll Stronghold: Troll General | 113 | 140 | 38 / 4 | 1 | never | 84 | 29 | 777 / 170 | (2826, 10078) |
| Troll Stronghold: Twig or Berry | 71 | 90 | 13 / 6 | no | 38 | 30 | 13 | none | by hand |
| Hero's Quest: Ice Queen | 111 | 104 | 10 / 4 | no | 74 | 43 | 31 | 241 / 58 | (2866, 9960) |
| Hero's Quest: Jailer | 47 | 47 | 5 / 4 | no | 28 | 20 | 13 | 125 / 33 | (2934, 9691) |
| Dragon Slayer: Melzar the Mad | 43 | 44 | 8 / 4 | 1 | 23 | 20 | 18 | none | by hand |
| Dragon Slayer: Elvarg | 83 | 120 | 10 / 4 | 7 | 70 | 61 | 54 | none | by hand |
| Legends' Quest: Nezikchened | 187 | 150 | 18 / 5 | 5 | never | 71 | 48 | none | by hand |
| Legends' Quest: San Tojalon | 106 | 120 | 12 / 4 | 1 | 82 | 47 | 30 | none | by hand |
| Legends' Quest: Ranalph Devere | 92 | 130 | 13 / 4 | 1 | 90 | 49 | 30 | none | by hand |
| Temple of Ikov: Lucien | 14 | 17 | 2 / 4 | no | 5 | 5 | 1 | none | by hand |
| Temple of Ikov: Hobgoblin | 28 | 29 | 3 / 4 | 1 | 11 | 9 | 5 | 90 / 26 | its reach |
| Underground Pass: Sir Jerro | 62 | 57 | 8 / 5 | no | 40 | 31 | 20 | 130 / 36 | (2415, 9722) |
| Underground Pass: Othainian | 91 | 87 | 9 / 4 | 3 | 47 | 34 | 20 | 178 / 47 | (2122, 4569) |
| Underground Pass: Kalrag | 89 | 78 | 9 / 4 | 5 | 49 | 38 | 20 | none | by hand |
| Shilo Village: Nazastarool, first body | 91 | 70 | 9 / 4 | 4 | 43 | 33 | 27 | none | by hand |
| Shilo Village: Nazastarool, last body | 93 | 80 | 9 / 4 | 4 | 47 | 35 | 27 | none | by hand |
| The Fremennik Trials: Koschei, third form | hidden | 70 | 7 / 4 | no | 43 | 31 | 22 | none | by hand |
| The Fremennik Trials: The Draugen | 69 | 60 | 7 / 4 | no | 45 | 31 | 25 | none | by hand |
| Watchtower: Blue dragon | 111 | 105 | 10 / 4 | 4 | 78 | 55 | 38 | 360 / 75 | (2900, 9809) |
| Watchtower: Gorad | 68 | 80 | 7 / 4 | no | 40 | 30 | 20 | 182 / 46 | (2573, 3024) |
| Merlin's Crystal: Sir Mordred | 39 | 38 | 5 / 4 | no | 27 | 20 | 13 | 108 / 30 | its reach |
| Merlin's Crystal: Giant bat | 27 | 32 | 3 / 4 | 2 | 12 | 10 | 5 | 108 / 28 | its reach |
| Big Chompy Bird Hunting: Wolf | 64 | 69 | 6 / 4 | 2 | 31 | 24 | 13 | 178 / 43 | (2612, 2948) |
| Priest in Peril: Temple guardian | 30 | 45 | 3 / 4 | no | 12 | 10 | 5 | none | by hand |
| Priest in Peril: Monk of Zamorak | 30 | 25 | 8 / 4 | no | 18 | 14 | 13 | none | by hand |
| The Tourist Trap: Mercenary Captain | 47 | 80 | 5 / 4 | no | 27 | 20 | 13 | 168 / 45 | (3266, 3036) |
| Observatory Quest: Goblin guard | 42 | 43 | 5 / 4 | no | 20 | 17 | 8 | none | passed |
| Elemental Workshop: Earth elemental | 35 | 35 | 4 / 6 | no | 13 | 12 | 12 | never / 36 | (2698, 9909) |
| Tai Bwo Wannai Trio: Jogre | 53 | 60 | 7 / 6 | 2 | 27 | 20 | 12 | 161 / 39 | (2909, 3059) |
| Shades of Mort'ton: Loar Shade | 40 | 38 | 4 / 4 | no | 15 | 13 | 5 | 101 / 29 | its reach |
| Regicide: Tyras guard | 110 | 110 | 15 / 5 | no | never | 60 | 49 | never / 55 | (2188, 3181) |
| Hazeel Cult: Alomone | 13 | 25 | 2 / 4 | no | 5 | 4 | 1 | 87 / 24 | (2605, 9669) |
| Nature Spirit: Ghast | 30 | 45 | 3 / 4 | no | 12 | 10 | 5 | 121 / 32 | its reach |
| Druidic Ritual: Bear | 21 | 27 | 3 / 4 | 1 | 10 | 7 | 2 | 89 / 25 | (3161, 3241) |
| Druidic Ritual: Suit of armour | 19 | 29 | 3 / 5 | no | 10 | 8 | 5 | none | passed |
| Biohazard: Mourner | 13 | 19 | 2 / 4 | no | 5 | 4 | 1 | 69 / 21 | (2549, 3321) |
| Shield of Arrav: Weaponsmaster | 23 | 20 | 3 / 5 | no | 9 | 8 | 4 | 66 / 21 | its reach |
| Shield of Arrav: Jonny the Beard | 2 | 8 | 1 / 4 | no | 1 | 1 | 1 | 42 / 16 | its reach |
| Pirate's Treasure: Gardener | 3 | 7 | 1 / 4 | no | 1 | 1 | 1 | 39 / 16 | its reach |
| Goblin Diplomacy: Goblin of the village | 5 | 12 | 1 / 6 | no | 1 | 1 | 1 | none | by hand |
| Goblin Diplomacy: Goblin by Lumbridge | 2 | 5 | 1 / 4 | no | 1 | 1 | 1 | none | by hand |
| Imp Catcher: Imp | 2 | 8 | 0 / 4 | no | 1 | 1 | 1 | none | by hand |
| The Knight's Sword: Ice warrior | 57 | 59 | 6 / 4 | 5 | 32 | 26 | 15 | none | passed |

- Flicked, food goes on what the prayer lets through: Melzar, Elvarg, the monk and the blue dragon cast
  or breathe. The others cost none, but near the lowest level the points can run out before they fall.
- Strikes win from Magic 6 against the Earth elemental, 9 against the Tyras guard and 15 against Dad,
  who takes 193. Chronozon takes one of each elemental blast, Magic 59.
- Two more are not in the table. The Dagannoth mother of Horror from the Deep is hurt only in the style
  of her form, and is shot from cover from Magic 13. The Fire Warrior of Ikov takes ice arrows alone.
- The content refuses spells on the Temple guardian, and runes, weapons and armour at Koschei's trial.
- The lairs of the Ice Queen, Nazastarool, the Fire Warrior and the dagannoths and the Elemental
  Workshop's mine are multi-combat. Elsewhere one foe at a time can attack.
- A foe that the quest calls up leaves after 500 ticks (Count Draynor, the experiments, Nezikchened,
  Nazastarool, the Earth elemental, the Tyras guard) or 1000 (the Tree spirit, the Black demon, Dad, the
  dagannoths, the Fire Warrior, Koschei, the Draugen). The others keep their wounds when the account
  leaves, and heal a point every 100 ticks.

## The roads that take food

The walks past npcs that hunt, from the nearest bank and back, for an account that does not fight. A
simulation on the packed ground gave how many in a hundred die at 10, 20, 30 and 40 hitpoints without
food. With eight trout one in a hundred still dies on the way to Toban's chest at 10, and on the way to
the lava eel all do at 10 and three at 20.

| Road | Foes | 10 | 20 | 30 | 40 | Eight rations under |
|---|---|---:|---:|---:|---:|---:|
| Black Knights' Fortress, the grill | Black Knights | 93 | 19 | 0 | 0 | 35 |
| Plague City, the snape grass | Hobgoblins | 55 | 0 | 0 | 0 | 35 |
| Clock Tower, the red cog | Ogres | 8 | 0 | 0 | 0 | 20 |
| Watchtower, Toban's chest | Ogres | 100 | 84 | 29 | 2 | 45 |
| Hero's Quest, the lava eel | Baby blue dragons, demons | 100 | 100 | 90 | 39 | 55 |

## The levels the bot asks for

Advice is one line in the log; any other Prayer 43 in this table is trained before the quest starts.
`40s`, `50s` and so on are attack, strength and defence. An account that wins a fight in no style is
told at the bank which food, prayer or Magic level would, and waits there.

| Quest | The content asks | The bot asked | It asks |
|---|---|---|---|
| Demon Slayer | nothing | combat 42 | combat 16: the young dark wizards by Delrith hunt up to 14 |
| Vampire Slayer | nothing | Defence 20 and 30 hitpoints, or Prayer 43 | nothing |
| Fight Arena, Witch's House | nothing | Prayer 43 | nothing |
| Dragon Slayer | 32 quest points | Prayer 43 | nothing more |
| Hero's Quest | 55 quest points, four quests | Prayer 43 | nothing more |
| Troll Stronghold | Agility 15 | 50s and Prayer 43 advised | nothing more |
| Horror from the Deep | Agility 35 | Magic 13, Prayer 43 | Magic 13, Prayer 40 |
| The Fremennik Trials | Woodcutting and Crafting 40, Fletching 25 | Prayer 43 | Prayer 43 under 60s |
| Underground Pass | Ranged 25 | Prayer 43, and Thieving 50 by its route | Prayer 43 under 50s |
| Shilo Village | Crafting 20, Agility 32, Smithing 4 | Mining 4 | Prayer 43 under 40s |
| Legends' Quest | 107 quest points, ten skills | 70s advised | Prayer 43; 55s advised |
| Observatory Quest | nothing | Crafting 10; 70s advised | nothing |
| Elemental Workshop | Mining, Smithing and Crafting 20 | 50s advised | nothing more |
| Tree Gnome Village | nothing | 70s in rune advised | nothing |
| Holy Grail | Attack 20 for Excalibur | 70s in rune advised | nothing more |
| Family Crest | Magic 59; Mining, Crafting and Smithing 40 | 99s advised | nothing more |
| Tai Bwo Wannai Trio | Cooking and Firemaking 30, Agility 15, Fishing 5 | 70s advised | nothing more |
| Shades of Mort'ton | Crafting 20, Herblore 15, Firemaking 5 | 70s advised | nothing more |
| Big Chompy Bird Hunting | Fletching 5, Cooking and Ranged 30 | combat 40 advised | nothing more |
| Eadgar's Ruse | Herblore 31 | combat 40 advised | nothing more |
| Tribal Totem | Thieving 21 | 70s advised | nothing more |
| Dwarf Cannon | nothing | Crafting or Smithing 40 and 30 hitpoints advised | Crafting or Smithing 40 advised |
| Scorpion Catcher | Prayer 31 | 40s and Prayer 37 advised | Prayer 37 advised |

## See also

- [Quest eligibility](quest-eligibility.md)
- [Quest combat](quest-combat.md)
- [Quest preparation audit](quest-preparation-audit.md)

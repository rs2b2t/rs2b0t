[Manual](../README.md) › [Quests](../QUESTS.md) › Quest pitfalls

# Quest pitfalls: tooling and verification habits

## Watch Tower

Stage 10 requires a pickaxe. Supplying one in every test masked the missing
acquisition step. Once inside the enclave the bot has to leave to fetch one,
so the inventory check also matters on a restart inside the enclave.

## Prince Ali Rescue

The server keeps `prince_keystatus` private (`scope=perm`, no `transmit`).
If Osman leaves the print in the pack after the conversation, the key has
already been forged and Leela can hand it over. Leela advances the quest to
stage 30 only when the player holds the key. After that point a missing key
needs a replacement. Repeating the clay and forging steps can stall a restart.

Both `plainwig` and `blondwig` display as "Wig". Only the blond wig works.
`snap.invIds` distinguishes them. Beer, Pot of flour, Logs and Coins also
have duplicate display names.

Lady Keli respawns 100 ticks after `npc_del`, five tiles from the cell door.
The door rejects the key when she is within ten tiles. The quest handles
tying her up and unlocking the cell in one step and carries a second rope
for a retry.

## Dragon Slayer

Melzar's seven coloured doors advertise `op1=Open` but reject ordinary opens.
`SCRIPT_REFUSED` excludes them, the Oracle's magic door, Elvarg's gates and
Crandor's secret wall from ordinary routes. A breadth-first search over the
baked exit masks with each colour as a gate resolved the four floors, eleven
unclimbable ladders and three decoy doors per colour.

`open_and_close_door` consumes the key and moves the player with `p_teleport`.
A completed crossing has two observable effects. The key disappears and the
player lands on the far side.

Six ordinary `giantrat1` NPCs share the name "Giant rat" with the
`dragonslayer_giantrat` that drops the red key. A hit from any of them can
keep `Game.inCombat()` true. The target NPC ID and current combat target
distinguish the fight that drops the key.

The Mining Guild ladder approach is (3018,3338). Gating only (3019,3339)
left the shortcut open to Mining 40 characters trying to reach public ore.
The underground door at (3046,9756) also requires Mining 60 in both directions.

Smithing nails deposits planks to make room for ore. Withdrawing the planks
again before the nails are ready repeats that deposit and prevents mining.

## Stale observations

- A stage 100 run kept buying redberries because the engine still served an older
  `botclient.js`. See [harness deployment](../reference/quest-harness-method.md#deployment).
- In Sheep Shearer the Lumbridge spinning wheel can be missing from the first
  loc snapshot after climbing the stairs. The next snapshot can show the wheel.

## Family Crest

### Perfect-gold mine

The four doors advertise `op1=Open` but each depends on a combination of three
levers. Opening one can close another. The doors are in `SCRIPT_REFUSED`.
Searching the collision pack by `(tile, lever-bits)` produced a 13-leg route.
A flood fill excluding those doors identified four rooms for ordinary walking.

After five minutes `loc_change(loc, 500)` resets the lever's appearance while
the varp bit stays set. The message "The lever is now up." confirms a change.

### Supplies and recovery

Before the first bank scan, `snap.bankIds` is empty. `fromBank` checks
`snap.bankKnown` so a banked pickaxe can be found before a trip from Ardougne
to Nurmof in the Dwarven Mine.

At stage 10, a missing fragment can leave the bot waiting to combine pieces.
Both brothers offer "I have lost the piece you gave me." when the fragment
is absent from both the pack and the bank.

After the last purchase, banking the remaining coins limits losses in the
Wilderness. An unconditional top-up would withdraw them again on the next tick.

### Chronozon and the hellhounds

The host's food hook runs when the custom step calls `Sustain.run()`. The tick
loop alone won't feed the player during a long fight. Keeping restock checks
outside the fight area prevents a few bites of food from triggering a bank trip.

Chronozon's safespot search excludes tiles touched by any reachable placement
of the demon's footprint, then keeps only tiles the player can reach.
`exitMask` omits door edges, so a flood fill outside a gate can miss the room
behind it. Three casts that fail to land or a demon within two tiles trigger
the fallback fight. Damage alone can come from another NPC.

The east alcove is three tiles from poison spiders with `wanderrange=10`.
The south end is eleven tiles away. A spider or skeleton can also pull the
player off the tile through auto-retaliation. The fight disables it with
`Game.setAutoRetaliate(false)` and restores the previous setting in `finally`.

The server keeps `%poison` private. The client reads zero even when poisoned,
but receives "You have been poisoned!". Antipoison sets
`%poison = min(%poison, -5)`, curing poison and granting about 90 seconds
of immunity.

## See also

- [Engine behaviour](quest-pitfalls-engine.md)
- [Per-quest](quest-pitfalls-2.md)

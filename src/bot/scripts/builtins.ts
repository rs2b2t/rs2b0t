import ShadesOfMortton from './ShadesOfMortton/ShadesOfMortton.js';
import MagicAxeHut, { MAGIC_AXE_HUT_SETTINGS } from './MagicAxeHut/MagicAxeHut.js';
import { SHADES_SETTINGS } from './ShadesOfMortton/settings.js';
import AutoGatherer, { SETTINGS as AUTO_GATHERER_SETTINGS } from './AutoGatherer/AutoGatherer.js';
import AccountLeveler, { SETTINGS as ACCOUNT_LEVELER_SETTINGS } from './AccountLeveler/AccountLeveler.js';
import { AGILITY_SETTINGS } from './AgilityBot/AgilityBot.js';
import { FISHING_LOCATION_OPTIONS } from '../data/fishingLocations.js';
import { FISHING_METHOD_OPTIONS } from '../data/fishingMethods.js';
import {
    AFTER_COOK_OPTIONS,
    BURNT_POLICY_OPTIONS,
    COOK_FISH_OPTIONS,
    COOK_MODE_OPTIONS
} from './GatheringBot/FishCookLogic.js';
import {
    FISH_TICK_MANIP_OPTIONS,
    TICK_MANIP_UNSHIPPED_HELP,
    tickManipUiOptions
} from './GatheringBot/TickManipLogic.js';
import { MINER_SETTINGS } from './GatheringBot/MinerSettings.js';
import EdgevilleMonkeyBars, { EDGEVILLE_MONKEYBARS_SETTINGS } from './EdgevilleMonkeyBars/EdgevilleMonkeyBars.js';
import type { ScriptMeta } from '../runtime/ScriptRegistry.js';
import AgilityBot from './AgilityBot/AgilityBot.js';
import ArdyFighter, { SETTINGS as ARDY_SETTINGS } from './ArdyFighter/ArdyFighter.js';
import AutoFighter, { SETTINGS as AUTOFIGHTER_SETTINGS } from './AutoFighter/AutoFighter.js';
import ArdyThiever, { SETTINGS as ARDYTHIEVER_SETTINGS } from './ArdyThiever/ArdyThiever.js';
import ArdyCakes, { SETTINGS as ARDYCAKES_SETTINGS } from './ArdyCakes/ArdyCakes.js';
import ChaosDruidKiller, { SETTINGS as CHAOSDRUID_SETTINGS } from './ChaosDruidKiller/ChaosDruidKiller.js';
import ChickenKiller, { SETTINGS as CHICKEN_SETTINGS } from './ChickenKiller/ChickenKiller.js';
import CowKiller, { SETTINGS as COWKILLER_SETTINGS } from './ChickenKiller/CowKiller.js';
import ClueSolver, { SETTINGS as CLUESOLVER_SETTINGS } from './ClueSolver/ClueSolver.js';
import CookBot, { SETTINGS as COOKBOT_SETTINGS } from './CookBot/CookBot.js';
import GatheringBot, { FEATHER_BUYOUT_GP, FEATHER_RESTOCK_MINUTES, GATHERING_SETTINGS } from './GatheringBot/GatheringBot.js';
import Woodcutter, { WOODCUTTER_SETTINGS } from './GatheringBot/Woodcutter.js';
import TickWoodcutter from './TickWoodcutter/TickWoodcutter.js';
import { TICK_WOODCUTTER_SETTINGS } from './TickWoodcutter/settings.js';
import { FORGETFUL_BANK_SETTING, TOOL_ACQUIRE_SETTING } from '../api/acquisition/ToolAcquire.js';
import AIOQuester, { AIO_SETTINGS } from './AIOQuester/AIOQuester.js';
import MossGiant, { SETTINGS as MOSSGIANT_SETTINGS } from './MossGiant/MossGiant.js';
import BrimhavenMossGiants, { SETTINGS as BRIMHAVEN_MOSS_GIANTS_SETTINGS } from './BrimhavenMossGiants/BrimhavenMossGiants.js';
import FireGiant, { SETTINGS as FIREGIANT_SETTINGS } from './FireGiant/FireGiant.js';
import { createJiveDragons, SETTINGS as JIVEDRAGONS_SETTINGS } from './JiveDragons/JiveDragons.js';
import CagedGreaterDemons, { SETTINGS as CAGED_DEMON_SETTINGS } from './JiveDemons/CagedGreaterDemons.js';
import JiveDemons, { SETTINGS as JIVEDEMONS_SETTINGS } from './JiveDemons/JiveDemons.js';
import JiveEnchanter, { SETTINGS as JIVEENCHANTER_SETTINGS } from './JiveEnchanter/JiveEnchanter.js';
import JiveKQ, { SETTINGS as JIVEKQ_SETTINGS } from './JiveKQ/JiveKQ.js';
import JiveCrafting, { SETTINGS as JIVECRAFTING_SETTINGS } from './JiveCrafting/JiveCrafting.js';
import JiveChests, { SETTINGS as JIVECHESTS_SETTINGS } from './JiveChests/JiveChests.js';
import JiveMarketDumper, { SETTINGS as JIVEMARKETDUMPER_SETTINGS } from './JiveMarketDumper/JiveMarketDumper.js';
import RockCrab, { SETTINGS as ROCKCRAB_SETTINGS } from './RockCrab/RockCrab.js';
import RangingGuild, { RANGING_GUILD_SETTINGS } from './RangingGuild/RangingGuild.js';
import ThievingBot, { SETTINGS as THIEVING_SETTINGS } from './ThievingBot/ThievingBot.js';
import WalkToBot, { WALKTO_SETTINGS } from './WalkToBot/WalkToBot.js';
import DoorOpener, { SETTINGS as DOOROPENER_SETTINGS } from './DoorOpener/DoorOpener.js';
import WildyAgility, { WILDY_AGILITY_SETTINGS } from './WildyAgility/WildyAgility.js';
import BrimhavenAgility, { BRIMHAVEN_AGILITY_SETTINGS } from './BrimhavenAgility/BrimhavenAgility.js';
import SmelterBot, { SETTINGS as SMELTER_SETTINGS } from './SmelterBot/SmelterBot.js';
import Superheater, { SUPERHEATER_SETTINGS } from './Superheater/Superheater.js';
import Alcher, { ALCHER_SETTINGS } from './Alcher/Alcher.js';
import HillGiant, { HILL_GIANT_SETTINGS } from './HillGiant/HillGiant.js';
import TannerBot, { TANNER_SETTINGS } from './TannerBot/TannerBot.js';
import VialFiller, { VIAL_FILLER_SETTINGS } from './VialFiller/VialFiller.js';
import LeatherCrafter, { CRAFTER_SETTINGS } from './LeatherCrafter/LeatherCrafter.js';
import Firemaker, { FIREMAKER_SETTINGS } from './Firemaker/Firemaker.js';
import SmithingBot, { SETTINGS as SMITHING_SETTINGS } from './SmithingBot/SmithingBot.js';
import BankFletcher, { SETTINGS as BANKFLETCHER_SETTINGS } from './BankFletcher/BankFletcher.js';
import BankSorter, { BANKSORTER_SETTINGS } from './BankSorter/BankSorter.js';
import DartFletcher, { DART_FLETCHER_SETTINGS } from './DartFletcher/DartFletcher.js';
import BoneBurier, { BONE_BURIER_SETTINGS } from './BoneBurier/BoneBurier.js';
import FlourCollector from './FlourCollector/FlourCollector.js';
import FlaxPicker, { SETTINGS as FLAXPICKER_SETTINGS } from './FlaxPicker/FlaxPicker.js';
import FlaxSpinner, { SETTINGS as FLAXSPINNER_SETTINGS } from './FlaxSpinner/FlaxSpinner.js';
import FlaxAIO, { SETTINGS as FLAXAIO_SETTINGS } from './FlaxAIO/flaxaio.js';
import GemCutter, { GEM_CUTTER_SETTINGS } from './GemCutter/GemCutter.js';
import EssMiner, { SETTINGS as ESSMINER_SETTINGS } from './EssMiner/EssMiner.js';
import CoalTrucks from './CoalTrucks/CoalTrucks.js';
import RuneCrafter, { SETTINGS as RUNECRAFTER_SETTINGS } from './RuneCrafter/RuneCrafter.js';
import JiveRC, { SETTINGS as JIVERC_SETTINGS } from './JiveRC/JiveRC.js';
import MuleCrafter, { SETTINGS as MULECRAFTER_SETTINGS } from './MuleCrafter/MuleCrafter.js';
import MuleDepot, { SETTINGS as MULEDEPOT_SETTINGS } from './MuleDepot/MuleDepot.js';
import RoguesPurse from './RoguesPurse/RoguesPurse.js';
import HerbloreSecondaries, { HERBLORE_SECONDARIES_SETTINGS } from './HerbloreSecondaries/HerbloreSecondaries.js';
import HerbCleaner, { HERB_CLEANER_SETTINGS } from './HerbCleaner/HerbCleaner.js';
import JiveCaskets from './JiveCaskets/JiveCaskets.js';
import JiveBalls, { SETTINGS as JIVEBALLS_SETTINGS } from './JiveBalls/JiveBalls.js';
import PotionMaker, { POTION_MAKER_SETTINGS } from './PotionMaker/PotionMaker.js';
import MarketMaker, { MARKET_MAKER_SETTINGS } from './MarketMaker/MarketMaker.js';
import ClimbingBoots, { CLIMBING_BOOTS_SETTINGS } from './ClimbingBoots/ClimbingBoots.js';
import ShopBuyout, { SHOPBUYOUT_SETTINGS } from './ShopBuyout/ShopBuyout.js';
import FlaxRunner, { SETTINGS as FLAXRUNNER_SETTINGS } from './FlaxRunner/FlaxRunner.js';
import { ShopRunner, SHOPRUNNER_SETTINGS } from './ShopRunner/ShopRunner.js';
import AIOTeleport, { SETTINGS as AIOTELEPORT_SETTINGS } from './AIOTeleport/AIOTeleport.js';
import GnomeMagicChopper, { GNOME_MAGIC_CHOPPER_SETTINGS } from './GnomeMagicChopper/GnomeMagicChopper.js';
import ArravSupplier, { ARRAV_SUPPLIER_SETTINGS } from './ArravSupplier/ArravSupplier.js';
import Barcrawl from './Barcrawl/Barcrawl.js';
import DuelArena, { DUEL_ARENA_SETTINGS } from './DuelArena/DuelArena.js';
import DragonfireShield, { SETTINGS as DRAGONFIRESHIELD_SETTINGS } from './DragonfireShield/DragonfireShield.js';
import WanderLooter, { SETTINGS as WANDER_LOOTER_SETTINGS } from './WanderLooter/WanderLooter.js';

// First register = panel default when no script is remembered (BotPanel → list()[0]).
export const builtins: ScriptMeta[] = [];

builtins.push({
    name: 'AIO Teleport',
    description: 'Automated teleportation with intelligent banking and safety features',
    category: 'Magic',
    tags: ['teleport', 'magic', 'banking', 'aio'],
    settingsSchema: AIOTELEPORT_SETTINGS,
    create: () => new AIOTeleport()
});

builtins.push({
    name: 'AIOQuester',
    description: 'All-in-one quest completer — queues the implemented quests (empty selection = all), provisions items bank-first, runs each to journal-complete',
    category: 'Quest',
    tags: ['quest', 'queue', 'aio'],
    settingsSchema: AIO_SETTINGS,
    create: () => new AIOQuester()
});

builtins.push({
    name: 'ArravSupplier',
    description: 'Shield of Arrav certificate faucet — joins both gangs from one account, farms both shield halves and banks certificates for other bots; never redeems, so the chest and the curator keep working',
    category: 'Quest',
    tags: ['quest', 'shield of arrav', 'certificate', 'supplier'],
    settingsSchema: ARRAV_SUPPLIER_SETTINGS,
    create: () => new ArravSupplier()
});

builtins.push({
    name: 'Barcrawl',
    description: "Alfred Grimhand's Barcrawl — banks for the drinks, gets the card from the outpost guard, tours all ten bars nearest-first and hands it back in (opens the Barbarian Outpost gate)",
    category: 'Quest',
    tags: ['miniquest', 'barcrawl', 'barbarian outpost', 'gate'],
    create: () => new Barcrawl()
});

builtins.push({
    name: 'ChickenKiller',
    description:
        'Kills chickens at the MonsterMap chicken hotspots, loots feathers by default and buries bones. Auto picks the nearest hotspot, named camps pin their bank, and Start tile keeps the custom anchor.',
    category: 'Combat',
    tags: ['lumbridge', 'falador', 'ardougne', 'bones', 'feathers', 'afk'],
    settingsSchema: CHICKEN_SETTINGS,
    create: () => new ChickenKiller()
});

builtins.push({
    name: 'Duel Arena Combat Trainer',
    description: 'Walks to the Al Kharid Duel Arena, pairs with other players, accepts both no-stake screens, fights with melee, and trains Attack/Strength plus opt-in Defence toward configured target levels',
    category: 'Combat',
    tags: ['duel arena', 'pvp', 'attack', 'strength', 'defence', 'multibox'],
    settingsSchema: DUEL_ARENA_SETTINGS,
    create: () => new DuelArena()
});

builtins.push({
    name: 'DragonfireShield',
    description: 'Farms free anti-dragonbreath shields from Duke Horacio in Lumbridge Castle (requires the %dragon_shield var, unlocked by Oziach in the Dark Slayer quest) — drop-mode: un-noted shields are dropped at the Duke, looted and banked; noted shields are carried to seed the pile and freely drop-safe to the floor',
    category: 'Quest',
    tags: ['dark slayer', 'dragonfire shield', 'antidragonbreath shield', 'duke horacio', 'certificates', 'faucet'],
    settingsSchema: DRAGONFIRESHIELD_SETTINGS,
    create: () => new DragonfireShield()
});

builtins.push({
    name: 'CowKiller',
    description: 'Walks to the Lumbridge, north-west Lumbridge, south-Falador, or East Ardougne cow fields, loots cowhide, and banks each field at its pinned bank',
    category: 'Combat',
    tags: ['lumbridge', 'falador', 'ardougne', 'cowhide', 'bones', 'banking', 'afk'],
    settingsSchema: COWKILLER_SETTINGS,
    create: () => new CowKiller()
});

builtins.push({
    name: 'ChaosDruidKiller',
    description: 'Kills Chaos druids — Edgeville dungeon, the picklocked Chaos Druid Tower (46 Thieving), or Yanille dungeon Chaos druid warriors past the 40 Agility ledge — loots Herb/Law/Nature rune drops, banks them',
    category: 'Combat',
    tags: ['wilderness', 'edgeville', 'ardougne', 'yanille', 'herbs', 'banking'],
    settingsSchema: CHAOSDRUID_SETTINGS,
    create: () => new ChaosDruidKiller()
});

builtins.push({
    name: 'RockCrab',
    description: 'Rellekka rock crabs: aggro-stack-kill-reset, loots key halves',
    category: 'Combat',
    tags: ['rellekka', 'keys', 'afk'],
    settingsSchema: ROCKCRAB_SETTINGS,
    create: () => new RockCrab()
});

builtins.push({
    name: 'RangingGuild',
    description: 'Plays the Ranging Guild archery competition for tickets and trades every 2000 for 50 rune arrows. Pays the judge 200 coins a round, shoots the ten arrows from behind the haystacks, banks at Seers for coins and the best bow',
    category: 'Money making',
    tags: ['ranging guild', 'minigame', 'archery', 'tickets', 'rune arrows', 'seers', 'afk'],
    settingsSchema: RANGING_GUILD_SETTINGS,
    create: () => new RangingGuild()
});

builtins.push({
    name: 'MossGiant',
    description: 'Moss giants N of Ardougne: range/mage safespot or melee, banks all loot',
    category: 'Combat',
    tags: ['ardougne', 'safespot', 'afk'],
    settingsSchema: MOSSGIANT_SETTINGS,
    create: () => new MossGiant()
});

builtins.push({
    name: 'BrimhavenMossGiants',
    description: 'Brimhaven moss giant island: range/mage/melee walk-and-fight (multicombat, safespot disabled), banks all loot at Ardougne S and sails back via the boat',
    category: 'Combat',
    tags: ['brimhaven', 'moss giant', 'boat', 'members', 'banking', 'afk'],
    settingsSchema: BRIMHAVEN_MOSS_GIANTS_SETTINGS,
    create: () => new BrimhavenMossGiants()
});

builtins.push({
    name: 'FireGiant',
    description: 'Waterfall Dungeon fire giants: range/mage safespot or melee, enters by raft + rope + Glarial\'s amulet, rides the barrel out to bank',
    category: 'Combat',
    tags: ['waterfall', 'safespot', 'members', 'banking'],
    settingsSchema: FIREGIANT_SETTINGS,
    create: () => new FireGiant()
});

builtins.push({
    name: 'JiveDragons',
    description: "Hunt the King Black Dragon in a group with melee or magic, swarm Wilderness red dragons with an optional cannon, hunt Wilderness green dragons, or hunt Taverley Dungeon blue or black dragons, or the Heroes' Guild dragon fought through its fence: mage or range from a derived safespot, or melee with the Dragonfire shield. Opens the dusty-key gate, fetching the key off Velrak when the bank has none.",
    category: 'Combat',
    tags: ['kbd', 'taverley', 'heroes guild', 'dragons', 'safespot', 'members', 'banking', 'clues'],
    settingsSchema: JIVEDRAGONS_SETTINGS,
    create: createJiveDragons
});

builtins.push({
    name: 'JiveDemons',
    description: 'Taverley Dungeon black demons: mage or range from a derived safespot in the pocket past the blue dragons. Opens the dusty-key gate, fetching the key off Velrak when the bank has none.',
    category: 'Combat',
    tags: ['taverley', 'demons', 'safespot', 'members', 'banking'],
    settingsSchema: JIVEDEMONS_SETTINGS,
    create: () => new JiveDemons()
});

builtins.push({
    name: 'CagedGreaterDemons',
    description: "Train Ranged or Magic on the four caged greater demons in the Gu'Tanoth Ogre Enclave. Bank at Yanille for food, arrows or runes. Entry requires Watch Tower.",
    category: 'Combat',
    tags: ['gutanoth', 'demons', 'safespot', 'members', 'banking'],
    settingsSchema: CAGED_DEMON_SETTINGS,
    create: () => new CagedGreaterDemons()
});

builtins.push({
    name: 'JiveKQ',
    description: 'Four-player Kalphite Queen trips with a shared dragon mace and magic shortbow loadout, synchronized ropes, a four-point cross, repeated kills and group retreats.',
    category: 'Combat',
    tags: ['combat', 'boss', 'kalphite', 'group', 'banking'],
    settingsSchema: JIVEKQ_SETTINGS,
    create: () => new JiveKQ()
});

builtins.push({
    name: 'JiveCrafting',
    description: 'Crafts gold jewellery at the Al Kharid furnace, or strings unstrung amulets with balls of wool at the nearest bank. Banks finished items and stops when supplies run out.',
    category: 'Crafting',
    tags: ['crafting', 'jewellery', 'al kharid', 'banking', 'afk'],
    settingsSchema: JIVECRAFTING_SETTINGS,
    create: () => new JiveCrafting()
});

builtins.push({
    name: 'JiveEnchanter',
    description: 'Stands at the nearest bank and enchants one jewel picked from the dropdown: wields a matching elemental staff when the bank has one, withdraws the jewels by id and the runes their casts need, casts one enchant every three ticks and banks the products. Stops honestly when the bank runs out of the jewel or a rune.',
    category: 'Magic',
    tags: ['magic', 'enchanting', 'jewellery', 'banking', 'afk'],
    settingsSchema: JIVEENCHANTER_SETTINGS,
    create: () => new JiveEnchanter()
});

builtins.push({
    name: 'JiveMarketDumper',
    description: 'Dumps a bank to a running MarketMaker: withdraws every tradeable item as notes, puts the pile up in one window and takes whatever the maker bids, banking the coins between trips. It needs no price book, since anything the maker will not pay for rides along with what it does. Stops when the bank is empty or the maker turns down all that is left.',
    category: 'Money making',
    tags: ['trading', 'bank', 'market', 'afk'],
    settingsSchema: JIVEMARKETDUMPER_SETTINGS,
    create: () => new JiveMarketDumper()
});

builtins.push({
    name: 'JiveChests',
    description: 'Opens the Taverley crystal chest with seven keys per trip from Falador West. Keeps food and low-priority rewards unless a full pack blocks valuable ground loot. Collects overflow in priority order: dragonstones, key halves, runite bars, diamonds, rubies, rune legs or skirts, then other rewards. Banks when full and returns for remaining loot before opening again. Walks to the chest and optionally teleports home from it, stocking up to ten Falador casts and accounting for equipped elemental staffs. Stops after the keys are exhausted and remaining loot is collected and banked. Optional bank-only mode withdraws 14 of each key half, combines up to five pairs at a time and deposits the crystal keys, repeating until either half runs out.',
    category: 'Money making',
    tags: ['chest', 'taverley', 'banking', 'looting', 'afk'],
    settingsSchema: JIVECHESTS_SETTINGS,
    create: () => new JiveChests()
});

builtins.push({
    name: 'JiveBalls',
    description: 'Shears sheep and banks raw wool, keeping shears. Select Lumbridge, Varrock south, Falador west, the Monastery or Ardougne north, or randomly choose a flock once per run, weighted by flock size. Retrieves shears from the bank or a free spawn. Waits for wool to regrow and repeats bank trips to the selected flock.',
    category: 'Money making',
    tags: ['sheep', 'wool', 'shearing', 'banking', 'gathering'],
    settingsSchema: JIVEBALLS_SETTINGS,
    create: () => new JiveBalls()
});

builtins.push({
    name: 'ArdyFighter',
    description: 'Fights East Ardougne market guards, feeds itself from the Baker\'s stall, loots rares, banks them at the south bank, solves clue drops (needs melee stats that beat the 60s guard respawn — ~str 80 unarmed)',
    category: 'Combat',
    tags: ['ardougne', 'thieving', 'banking', 'clues', 'afk'],
    settingsSchema: ARDY_SETTINGS,
    create: () => new ArdyFighter()
});

builtins.push({
    name: 'Thiever',
    description: 'Pickpockets an NPC (Man by default), eats after failed steals, and optionally banks to restock food before returning to the start tile',
    category: 'Thieving',
    tags: ['pickpocket', 'coins', 'banking', 'food'],
    settingsSchema: THIEVING_SETTINGS,
    create: () => new ThievingBot()
});

builtins.push({
    name: 'AutoFighter',
    description: 'Start-or-coordinate fighter — kills any named NPC in its leash, loots selected drops, auto-banks, solves clues, and returns to the killing spot',
    category: 'Combat',
    tags: ['combat', 'clues', 'banking', 'afk'],
    settingsSchema: AUTOFIGHTER_SETTINGS,
    create: () => new AutoFighter()
});

builtins.push({
    name: 'ArdyThiever',
    description: 'Pickpockets East Ardougne targets from men through heroes, steals cake for food from Thieving 5, flees or fights guards, banks loot, picks up ground coins and solves clue drops',
    category: 'Thieving',
    tags: ['ardougne', 'thieving', 'banking', 'clues', 'afk'],
    settingsSchema: ARDYTHIEVER_SETTINGS,
    create: () => new ArdyThiever()
});

builtins.push({
    name: 'ArdyCakes',
    description: 'Baker\'s-stall cake thiever — steals on the golden stand, resets nearby when watched, banks full packs, flees (kites) or fights a catching guard per guardResponse, solves clue drops',
    category: 'Thieving',
    tags: ['ardougne', 'thieving', 'banking', 'clues', 'afk'],
    settingsSchema: ARDYCAKES_SETTINGS,
    create: () => new ArdyCakes()
});

builtins.push({
    name: 'Woodcutter',
    description:
        'Chops the chosen tree type, then banks logs, drops them, or burns a full load (chop-then-burn). Needs an axe; burn mode also needs a tinderbox (both restock from the bank when Full inventory is Auto). Optional Buy/repair acquires axes from Bob or smiths mith+ from bars.',
    category: 'Woodcutting',
    tags: ['gathering', 'banking', 'drop', 'firemaking'],
    settingsSchema: WOODCUTTER_SETTINGS,
    create: () => new Woodcutter()
});

builtins.push({
    name: 'TickWoodcutter',
    description:
        'Standalone 3-tick knife/log woodcutter. Frame-cadence raw batch, one carrier log, drop or bank, named camps and custom position, axe/knife/log provisioning and optional Bob buy/repair.',
    category: 'Woodcutting',
    tags: ['woodcutting', 'tick-manip', 'drop', 'banking', 'provisioning'],
    settingsSchema: TICK_WOODCUTTER_SETTINGS,
    create: () => new TickWoodcutter()
});

builtins.push({
    name: 'GnomeMagicChopper',
    description:
        'Locates every Magic tree in Tree Gnome Stronghold (west 2372,3425 / south-bank 2433,3410 / east 2491,3413), runs to the nearest one that is up, and chops it. If none are up it hops to the next pin. Banks at the upstairs gnome booths (stairs 2444,3416 and 2445,3443 only). If fletching is on: magic shortbows at 80 / longbows at 85. On death: Lumbridge knife spawn, 500gp, Steel axe from Bob, SneakyArdougne boats, then gnome restock.',
    category: 'Woodcutting',
    tags: ['woodcutting', 'fletching', 'magic', 'gnome', 'stronghold', 'shortbow', 'longbow', 'death-recovery'],
    settingsSchema: GNOME_MAGIC_CHOPPER_SETTINGS,
    create: () => new GnomeMagicChopper()
});

builtins.push({
    name: 'Miner',
    description:
        'Mines the selected rock types, then banks the ore or drops the whole haul in a batch when Bank=false. Power mode keeps food for healing and restocks when it runs out. Needs a pickaxe (best available is restocked from the bank when Full inventory is Auto). Optional Buy/repair acquires picks from Nurmof (and repairs broken picks).',
    category: 'Mining',
    tags: ['gathering', 'banking', 'drop'],
    settingsSchema: MINER_SETTINGS,
    create: () => new GatheringBot()
});

builtins.push({
    name: 'EssMiner',
    description: 'Rune essence loop — Aubury teleport, one-click mine to a full pack, portal back, bank at Varrock East. Needs Rune Mysteries; uses your best pickaxe and buys the exact best usable tier from Nurmof when banked coins cover it',
    category: 'Mining',
    tags: ['varrock', 'mining', 'banking', 'afk'],
    settingsSchema: ESSMINER_SETTINGS,
    create: () => new EssMiner()
});

builtins.push({
    name: 'CoalTrucks',
    description: 'Mines coal at the Coal Trucks, buffers 120 in the trucks, then drains them into the Seers bank — needs Mining 30 and a pickaxe. No combat handling: the level-27 giant bats are aggressive below 55 combat.',
    category: 'Mining',
    tags: ['mining', 'coal', 'seers', 'banking'],
    create: () => new CoalTrucks()
});

builtins.push({
    name: 'RuneCrafter',
    description: 'AIO Runecrafting (Air/Earth/Fire). Solo banks its own essence and crafts at the altar; a Runner needs its own talisman and carries a full 26-essence load into the altar; the Mule Recipient camps next to the altar, never leaves, and crafts between deliveries.',
    category: 'Runecrafting',
    tags: ['runecrafting', 'banking', 'trade', 'runner', 'mule', 'afk'],
    settingsSchema: RUNECRAFTER_SETTINGS,
    create: () => new RuneCrafter()
});

builtins.push({
    name: 'JiveRC',
    description: 'Solo or master/runner crafting for Nature, Air, Cosmic and Law runes. Solo banks its own essence or unnotes Nature essence at Jiminua. Law uses Draynor bank and the direct Port Sarim ferry, banking equipment before boarding. Start Cosmic accounts in Zanaris or the cosmic altar.',
    category: 'Runecrafting',
    tags: ['runecrafting', 'nature', 'air', 'cosmic', 'law', 'solo', 'trade', 'master', 'runner', 'jive'],
    settingsSchema: JIVERC_SETTINGS,
    create: () => new JiveRC()
});

builtins.push({
    name: 'Fisher',
    description:
        'Fishes a chosen method at the spot that offers it; banks the catch, optionally cooks at a nearby range, or drops it. Change Cook mode to reveal fish filter, burnt policy, and (for bank-raw-then-cook) the N quantity. Optional Buy/repair buys missing gear from the nearest fishing shop (Harry at Catherby, Gerrant for feathers/fly rod) and can buy bait/feathers up to Bait qty.',
    category: 'Fishing',
    tags: ['gathering', 'drop', 'banking', 'cooking'],
    settingsSchema: {
        fishMethod: {
            type: 'string',
            default: FISHING_METHOD_OPTIONS[0],
            options: FISHING_METHOD_OPTIONS,
            label: 'Fishing method',
            help:
                'What to fish — picks the right spot (each spot offers a PAIR of ops) and the correct op of the two, e.g. small net (shrimp) vs big net (mackerel).'
        },
        baitQty: {
            type: 'number',
            default: 1000,
            min: 1,
            label: 'Bait / feathers qty',
            group: 'Tools',
            showIf: {
                key: 'fishMethod',
                anyOf: [
                    'Bait rod — sardine/herring',
                    'Fly fishing — trout/salmon',
                    'Bait rod — pike',
                    'Oily rod — lava eel'
                ]
            },
            help:
                'Shown when the method needs bait or feathers. Restock withdraws up to this many from the bank; with Buy/repair, buys up to this many from Harry (bait) or Gerrant (feathers) when bank+inv are short. No upper limit. Ignored for cage/net/harpoon methods.'
        },
        leashRadius: {
            type: 'number',
            default: 18,
            min: 2,
            max: 64,
            label: 'Leash radius (tiles)',
            help:
                'How far from the camp/start anchor to prefer fishing spots. Only Location Use Closest / Use Start Position / Use Custom Position use this as-is. Named camps floor to 64 (Fishing Guild / Catherby piers are huge). The bot still hunts past the leash when spots hop along the pier. Freeform locations do not mob-flee (expert / may-die).'
        },
        tickManip: {
            type: 'string',
            default: 'Off',
            options: tickManipUiOptions(FISH_TICK_MANIP_OPTIONS),
            label: 'Tick manip',
            group: 'Tick manip',
            help: TICK_MANIP_UNSHIPPED_HELP
        },
        threeTickFly: {
            type: 'boolean',
            default: false,
            label: '3-tick fly fishing (knife + shortbow)',
            group: 'Tick manip',
            help: 'Roll-anchored fly fishing: knife the log on the roll, Make-1 shortbow + Lure on the next tick, then roll again 3 ticks after the last roll. Needs a Knife and one Logs; power/drop mode is allowed.'
        },
        guildFeatherMinutes: {
            type: 'number',
            default: 0,
            min: 0,
            max: 120,
            label: 'Feather supply trip every (minutes)',
            showIf: { key: 'location', anyOf: ['Fishing Guild', 'Shilo Village'] },
            help: `In the Fishing Guild, buys Roachey's feathers with up to ${FEATHER_BUYOUT_GP.toLocaleString('en-US')}gp; a full shelf restocks in ${FEATHER_RESTOCK_MINUTES} minutes. In Shilo, banks the catch, buys Fernahei's feathers first, then affordable water vials from Obli, banks the vials and returns to fishing. 0 disables scheduled trips; running out of feathers still triggers a paced supply trip.`
        },
        location: {
            type: 'string',
            default: 'Auto',
            options: FISHING_LOCATION_OPTIONS,
            label: 'Location / full inventory',
            help:
                'Fishing camp + full-pack behaviour. Auto = snap to a camp in your map square, otherwise stay at your start tile. Use Closest = nearest camp by distance. Use Start Position = freeform around your start tile + nearest bank. Use Custom Position = freeform around the custom tile. Named camps pin pier + bank (and range for Catherby cook). Power-fish via Bank=false (always drop; cook is disabled). Legacy None also power-fishes.'
        },
        customLocation: GATHERING_SETTINGS.customLocation,
        bank: GATHERING_SETTINGS.bank,
        bankLocation: GATHERING_SETTINGS.bankLocation,
        cookMode: {
            type: 'string',
            default: 'Off',
            options: [...COOK_MODE_OPTIONS],
            label: 'Cook mode',
            group: 'Cooking',
            help:
                'More options appear below when you leave Off. Off = bank or drop raw only (see Location). Cook then bank = fish a full pack, cook it, bank cooked — reveals Fish to cook + Burnt fish. Bank raw then cook = fish+bank raw until the bank holds N of the cook filter, then withdraw/cook/bank — also reveals Bank N raw before cook + After cook cycle. Needs a Range near the bank (Catherby preset works well). Cook requires Location not None.'
        },
        cookFish: {
            type: 'string',
            default: 'All raw',
            options: [...COOK_FISH_OPTIONS],
            label: 'Fish to cook',
            group: 'Cooking',
            showIf: { key: 'cookMode', anyOf: ['Cook then bank', 'Bank raw then cook'] },
            help:
                'Shown when Cook mode is on. Which raw fish to cook; other raw species are banked as-is (e.g. cook Swordfish, bank Tuna raw). Choose Custom to reveal a free-text filter.'
        },
        cookFishCustom: {
            type: 'string',
            default: '',
            label: 'Custom cook filter',
            group: 'Cooking',
            showIf: { key: 'cookFish', anyOf: ['Custom'] },
            help:
                'Shown when Fish to cook is Custom. Contains-match against raw names, e.g. "swordfish" or "Raw tuna". Empty = all raw.'
        },
        burntPolicy: {
            type: 'string',
            default: 'Drop',
            options: [...BURNT_POLICY_OPTIONS],
            label: 'Burnt fish',
            group: 'Cooking',
            showIf: { key: 'cookMode', anyOf: ['Cook then bank', 'Bank raw then cook'] },
            help: 'Shown when Cook mode is on. Drop (default) or bank burnt fish after cooking.'
        },
        bankRawBeforeCook: {
            type: 'number',
            default: 56,
            min: 1,
            label: 'Bank N raw before cook',
            group: 'Cooking',
            showIf: { key: 'cookMode', anyOf: ['Bank raw then cook'] },
            help:
                'Shown only for Bank raw then cook. Live bank total of the cook-filter raw (after each deposit). When the bank holds ≥ N, withdraw a load and cook. Type any amount (no artificial max).'
        },
        afterCookCycle: {
            type: 'string',
            default: 'Stop',
            options: [...AFTER_COOK_OPTIONS],
            label: 'After cook cycle',
            group: 'Cooking',
            showIf: { key: 'cookMode', anyOf: ['Bank raw then cook'] },
            help:
                'Shown only for Bank raw then cook. Stop = end the script after one cook cycle of the accumulated batch. Continue = keep fishing/banking/cooking in increments of N.'
        },
        muleMode: GATHERING_SETTINGS.muleMode,
        mulePartner: GATHERING_SETTINGS.mulePartner,
        toolAcquire: TOOL_ACQUIRE_SETTING,
        forgetfulBank: FORGETFUL_BANK_SETTING,
        // Required so harness can set purgePackOnStart=false for cook seed packs.
        purgePackOnStart: GATHERING_SETTINGS.purgePackOnStart,
        packJunk: GATHERING_SETTINGS.packJunk,
        withdrawCoins: GATHERING_SETTINGS.withdrawCoins,
        bankTeleport: GATHERING_SETTINGS.bankTeleport,
        teleCasts: GATHERING_SETTINGS.teleCasts
    },
    create: () => new GatheringBot()
});

builtins.push({
    name: 'CookBot',
    description: 'Bank cook loop — withdraw raw fish, cook it one at a time on the range nearest the bank or on a fire you light outside, bank everything, repeat',
    category: 'Cooking',
    tags: ['cooking', 'banking', 'firemaking', 'afk'],
    settingsSchema: COOKBOT_SETTINGS,
    create: () => new CookBot()
});

builtins.push({
    name: 'BankFletcher',
    description: 'Bank-standing fletcher — keeps the knife (or bow string), Make-X logs into shafts/unstrung bows, or spam-string unstrung bows and attach arrows',
    category: 'Fletching',
    tags: ['fletching', 'banking', 'afk', 'bows', 'arrows', 'stringing'],
    settingsSchema: BANKFLETCHER_SETTINGS,
    create: () => new BankFletcher()
});

builtins.push({
    name: 'BankSorter',
    description: 'Walks to a bank and rewrites the slot order into categories, coins first and junk last, then stops. Optionally reports, and drops, quest items a finished quest no longer needs',
    category: 'Utility',
    tags: ['bank', 'sort', 'tidy', 'quest'],
    settingsSchema: BANKSORTER_SETTINGS,
    create: () => new BankSorter()
});

builtins.push({
    name: 'JiveCaskets',
    description: 'Opens ordinary loot caskets at the bank. Withdraws a full inventory, opens up to five caskets at a time, deposits all inventory items and repeats until the bank is out of caskets. Start at a bank. Clue and quest caskets are left banked.',
    category: 'Utility',
    tags: ['caskets', 'banking', 'loot', 'members'],
    create: () => new JiveCaskets()
});

builtins.push({
    name: 'DartFletcher',
    description: 'Spam-attaches feathers to stackable dart tips at the five-action-per-tick server ceiling; runs anywhere until either input stack is empty',
    category: 'Fletching',
    tags: ['fletching', 'darts', 'members', 'fast'],
    settingsSchema: DART_FLETCHER_SETTINGS,
    create: () => new DartFletcher()
});

builtins.push({
    name: 'RoguesPurse',
    description: 'Infinite Herblore grind at the fungus-covered cavern wall under the Karamja jungle — searches, identifies, and drops Rogues purse on the tick. Walks itself there; needs Herblore 3 and Jungle Potion past the point where Trufitus asks for the purse',
    category: 'Herblore',
    tags: ['herblore', 'karamja', 'members', 'afk'],
    create: () => new RoguesPurse()
});

builtins.push({
    name: 'HerbloreSecondaries',
    description:
        "Collects red spiders' eggs, snape grass, eye of newt, chocolate dust, white berries, toad's legs, blue dragon scales, or unicorn horn dust. Blue dragon scales use the Taverley Dungeon, a Dusty key, and a dragonfire shield. Carries food on dangerous routes and caps shop coins at 5k.",
    category: 'Herblore',
    tags: ['herblore', 'secondaries', 'banking', 'shopping', 'loot'],
    settingsSchema: HERBLORE_SECONDARIES_SETTINGS,
    create: () => new HerbloreSecondaries()
});

builtins.push({
    name: 'HerbCleaner',
    description:
        'Banks at the nearest bank, withdraws unidentified herbs, cleans (identifies) every one your Herblore level allows — lowest-level first — deposits the cleaned herbs, and repeats. Leave all herbs unchecked to clean everything you can; check specific herbs to restrict the run to a subset. Each bank cycle deposits everything from your pack, so start with nothing valuable carried',
    category: 'Herblore',
    tags: ['herblore', 'identify', 'clean', 'banking', 'members'],
    settingsSchema: HERB_CLEANER_SETTINGS,
    create: () => new HerbCleaner()
});

builtins.push({
    name: 'PotionMaker',
    description:
        'Brews up to 14 potions per bank trip. Select a herb and secondary from the dropdowns or enter their names with Custom.',
    category: 'Herblore',
    tags: ['herblore', 'potion', 'banking', 'members', 'afk'],
    settingsSchema: POTION_MAKER_SETTINGS,
    create: () => new PotionMaker()
});

builtins.push({
    name: 'BoneBurier',
    description: 'Bank-standing Prayer trainer — withdraws full loads of an exact bone name and buries them until the bank is empty',
    category: 'Prayer',
    tags: ['prayer', 'bones', 'banking', 'afk'],
    settingsSchema: BONE_BURIER_SETTINGS,
    create: () => new BoneBurier()
});

builtins.push({
    name: 'FlourCollector',
    description: 'Fills banked empty pots at Sinclair Mansion and banks the flour at Seers. Requires Murder Mystery started.',
    category: 'Cooking',
    tags: ['flour', 'supplies', 'banking', 'members'],
    create: () => new FlourCollector()
});

builtins.push({
    name: 'SmelterBot',
    description: 'Al Kharid smelter — withdraw ore, use it on the Furnace to smelt bars (all 8 bar types), bank, repeat',
    category: 'Smithing',
    tags: ['smithing', 'smelting', 'banking', 'afk'],
    settingsSchema: SMELTER_SETTINGS,
    create: () => new SmelterBot()
});

builtins.push({
    name: 'Superheater',
    description: 'Smelts bars with the Superheat Item spell instead of a furnace — withdraws ore, casts onto the primary ore, banks the bars, repeat',
    category: 'Smithing',
    tags: ['smithing', 'magic', 'superheat', 'banking'],
    settingsSchema: SUPERHEATER_SETTINGS,
    create: () => new Superheater()
});

builtins.push({
    name: 'Alcher',
    description: 'Alchemy loop — tick the items to alch and the bot drains them richest first, withdrawing each as notes and casting High or Low Level Alchemy (fire staff + nature runes) until the bank is out, then moving to the next',
    category: 'Magic',
    tags: ['magic', 'high alchemy', 'low alchemy', 'alchemy', 'banking', 'noted'],
    settingsSchema: ALCHER_SETTINGS,
    create: () => new Alcher()
});

builtins.push({
    name: 'SmithingBot',
    description: 'Varrock anvil smithing — withdraw bars + a hammer, make the chosen item at the anvil, bank the products, repeat',
    category: 'Smithing',
    tags: ['smithing', 'anvil', 'banking', 'afk'],
    settingsSchema: SMITHING_SETTINGS,
    create: () => new SmithingBot()
});

builtins.push({
    name: 'FlaxPicker',
    description: 'Seers flax field picker — pick flax until full, bank it at Seers, repeat',
    category: 'Crafting',
    tags: ['seers', 'gathering', 'banking', 'afk'],
    settingsSchema: FLAXPICKER_SETTINGS,
    create: () => new FlaxPicker()
});

builtins.push({
    name: 'FlaxSpinner',
    description: 'Seers spinner: withdraw flax for bow strings or wool for balls of wool, spin upstairs, bank the output, and repeat',
    category: 'Crafting',
    tags: ['seers', 'crafting', 'banking', 'afk'],
    settingsSchema: FLAXSPINNER_SETTINGS,
    create: () => new FlaxSpinner()
});

builtins.push({
    name: 'FlaxAIO',
    description: 'Seers flax all-in-one — pick flax at the field and/or spin it at the wheel into bow strings, banking between. Pick and Spin are both optional toggles (at least one must be on); with both on it picks, spins on the way back, and banks the bow strings',
    category: 'Crafting',
    tags: ['seers', 'crafting', 'gathering', 'banking', 'afk', 'flax', 'bow-strings'],
    settingsSchema: FLAXAIO_SETTINGS,
    create: () => new FlaxAIO()
});

builtins.push({
    name: 'GemCutter',
    description:
        'Banks at the nearest bank, withdraws uncut gems and a chisel, cuts every gem your Crafting level allows — lowest-level first — deposits the cut gems (and crushed gems), and repeats. Leave all gems unchecked to cut everything you can; check specific gems to restrict the run to a subset. Each bank cycle deposits everything from your pack, so start with nothing valuable carried',
    category: 'Crafting',
    tags: ['crafting', 'gems', 'banking', 'members'],
    settingsSchema: GEM_CUTTER_SETTINGS,
    create: () => new GemCutter()
});

builtins.push({
    name: 'GnomeCourse',
    description: 'Travels to and runs the Gnome Stronghold agility course',
    category: 'Agility',
    tags: ['course', 'gnome'],
    settingsSchema: AGILITY_SETTINGS,
    create: () => new AgilityBot()
});

builtins.push({
    name: 'WildyAgility',
    description: 'Runs the Wilderness Agility Course, eats while running, and on death banks (food-only) then returns — needs Agility 52 + carried food (start at the entrance)',
    category: 'Agility',
    tags: ['course', 'wilderness', 'food', 'death-recovery'],
    settingsSchema: WILDY_AGILITY_SETTINGS,
    create: () => new WildyAgility()
});

builtins.push({
    name: 'EdgevilleMonkeyBars',
    description: 'Edgeville dungeon monkey bars — restock via dungeon ladder or after death. NOT RECOMMENDED FOR 10HP ACCOUNTS.',
    category: 'Agility',
    tags: ['edgeville', 'dungeon', 'monkey-bars', 'wilderness', 'banking'],
    settingsSchema: EDGEVILLE_MONKEYBARS_SETTINGS,
    create: () => new EdgevilleMonkeyBars()
});

builtins.push({
    name: 'BrimhavenAgility',
    description:
        'Brimhaven Agility Arena — banks food+coins at Ardougne south, ships to Brimhaven, pays Cap\'n Izzy, tags ticket pillars on the level-optimal path, and trains on the nearest usable spikes or pressure pads between tags. Uses Ardougne teleport when food runs out, stocking return runes from the bank when unlocked. Optional steal restock (Thieving 20) takes cakes from the Baker\'s stall and coins from guards.',
    category: 'Agility',
    tags: ['brimhaven', 'arena', 'tickets', 'banking', 'food'],
    settingsSchema: BRIMHAVEN_AGILITY_SETTINGS,
    create: () => new BrimhavenAgility()
});

builtins.push({
    name: 'MuleCrafter',
    description: 'Crafter + mule runecrafting loop — meet at the altar temple or overworld ruins, and trade with any configured mule that is available. Crafter has the talisman; bankFill=false prevents all crafter bank visits and overrides Bank after trades but still trades with configured mules, while bankFill=true enables scheduled bank trips. Mule ferries essence and runes between the meeting point and bank.',
    category: 'Runecrafting',
    tags: ['runecrafting', 'trade', 'crafter', 'mule', 'falador', 'edgeville'],
    settingsSchema: MULECRAFTER_SETTINGS,
    create: () => new MuleCrafter()
});

builtins.push({
    name: 'MuleDepot',
    description: 'Shared-bank depot for a group of accounts, in two modes. Dump: every mule withdraws a shared item list and trades the lot to one supermule, which banks each delivery and keeps going. Supply: one supplier hands a fixed loadout to each account once, delivering over as many trades as the loadout needs, then stops; if the bank cannot supply a line, the rest is still delivered and the shortfall is named when it stops. Four roles off two settings — Dump/Mule, Dump/Supermule, Supply/Supplier, Supply/Client — and a designation from the wrong mode is refused at startup. Default bank Seers; both sides use the same one.',
    category: 'Utility',
    tags: ['trade', 'mule', 'banking', 'logistics', 'multi-account', 'depot'],
    settingsSchema: MULEDEPOT_SETTINGS,
    create: () => new MuleDepot()
});

builtins.push({
    name: 'MarketMaker',
    description: 'Player shop — stands at a bank, buys and sells the items in an order book, quotes in public chat ("buy 100 iron ore"), and declines any trade that does not match what it quoted',
    category: 'Money making',
    tags: ['trading', 'shop', 'bank', 'chat', 'afk'],
    settingsSchema: MARKET_MAKER_SETTINGS,
    create: () => new MarketMaker()
});

builtins.push({
    name: 'ClimbingBoots',
    description:
        'Falador West to Tenzing climbing-boot buyer. Withdraws exact gp so the last pair replaces the coin stack. Optional Falador teleport runes for the walk back. Needs Death Plateau complete.',
    category: 'Money making',
    tags: ['tenzing', 'climbing boots', 'burthorpe', 'falador', 'bank', 'teleport'],
    settingsSchema: CLIMBING_BOOTS_SETTINGS,
    create: () => new ClimbingBoots()
});

builtins.push({
    name: 'ShopBuyout',
    description: "Parks at ONE shop and buys it out repeatedly on a total gp budget — no routing. Defaults to Lundail's Mage Arena rune shop (banks via Gundai's dialog); get the bot to the shop yourself.",
    category: 'Money making',
    tags: ['wilderness', 'shopping', 'banking', 'runes', 'afk'],
    settingsSchema: SHOPBUYOUT_SETTINGS,
    create: () => new ShopBuyout()
});

builtins.push({
    name: 'ShopRunner',
    description: 'World shop-run supply loop — cycles shop clusters buying Herblore supplies, feathers, runes, and arrows/arrowtips, banking between clusters with capped gp withdrawals; skips shops until stock regenerates',
    category: 'Money making',
    tags: ['shopping', 'banking', 'worldwalker'],
    settingsSchema: SHOPRUNNER_SETTINGS,
    create: () => new ShopRunner()
});

builtins.push({
    name: 'ClueSolver',
    description: 'Solves the clue scroll or opens the casket in your pack. Wears the best available defensive armour on trails that allow it. Buys missing trail supplies at W1 Seers Market and returns to the original world. Orders 50 superantipoison flasks when out.',
    category: 'Treasure Trails',
    tags: ['clues', 'banking', 'utility'],
    settingsSchema: CLUESOLVER_SETTINGS,
    create: () => new ClueSolver()
});

builtins.push({
    name: 'WalkTo',
    description: 'Walks to a chosen destination and stops — Lumbridge, Varrock, Falador, Ardougne, Rellekka, Taverley (centre); Draynor, Al Kharid, Edgeville, Seers, Catherby, Yanille (bank); or a custom tile',
    category: 'Navigation',
    tags: ['navigation', 'utility', 'web-walk'],
    settingsSchema: WALKTO_SETTINGS,
    create: () => new WalkToBot()
});

builtins.push({
    name: 'DoorOpener',
    description: 'Walks to a chosen tile and opens the nearest shut door every tick',
    category: 'Navigation',
    tags: ['door', 'gate', 'utility', 'afk'],
    settingsSchema: DOOROPENER_SETTINGS,
    create: () => new DoorOpener()
});

builtins.push({
    name: 'TannerBot',
    description: 'Al Kharid tanning loop — banks hides, tans the full load in one click at the Tanner, and every Nth trip keeps a slot free to buy out Dommik\'s thread',
    category: 'Crafting',
    tags: ['alkharid', 'leather', 'dragonhide', 'banking', 'afk'],
    settingsSchema: TANNER_SETTINGS,
    create: () => new TannerBot()
});

builtins.push({
    name: 'HillGiant',
    description: 'Edgeville dungeon hill giants (Giant on rev 274, Hill Giant on NextGen 295) — enters through the public trapdoor and banks limpwurt roots and big bones at Edgeville',
    category: 'Combat',
    tags: ['combat', 'giants', 'edgeville', 'banking', 'looting'],
    settingsSchema: HILL_GIANT_SETTINGS,
    create: () => new HillGiant()
});

builtins.push({
    name: 'VialFiller',
    description: 'Falador vial-filling loop — banks empty vials, fills them one by one at the fountain, and can restock from Jatix in Taverley every Nth trip',
    category: 'Herblore',
    tags: ['falador', 'vials', 'water', 'banking', 'afk'],
    settingsSchema: VIAL_FILLER_SETTINGS,
    create: () => new VialFiller()
});

builtins.push({
    name: 'LeatherCrafter',
    description: 'Crafts the best leather item your Crafting level allows at the nearest bank. Buys missing thread from Dommik, Rommik, or the Fancy dress shop owner and returns to the same bank.',
    category: 'Crafting',
    tags: ['crafting', 'leather', 'dragonhide', 'banking', 'afk'],
    settingsSchema: CRAFTER_SETTINGS,
    create: () => new LeatherCrafter()
});

builtins.push({
    name: 'Firemaker',
    description: 'Banks logs and burns them along the longest clear lane next to the bank — Varrock east/west, Draynor or Seers',
    category: 'Firemaking',
    tags: ['firemaking', 'banking', 'varrock', 'draynor', 'seers', 'afk'],
    settingsSchema: FIREMAKER_SETTINGS,
    create: () => new Firemaker()
});

builtins.push({
    name: 'FlaxRunner',
    description: 'Two-player cooperative flax picking and spinning — Runner picks flax and delivers to Spinner; Spinner spins flax into bow strings and banks them',
    category: 'Crafting',
    tags: ['crafting', 'fletching', 'flax', 'bow-strings', 'trade', 'two-player', 'afk'],
    settingsSchema: FLAXRUNNER_SETTINGS,
    create: () => new FlaxRunner()
});

builtins.push({
    name: 'AutoGatherer',
    description: 'Gather and bank resources with available skills and equipment. Optionally sell surplus at Seers Market on World 1.',
    category: 'General',
    tags: ['gathering', 'supplies', 'banking', 'market'],
    settingsSchema: AUTO_GATHERER_SETTINGS,
    create: () => new AutoGatherer()
});

builtins.push({
    name: 'AccountLeveler',
    description: 'Randomly rotates between unfinished combat and skilling tasks up to level 70 and completes their supply and quest prerequisites. Optional Hard clue farming repeatedly hunts hellhounds, solves trails, and prepares supported quest and skill requirements while retaining the clue. Buys or gathers supplies and recovers from death. Wilderness training and clue steps follow the Wilderness setting.',
    category: 'General',
    tags: ['training', 'combat', 'skilling', 'quests', 'clues', 'banking', 'death-recovery'],
    settingsSchema: ACCOUNT_LEVELER_SETTINGS,
    create: () => new AccountLeveler()
});

builtins.push({
    name: 'WanderLooter',
    description: 'Wanders the overworld looting exact-name drops without fighting. Eats configured food, flees to the nearest bank when low on health without food, banks excess loot and food, and avoids tiles where it took damage.',
    category: 'Money making',
    tags: ['loot', 'wandering', 'banking', 'food', 'event', 'pumpkin'],
    settingsSchema: WANDER_LOOTER_SETTINGS,
    create: () => new WanderLooter()
});

builtins.push({
    name: 'ShadesOfMortton',
    description: 'Fiyr shades, magic pyres and silver chests with automatic key progression, temple repair and renewable supplies',
    category: 'Minigames',
    tags: ['shades', 'mortton', 'firemaking', 'prayer', 'self-supplying'],
    settingsSchema: SHADES_SETTINGS,
    create: () => new ShadesOfMortton()
});

builtins.push({
    name: 'MagicAxeHut',
    description: 'Narrow melee XP camp fighter: the Wilderness magic axe hut, the Taverley Dungeon magic axes or the Waterfall Dungeon fire giants. A two-batch timer-clear prayer cycle keeps Ultimate Strength, Incredible Reflexes and Protect from Melee up without spending prayer points, with super attack/strength upkeep, minimum-of-melee style, and a continuous weapon-speed attack loop.',
    category: 'Combat',
    tags: ['combat', 'melee', 'magic-axe', 'prayer-flick', 'xp'],
    settingsSchema: MAGIC_AXE_HUT_SETTINGS,
    create: () => new MagicAxeHut()
});

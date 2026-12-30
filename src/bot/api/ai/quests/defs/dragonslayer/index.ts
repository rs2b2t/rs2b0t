import { customStep as custom, talkTo, waitForJournal, waitStep } from '../../engine/questSteps.js';
import { findSceneTarget } from '../../exec/prompts.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { Game } from '../../../../game/Game.js';
import { foodForms } from '../../../../combat/food.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Skills } from '../../../../skills/Skills.js';
import { Locs } from '../../../../locs/Locs.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { DirectNavigator } from '../../../../../event/webwalk/DirectNavigator.js';
import Tile from '../../../../../geometry/Tile.js';
import { spilloverStep } from '../../engine/provisioning.js';
import { bankedId, cachedBankId, heldId, wornId } from '../../engine/snapshotItems.js';
import { hasFlag } from '../../engine/types.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { questRecord } from '../../data/quests.js';
import { FOOD_FLOAT, QUEST_FOOD_ITEMS, QuestFood, carriedRations, questFoodNames, rationLoadout } from '../../food.js';
import { questPickaxe } from '../../pickaxe.js';
import { bestEscapeJewellery } from '../../fight/escape.js';
import { WalkOut } from '../../exec/walkout.js';
import { foodHealAmount } from '../../../../combat/food.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { steelBarsForNails } from '../../nails.js';
import { afterDialogueAction, gotoNpc, openDialogue, talkStrict, talkThrough, type NpcStop } from '../../exec/primitives.js';
import { DS_ID, DS_ITEM, DS_LOC, DS_NPC, SHIP_PRICE, SHIP_REPAIR, WORMBRAIN_PRICE } from './areas.js';
import { DRAGON_STAGE, describeJournal, journalRead, readDragonProgress } from './journal.js';
import { MazeRun, heldById, inMaze, leaveMaze, lootChest, mazeSceneLoaded } from './maze.js';
import { SUPPLY_GATHERS, SUPPLY_TOOLS, atPlankSpawns, smithNails } from './supplies.js';
import { demonRunes } from './demon.js';
import { nearestPlace, shortestRoad, type ErrandRoad, type Place } from './road.js';
import { grabFromWormbrain } from './wormbrain.js';

const GUILDMASTER: NpcStop = {
    npc: 'Guild master', anchor: DS_NPC.GUILDMASTER.translate(0, -1), leash: 8,
    prefer: ['Do you know where I could get a Rune Plate mail body?']
};
/** Only the walk; talkOziach picks the questions. */
const OZIACH: NpcStop = { npc: 'Oziach', anchor: DS_NPC.OZIACH, leash: 6, prefer: [] };

const DUKE: NpcStop = {
    npc: 'Duke Horacio', anchor: DS_NPC.DUKE, leash: 6,
    prefer: ["I seek a shield that will protect me from the dragon's breath."]
};
const ORACLE: NpcStop = {
    npc: 'Oracle', anchor: DS_NPC.ORACLE, leash: 6,
    prefer: ['I seek a piece of the map to the island of Crandor.']
};
const KLARENSE: NpcStop = {
    npc: 'Klarense', anchor: DS_NPC.KLARENSE, leash: 6,
    prefer: ["I don't suppose I could buy it?", 'Yep, sounds good.']
};
/** Hires Ned. He only takes the map on a second visit, once the hull is patched. */
const NED_HIRE: NpcStop = {
    npc: 'Ned', anchor: DS_NPC.NED, leash: 6,
    prefer: [
        "You're a sailor? Could you take me to the island of Crandor?",
        'So are you going to take me to Crandor Island now then?'
    ]
};
const NED_ABOARD: NpcStop = {
    npc: 'Ned', anchor: DS_NPC.NED_ABOARD, leash: 8,
    prefer: ['Yep lets go!']
};
/** Hires Ned for a second voyage, once the first has sailed. */
const NED_AGAIN: NpcStop = {
    npc: 'Ned', anchor: DS_NPC.NED, leash: 6,
    prefer: ['Can you take me to Crandor again?']
};

const ORACLE_DOOR_ITEMS = [DS_ID.MIND_BOMB, DS_ID.UNFIRED_BOWL, DS_ID.LOBSTER_POT, DS_ID.SILK];

// Why: oziach.rs2 lines 100/107/124/131/138 each move the quest on: the rune-plate chain sets %dragonquest = spoken_to_oziach, the first piece hands over melzarkey, the second sets %dragon_oracle, the third %dragon_goblin, the shield %dragon_shield.
// Why: none of those varps are client-readable and the journal can't be read with a dialogue open, so goals are judged on what he says, which is distinct per branch.
// Why: tracking clicked options looped, since his menus re-offer answered questions and the first and second map piece swap places.
const OZIACH_OPENING: readonly string[] = [
    'Can you sell me some Rune plate mail?',
    "The guildmaster of the Champions' Guild told me.",
    'So how am I meant to prove that?',
    'A dragon, that sounds like fun!',
    'And will I need anything to defeat this dragon?'
];

const FIND_DRAGON = 'So where can I find this dragon?';
const FAREWELL = "Ok I'll try and get everything together.";

interface OziachGoal {
    readonly ask: string;
    /** A phrase only this branch's reply contains. */
    readonly heard: string;
}

export const OZIACH_GOALS: readonly OziachGoal[] = [
    { ask: 'Where is the first piece of the map?', heard: "melzar's maze" },
    { ask: 'Where is the second piece of the map?', heard: 'oracle on the ice mountain' },
    { ask: 'Where is the third piece of the map?', heard: 'goblins from the goblin village' },
    { ask: 'Where can I get an antidragon shield?', heard: 'duke of lumbridge castle' }
];

const flatten = (lines: string[]): string =>
    lines.join(' ').replace(/@[a-z0-9]{3}@/gi, ' ').replace(/[|\s]+/g, ' ').trim().toLowerCase();

const optionFor = (options: string[], want: string): string | undefined =>
    options.find(o => o.toLowerCase().includes(want.toLowerCase()));

/** Drives Oziach until every goal has been answered, then leaves. */
export async function talkOziach(log: (m: string) => void): Promise<boolean> {
    if (!(await gotoNpc(OZIACH, [], log))) {
        return false;
    }
    if (!(await openDialogue(OZIACH.npc, log))) {
        return false;
    }
    const answered = new Set<string>();
    for (let i = 0; i < 200; i++) {
        if (EventSignal.pending()) {
            return false;
        }
        const options = ChatDialog.options();
        if (options.length === 0 && ChatDialog.isOpen()) {
            const said = flatten(ChatDialog.texts());
            for (const goal of OZIACH_GOALS) {
                if (said.includes(goal.heard) && !answered.has(goal.ask)) {
                    answered.add(goal.ask);
                    log(`Oziach answered: ${goal.ask}`);
                }
            }
        }
        if (ChatDialog.canContinue()) {
            await afterDialogueAction(await ChatDialog.continue(), 1);
            continue;
        }
        if (options.length > 0) {
            const outstanding = OZIACH_GOALS.filter(g => !answered.has(g.ask));
            const pick =
                OZIACH_OPENING.map(o => optionFor(options, o)).find(o => o !== undefined)
                ?? outstanding.map(g => optionFor(options, g.ask)).find(o => o !== undefined)
                ?? (outstanding.length > 0 ? optionFor(options, FIND_DRAGON) : undefined)
                ?? optionFor(options, FAREWELL);
            if (!pick) {
                log(`nothing useful in [${options.join(' | ')}]`);
                return false;
            }
            await afterDialogueAction(await ChatDialog.chooseOption(pick), 2);
            continue;
        }
        if (!ChatDialog.isOpen()) {
            break;
        }
        await Execution.delayTicks(1);
    }
    // decide() re-runs this step until the journal agrees, so a partial pass costs one more conversation.
    return answered.size === OZIACH_GOALS.length;
}

export async function unlockDragonShield(log: (m: string) => void): Promise<boolean> {
    const status = Quests.status('Dragon Slayer');
    if (status === 'notStarted') {
        const points = dragonslayer.record.requirements.minQuestPoints ?? 0;
        if (Quests.points() < points) {
            log(`Need ${points} quest points to unlock the Dragonfire shield.`);
            return false;
        }
        if (!await gotoNpc(GUILDMASTER, [], log) || !await talkStrict(GUILDMASTER.npc, GUILDMASTER.prefer, log)) return false;
        return talkOziach(log);
    }
    if (status !== 'inProgress') return true;
    const progress = await readDragonProgress();
    if (!progress || journalRead.cached) return true;
    if (progress.stage === DRAGON_STAGE.SPOKEN_GUILDMASTER
        || (progress.stage === DRAGON_STAGE.SPOKEN_OZIACH && hasFlag(progress, 'needs-briefing'))) {
        return talkOziach(log);
    }
    return true;
}

const walk = (to: Tile, log: (m: string) => void, radius = 2): Promise<boolean> =>
    Traversal.walkResilient(to, { radius, attempts: 3, timeoutMs: 180_000, log });

const maze = new MazeRun();

/** Wormbrain is caged: the talk is an ap-op, taken from outside through the bars. */
async function buyMapFromWormbrain(log: (m: string) => void): Promise<boolean> {
    if (heldById(DS_ID.MAP_WORMBRAIN)) {
        return true;
    }
    if (Inventory.count('Coins') < WORMBRAIN_PRICE) {
        log(`Wormbrain wants ${WORMBRAIN_PRICE} coins and the pack is short`);
        return false;
    }
    if (!(await walk(DS_NPC.WORMBRAIN_STAND, log, 1))) {
        return false;
    }
    // gotoNpc would try to stand next to him; the bars block that, and the server answers the click from 3 tiles out on line of sight.
    const ok = await talkThrough('Wormbrain', [
        "I believe you've got a piece of map that I need.",
        'I suppose I could pay you for the map piece',
        'Alright then, 10,000 it is.'
    ], log);
    if (!ok) {
        return false;
    }
    return Execution.delayUntil(() => heldById(DS_ID.MAP_WORMBRAIN), 6000);
}

/** Open the magic door (both ways). Stand west to enter, east to leave (#379). */
async function openOracleMagicDoor(log: (m: string) => void, wantEast: boolean): Promise<boolean> {
    if (!(await mazeSceneLoaded())) {
        return false;
    }
    const stand = wantEast ? DS_LOC.ORACLE_DOOR_STAND : new Tile(3051, 9840, 0);
    // Enter from west stand; leave from east of the door tile.
    const leaveStand = new Tile(3052, 9840, 0);
    if (!(await walk(wantEast ? stand : leaveStand, log, 0))) {
        return false;
    }
    const door = Locs.query().name('Door').where(l => {
        const t = l.tile();
        return t.x === DS_LOC.ORACLE_DOOR.x && t.z === DS_LOC.ORACLE_DOOR.z;
    }).first();
    if (!door) {
        log('the magic door is not in the scene yet');
        return false;
    }
    log(wantEast ? 'opening the magic door with the four charms' : 'opening the magic door to leave the oracle chest room');
    if (!(await door.interact('Open'))) {
        return false;
    }
    return Execution.delayUntil(() => {
        const t = Game.tile();
        if (!t || t.z < 9800) {
            return false;
        }
        return wantEast ? t.x >= 3051 : t.x < 3051;
    }, 8000);
}

/** The chest room east of the magic door; the door is the only way in or out. */
const inOracleChestRoom = (t: { x: number; z: number; level: number } | null | undefined): boolean =>
    !!t && t.level === 0 && t.x >= 3051 && t.x <= 3060 && t.z >= 9836 && t.z <= 9845;

/** The Oracle's door eats a mind bomb, unfired bowl, lobster pot and silk. */
async function oracleChest(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    const pastDoor = inOracleChestRoom(here);
    // #379: after the piece is looted, the room has no nav edge out, open the
    // door west and only then return true so coinsShort/bank can run.
    if (heldById(DS_ID.MAP_ORACLE)) {
        if (pastDoor) {
            log('map piece in hand — leaving the oracle chest room');
            return openOracleMagicDoor(log, false);
        }
        return true;
    }
    if (!pastDoor) {
        if (!(await walk(DS_LOC.ORACLE_DOOR_STAND, log, 0))) {
            return false;
        }
        // Once you've been through, the door opens for nothing, so try it even with a charm missing.
        if (!ORACLE_DOOR_ITEMS.every(id => Inventory.countById(id) > 0)) {
            log('not carrying all four charms — the door may already be open to me');
        }
        return openOracleMagicDoor(log, true);
    }
    if (!(await walk(DS_LOC.ORACLE_CHEST_STAND, log, 1)) || !(await mazeSceneLoaded())) {
        return false;
    }
    if (!(await lootChest(DS_ID.MAP_ORACLE, log))) {
        return false;
    }
    // Walk out now so the next decide (coins / Wormbrain) isn't planned from inside a sealed room.
    log('looted oracle map piece — leaving through the magic door');
    return openOracleMagicDoor(log, false);
}

async function combineMap(log: (m: string) => void): Promise<boolean> {
    const first = Inventory.items().find(i => i.id === DS_ID.MAP_MELZAR);
    const second = Inventory.items().find(i => i.id === DS_ID.MAP_WORMBRAIN);
    if (!first || !second) {
        return false;
    }
    log('joining the three map pieces');
    if (!(await first.useOn(second))) {
        return false;
    }
    return Execution.delayUntil(() => heldById(DS_ID.MAP), 8000);
}

/** True while below decks on the Lady Lumbridge, at any of its three holds. */
const inShipHold = (t: { x: number; z: number } | null | undefined): boolean =>
    !!t && t.x >= 3040 && t.x <= 3055 && t.z >= 9630 && t.z <= 9650;

// Why: gangplank and ladder are scripted teleports off the nav graph, and the gangplank only reaches the deck, so boarding falls through to the ladder.

/** Board the ship and drop into the hold. */
async function goBelowDecks(log: (m: string) => void, boarded = false): Promise<boolean> {
    const here = Game.tile();
    if (inShipHold(here)) {
        return true;
    }
    if (onDeck(here)) {
        const ladder = Locs.query().name('Ladder').action('Climb-down').within(6).nearest();
        if (!ladder) {
            log('no ladder down on deck yet');
            return false;
        }
        log('climbing down into the hold');
        if (!(await ladder.interact('Climb-down'))) {
            return false;
        }
        return Execution.delayUntil(() => inShipHold(Game.tile()), 8000);
    }
    if (boarded) {
        return false;
    }
    if (!(await walk(DS_LOC.GANGPLANK_STAND, log, 0)) || !(await mazeSceneLoaded())) {
        return false;
    }
    const plank = Locs.query().name('Gangplank').action('Cross').within(5).nearest();
    if (!plank) {
        log('no gangplank beside the dock');
        return false;
    }
    log('boarding the Lady Lumbridge');
    if (!(await plank.interact('Cross'))) {
        return false;
    }
    if (!(await Execution.delayUntil(() => onDeck(Game.tile()), 8000))) {
        return false;
    }
    await mazeSceneLoaded();
    return goBelowDecks(log, true);
}

/** Three planks, four nails each, driven in with a hammer. */
async function repairShip(log: (m: string) => void): Promise<boolean> {
    if (!(await goBelowDecks(log))) {
        return false;
    }
    await mazeSceneLoaded();
    const findHole = () => Locs.query().name('Hole').within(8).nearest();
    // Why: locs read blank for about a tick after the teleport into the hold, and nothing on the ship is walkable, so wait the snapshot out.
    const hole = await findSceneTarget(findHole);
    const plank = Inventory.items().find(i => i.id === DS_ID.PLANK);
    if (!hole) {
        log('no hole in the hold yet');
        return false;
    }
    if (!plank) {
        log('out of planks with the hull still open');
        return false;
    }
    const before = Inventory.countById(DS_ID.PLANK);
    log('patching a hole in the hull');
    if (!(await plank.useOn(hole))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.countById(DS_ID.PLANK) < before, 10_000);
}

/** Ned waits on the top deck once he has the map; the hold ladder now goes there. */
async function boardForCrandor(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here && here.level >= 3) {
        return true;
    }
    return goBelowDecks(log);
}

const onDeck = (t: { x: number; z: number; level: number } | null | undefined): boolean =>
    !!t && t.level >= 1 && t.x >= 3044 && t.x <= 3052 && t.z >= 3204 && t.z <= 3212;

/** Anywhere aboard the Lady Lumbridge, deck or hold. */
const aboard = (t: { x: number; z: number; level: number } | null | undefined): boolean =>
    onDeck(t) || inShipHold(t);

/** Every leg that starts ashore walks off first; the gangplank and ladders are scripted teleports off the nav graph. */
async function leaveShip(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (!aboard(here)) {
        return true;
    }
    if (inShipHold(here)) {
        const ladder = Locs.query().name('Ladder').action('Climb-up').within(6).nearest();
        if (!ladder) {
            log('no ladder up out of the hold');
            return false;
        }
        log('climbing out of the hold');
        if (!(await ladder.interact('Climb-up'))) {
            return false;
        }
        return Execution.delayUntil(() => onDeck(Game.tile()), 8000);
    }
    const plank = Locs.query().name('Gangplank').action('Cross').within(6).nearest();
    if (!plank) {
        log('no gangplank off the deck');
        return false;
    }
    log('going ashore');
    if (!(await plank.interact('Cross'))) {
        return false;
    }
    return Execution.delayUntil(() => !aboard(Game.tile()), 8000);
}

const inElvargLair = (t: { x: number; z: number } | null | undefined): boolean =>
    !!t && t.x >= 2847 && t.x <= 2863 && t.z >= 9628 && t.z <= 9646;

/** Crandor's dungeon, from the secret wall in the south to the lair. */
const inCrandorDungeon = (t: { x: number; z: number } | null | undefined): boolean =>
    !!t && t.x >= 2810 && t.x <= 2880 && t.z >= 9600 && t.z <= 9670;

// Why: the north shore runs past z 3300 (a skeleton spawns at 2834,3305), and a box ending there sent an account standing at 2827,3301 off to the Karamja wall.

/** The island itself. Ned lands the ship on (2851,3235); the rock opening is here. */
export const onCrandorSurface = (t: { x: number; z: number } | null | undefined): boolean =>
    !!t && t.x >= 2810 && t.x <= 2880 && t.z >= 3225 && t.z <= 3320;

const onCrandor = (t: { x: number; z: number } | null | undefined): boolean =>
    inCrandorDungeon(t) || onCrandorSurface(t);

/** Set once the wall has been through-and-back, in case the journal read lags. */
let shortcutOpened = false;

/** Set once Ned has agreed to a second voyage; nothing the client reads shows %dragon_ned_hired. */
let nedRehired = false;

// Why: one loc on the Crandor row serves both directions, matched by tile since every other wall down here is called "Wall" too.

/** Click the secret wall, from whichever side the bot is standing on. */
async function openWall(log: (m: string) => void): Promise<boolean> {
    const at = DS_LOC.CRANDOR_SECRET_DOOR;
    const leaf = Locs.query().name('Wall').action('Open').where(l => {
        const t = l.tile();
        return t.x === at.x && t.z === at.z && t.level === at.level;
    }).first();
    if (!leaf) {
        log('the secret wall is not in the scene');
        return false;
    }
    return leaf.interact('Open');
}

// Why: $entering is false from this row, so the server teleports you onto the wall's own tile.

/** Cross back into Crandor from the Karamja side. */
async function crossSecretWall(log: (m: string) => void): Promise<boolean> {
    if (!(await walk(DS_LOC.SECRET_WALL_KARAMJA_STAND, log, 0)) || !(await mazeSceneLoaded())) {
        return false;
    }
    log('back through the secret wall into Crandor');
    if (!(await openWall(log))) {
        return false;
    }
    if (await Execution.delayUntil(() => inCrandorDungeon(Game.tile()), 8000)) {
        return true;
    }
    // From this side it answers "nothing interesting happens" until %dragon_wall is set, and only the Crandor side can set it.
    log('the wall will not open from Karamja — it was never opened from Crandor, and there is no other way back in');
    return false;
}

// Why: the rock opening, pot hole and wall are scripted teleports off the nav graph, so each leg is one walk plus one interaction.

/** Every way into Crandor's dungeon, by where the bot is standing. */
async function descendCrandor(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (!here) {
        return false;
    }
    if (inCrandorDungeon(here)) {
        return true;
    }
    if (onCrandorSurface(here)) {
        if (!(await walk(DS_LOC.CRANDOR_ROCK, log, 1)) || !(await mazeSceneLoaded())) {
            return false;
        }
        const opening = Locs.query().name('Rock opening').action('Climb-down').within(5).nearest();
        if (!opening) {
            log('no rock opening in reach');
            return false;
        }
        log('climbing down into Crandor');
        if (!(await opening.interact('Climb-down'))) {
            return false;
        }
        if (!(await Execution.delayUntil(() => (Game.tile()?.z ?? 0) >= 9000, 8000))) {
            return false;
        }
        return mazeSceneLoaded();
    }
    // Why: from anywhere else, including the Lumbridge respawn, the ship has crash-landed, so the wall is the only way in; the volcano pot hole and rope are on the nav graph.
    return crossSecretWall(log);
}

// Why: a death against Elvarg with the wall still shut strands the quest, since the ship crash-lands and the island has no boat.
// Why: the wall spawns angle 3 (m44_150.jm2), so check_axis_locactive reads "entering" as z == 9600, the Crandor row; from Karamja it answers "nothing interesting happens" until %dragon_wall is set.
// Why: opening it teleports you through, so coming back is half of this leg.

/** Open the Karamja wall from the Crandor side and come straight back. */
async function unlockShortcut(log: (m: string) => void): Promise<boolean> {
    const wall = DS_LOC.CRANDOR_SECRET_DOOR;
    const here = Game.tile();
    // Why: the sail that landed us here cleared %dragon_ned_hired (dragonslayer_ned.rs2), so a later voyage hires him again.
    nedRehired = false;
    // Already through: walking back proves the shortcut is open, and it's the same walk a death makes later.
    if (here && here.z >= 9000 && !inCrandorDungeon(here)) {
        shortcutOpened = await crossSecretWall(log);
        return shortcutOpened;
    }
    if (!(await descendCrandor(log))) {
        return false;
    }
    if (!(await walk(wall, log, 0)) || !(await mazeSceneLoaded())) {
        return false;
    }
    log('opening the secret wall so there is a way back in');
    if (!(await openWall(log))) {
        return false;
    }
    // Landing on the Karamja row proves %dragon_wall took. The next pass walks back in.
    // Why: noted here too, so a lagging journal read cannot send the bot from the Karamja row back to the ship.
    if (await Execution.delayUntil(() => (Game.tile()?.z ?? 9999) < wall.z, 8000)) {
        shortcutOpened = true;
    }
    return false;
}

/** The lair gate is locked until the ship has sailed and isn't on the nav graph. */
async function reachElvarg(log: (m: string) => void): Promise<boolean> {
    if (inElvargLair(Game.tile())) {
        return true;
    }
    if (!(await descendCrandor(log))) {
        return false;
    }
    if (!(await walk(DS_LOC.ELVARG_GATE_STAND, log, 0)) || !(await mazeSceneLoaded())) {
        return false;
    }
    const gate = Locs.query().name('Gate').action('Open').within(4).nearest();
    if (!gate) {
        log('no gate into the lair in reach');
        return false;
    }
    log('opening the lair gate');
    if (!(await gate.interact('Open'))) {
        return false;
    }
    return Execution.delayUntil(() => inElvargLair(Game.tile()), 8000);
}

async function killElvarg(log: (m: string) => void): Promise<boolean> {
    // Her breath maxes 70 without the shield and 10 with it worn.
    if (!Equipment.contains(DS_ITEM.SHIELD)) {
        if (!Inventory.contains(DS_ITEM.SHIELD)) {
            log('no anti-dragonbreath shield — she will burn straight through');
            return false;
        }
        log('wearing the shield before going in');
        await Equipment.equip(DS_ITEM.SHIELD);
        return false;
    }
    if (!(await reachElvarg(log))) {
        return false;
    }
    if (Game.inCombat()) {
        await Execution.delayTicks(2);
        return false;
    }
    const find = () => Npcs.query().name('Elvarg').action('Attack').within(16).nearest();
    const elvarg = await findSceneTarget(find, 3);
    if (!elvarg) {
        log('no Elvarg in the lair yet');
        return false;
    }
    const from = Game.tile();
    log('attacking Elvarg');
    if (!(await elvarg.interact('Attack'))) {
        return false;
    }
    if (await Execution.delayUntil(() => Game.inCombat() || !elvarg.valid() || EventSignal.pending(), 4000)) return false;
    const gates = [DS_LOC.ELVARG_GATE, DS_LOC.ELVARG_GATE_INSIDE];
    if (!from || !gates.some(gate => gate.equals(from) || gate.translate(1, 0).equals(from))) return false;
    const here = Game.tile();
    if (!here || !Tile.from(from).equals(here)) return false;
    const target = find();
    if (!target || target.index !== elvarg.index || target.targetsAnotherPlayer() || EventSignal.pending()) return false;
    const centre = target.networkTile();
    const stand = centre.translate(-Math.floor(target.size / 2) - 1, 0);
    if (stand.x <= here.x) return false;
    for (const spot of [stand, stand.translate(0, -1), stand.translate(0, 1)]) {
        const current = Game.tile();
        const live = find();
        if (!current || !Tile.from(here).equals(current) || Game.inCombat() || EventSignal.pending()
            || !live || live.index !== target.index || live.targetsAnotherPlayer() || !live.networkTile().equals(centre)) break;
        if (inElvargLair(spot) && await DirectNavigator.walk(spot)) await Execution.delayTicks(2);
    }
    return false;
}

// Why: Crandor has no bank and no boat after the kill, so the wall is the way home.
// Why: both gate leaves are angle 0, so check_axis_locactive reads the lair's own column as "entering" and the lock only guards the way in.


/** Eats while no bite is wasted. */
async function eatUp(log: (m: string) => void): Promise<void> {
    const foods = questFoodNames(DRAGON_FOODS);
    while (!EventSignal.pending()) {
        const hp = Skills.effective('hitpoints');
        const food = Inventory.items().find(i => i.name !== null && foods.includes(i.name) && hp + foodHealAmount(i.name) <= Skills.level('hitpoints'));
        if (!food) {
            return;
        }
        log(`eating ${food.name} at ${hp} hitpoints before the walk past the lesser demons`);
        if (!(await food.interact('Eat')) || !(await Execution.delayUntil(() => Skills.effective('hitpoints') > hp, 3000))) {
            return;
        }
    }
}

// Why: her death sets the account down outside her gate with what the fight left of its food, and aggressive lesser demons stand on the way to the wall.
// Why: only a finished quest goes by teleport; before that the wall is walked, as opening it from this side is what lets the account back in.

/** Get off the island once Elvarg is dead. */
async function leaveCrandorLeg(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (!here || !onCrandor(here)) {
        return true;
    }
    if (Quests.status('Dragon Slayer') === 'complete') {
        await Modals.closeIfOpen();
        if (await WalkOut.teleportOut(here, null, log)) {
            return true;
        }
        await eatUp(log);
    }
    if (inElvargLair(here)) {
        if (!(await walk(DS_LOC.ELVARG_GATE_INSIDE, log, 0)) || !(await mazeSceneLoaded())) {
            return false;
        }
        const gate = Locs.query().name('Gate').action('Open').within(4).nearest();
        if (!gate) {
            log('no gate out of the lair');
            return false;
        }
        log('letting myself out of the lair');
        if (!(await gate.interact('Open'))) {
            return false;
        }
        return Execution.delayUntil(() => !inElvargLair(Game.tile()), 8000);
    }
    if (onCrandorSurface(here)) {
        return descendCrandor(log);
    }
    if (!(await walk(DS_LOC.CRANDOR_SECRET_DOOR, log, 0)) || !(await mazeSceneLoaded())) {
        return false;
    }
    log('leaving Crandor through the secret wall');
    if (!(await openWall(log))) {
        return false;
    }
    return Execution.delayUntil(() => !onCrandor(Game.tile()), 8000);
}

async function leaveCrandor(log: (m: string) => void): Promise<boolean> {
    for (let leg = 0; leg < 2 && onCrandor(Game.tile()); leg++) {
        if (EventSignal.pending() || !(await leaveCrandorLeg(log))) return false;
    }
    const here = Game.tile();
    return !!here && !onCrandor(here) && !EventSignal.pending();
}

/** Ask Ned in Draynor for a second voyage; true once he agreed. */
async function rehireNed(log: (m: string) => void): Promise<boolean> {
    if (!(await gotoNpc(NED_AGAIN, [], log))) {
        return false;
    }
    // Why: talkStrict fails on a menu without the voyage option, so true means "Can you take me to Crandor again?" was picked.
    nedRehired = await talkStrict(NED_AGAIN.npc, NED_AGAIN.prefer, log);
    return nedRehired;
}

// Why: lady_lumbridge.rs2 dragonshipladdertop leads to Ned's deck (level 3) only with the hull patched and Ned hired, and to the mended hold (level 2) otherwise.

/** Down the deck ladder to Ned; landing in a hold instead means he is not hired. */
async function climbToNedDeck(log: (m: string) => void): Promise<boolean> {
    let here = Game.tile();
    if (here && here.level >= 3) {
        return true;
    }
    if (inShipHold(here)) {
        // From the hold, leaveShip only climbs the ladder up to the deck.
        if (!(await leaveShip(log))) {
            return false;
        }
    }
    if (!(await goBelowDecks(log))) {
        return false;
    }
    here = Game.tile();
    if (!here || here.level < 3) {
        log('the ladder led to the hold, not to Ned: he is not hired for this voyage');
        nedRehired = false;
        return false;
    }
    return true;
}

/** One leg of the second voyage to Crandor. */
export type SailAgainLeg = 'sail' | 'patch' | 'hull' | 'ashore' | 'rehire' | 'ned-deck';

// Why: the first voyage sets %dragonquestvar back to 0 (dragonslayer_ned.rs2), so the hull wants patching again, and the journal's "repaired" line tracks it.

/**
 * The next leg of a second voyage, for stage 9 off Crandor with the secret wall still shut.
 * `patched` is the journal's repaired-hull line, `kitHeld` whether the pack holds planks, nails and hammer, `rehired` whether Ned agreed again.
 */
export function sailAgainLeg(
    tile: { x: number; z: number; level: number },
    patched: boolean,
    kitHeld: boolean,
    rehired: boolean
): SailAgainLeg {
    if (aboard(tile)) {
        if (tile.level >= 3) return 'sail';
        if (!patched) return kitHeld ? 'patch' : 'ashore';
        return rehired ? 'ned-deck' : 'ashore';
    }
    if (!rehired) return 'rehire';
    if (!patched) return kitHeld ? 'patch' : 'hull';
    return 'ned-deck';
}

// Why: crandor.rs2 opens the Karamja side of the wall only once %dragon_wall is set from Crandor, so without it the ship is the only way back.

/** The step for the second voyage. */
function sailAgain(snap: QuestSnapshot, tile: { x: number; z: number; level: number }): QuestStep {
    const errand = hullErrand(snap);
    const leg = sailAgainLeg(tile, hasFlag(snap.progress, 'ship-repaired'), errand === null, nedRehired);
    // Crandor is one-way, so the shield and food go aboard with the bot.
    if (!aboard(tile) && (leg === 'patch' || leg === 'ned-deck')) {
        const gear = gearUp(snap);
        if (gear) {
            return gear;
        }
    }
    switch (leg) {
        case 'sail':
            return talkTo(NED_ABOARD);
        case 'patch':
            return custom('patch the Lady Lumbridge again: the voyage opened the hull', repairShip);
        case 'hull':
            return errand ?? custom('patch the Lady Lumbridge again: the voyage opened the hull', repairShip);
        case 'ashore':
            return custom('go ashore', leaveShip);
        case 'rehire':
            return custom('hire Ned again: the secret wall opens only from Crandor', rehireNed);
        case 'ned-deck':
            return custom("down to Ned's deck for Crandor again", climbToNedDeck);
    }
}

/** Where an item is, for logs that have to explain a decision. */
function where(snap: QuestSnapshot, id: number): 'carried' | 'worn' | 'banked' | 'nowhere' {
    if (heldId(snap, id) > 0) return 'carried';
    if (wornId(snap, id)) return 'worn';
    if (cachedBankId(snap, id) > 0) return 'banked';
    return 'nowhere';
}

/** Inventory, worn or bank. The quest is resumable from any of the three. */
function anywhere(snap: QuestSnapshot, id: number): boolean {
    return heldId(snap, id) > 0
        || cachedBankId(snap, id) > 0
        || wornId(snap, id);
}

const MAP_PIECES = [DS_ID.MAP_MELZAR, DS_ID.MAP_WORMBRAIN, DS_ID.MAP_ORACLE];

// Why: Wormbrain's 10k and Klarense's 2k must be in the pack before the dialogue opens; fetching them per leg lets the record ask for a single coin.

/** A step that fetches the coins one leg is about to spend, or null. */
function coinsShort(snap: QuestSnapshot, price: number): QuestStep | null {
    const held = snap.inv.get('coins') ?? 0;
    if (held >= price) {
        return null;
    }
    return { kind: 'withdraw', items: [{ name: 'Coins', qty: price + 1000 - held }] };
}


/** A piece left in the bank reads to the journal as never found; fetch it back. */
function bankedPieces(snap: QuestSnapshot): { name: string; qty: number; id: number }[] {
    const want = [...MAP_PIECES, DS_ID.MAP].filter(id => cachedBankId(snap, id) > 0 && heldId(snap, id) === 0);
    return want.map(id => ({ name: id === DS_ID.MAP ? DS_ITEM.MAP : DS_ITEM.MAP_PART, qty: 1, id }));
}

function mazeFood(snap: QuestSnapshot): QuestStep | null {
    if (inMaze(snap.tile)) return null;
    const foods = questFoodNames(DRAGON_FOODS).flatMap(foodForms);
    const held = foods.reduce((sum, name) => sum + (snap.inv.get(name) ?? 0), 0);
    const missing = Math.max(0, FOOD_FLOAT - held);
    if ((snap.freeSlots ?? 28) < missing + 1) {
        const tools = (dragonslayer.tools ?? []).filter(name => name !== 'iron ore' && name !== 'coal');
        return spilloverStep(snap, [...tools, ...foods]) ?? waitStep('need room for maze food and a key');
    }
    if (!missing) return null;
    if (!snap.bankKnown) return { kind: 'scanBank' };
    const portions = rationLoadout(missing, item => foods.includes(item.name.toLowerCase())
        ? snap.bankIds?.get(item.id) ?? snap.bank?.get(item.name.toLowerCase()) ?? 0 : 0);
    if (portions.length) return { kind: 'withdraw', items: portions.map(({ item, qty }) => ({ ...item, qty })) };
    return { kind: 'wait', reason: "restock food for Melzar's Maze", prepareFood: { item: QuestFood.name || 'Lobster', count: FOOD_FLOAT } };
}

/** The next leg toward the Crandor map while none is owned: Melzar's Maze, the Oracle's chest, Wormbrain, then the join. */
/** What the walk to the Oracle's chest still leads over; what the bank holds comes out of it on the way. */
function oracleRoad(snap: QuestSnapshot): Place[] {
    const over: Place[] = [];
    const bowl = anywhere(snap, DS_ID.UNFIRED_BOWL);
    if (!anywhere(snap, DS_ID.LOBSTER_POT)) over.push('sarim');
    if (!anywhere(snap, DS_ID.MIND_BOMB)) over.push('falador');
    if (!bowl && !clayHeld(snap)) over.push('falador', 'clay');
    if (!anywhere(snap, DS_ID.SILK)) over.push('varrock');
    if (!bowl) over.push('wheel');
    if (!hasFlag(snap.progress, 'asked-oracle')) over.push('oracle');
    return [...over, 'door'];
}

const needsShield = (snap: QuestSnapshot): boolean => snap.progress?.stage === DRAGON_STAGE.SPOKEN_OZIACH
    && !hasFlag(snap.progress, 'has-shield') && !anywhere(snap, DS_ID.SHIELD);

// Why: the maze and the Oracle's room are one-way inside, so one that is begun is finished; between them the three pieces and the Duke's shield need nothing of each other.

/** What is still to be fetched for the map and the voyage, in the order that walks least from here. */
function errands(snap: QuestSnapshot): readonly ErrandRoad[] {
    const open: ErrandRoad[] = [];
    if (!anywhere(snap, DS_ID.MAP_MELZAR)) open.push({ errand: 'maze', over: ['maze'] });
    if (!anywhere(snap, DS_ID.MAP_ORACLE)) open.push({ errand: 'oracle', over: oracleRoad(snap) });
    const wormbrain = !anywhere(snap, DS_ID.MAP_WORMBRAIN);
    if (open.length === 0 && !wormbrain) {
        return open;
    }
    if (needsShield(snap)) open.push({ errand: 'shield', over: ['duke'] });
    if (wormbrain) {
        const ready = (snap.inv.get('coins') ?? 0) >= WORMBRAIN_PRICE || grabFromWormbrain(snap, false) !== null;
        // An account still short of his price does the rest first.
        const affords = ready || !snap.bankKnown || (snap.inv.get('coins') ?? 0) + snap.bankCoins >= WORMBRAIN_PRICE + 1000;
        if (affords || open.length === 0) {
            open.push({ errand: 'wormbrain', over: ready ? ['wormbrain'] : ['bank', 'wormbrain'] });
        }
    }
    const inside = inMaze(snap.tile) ? 'maze' : inOracleChestRoom(snap.tile) ? 'oracle' : null;
    const begun = open.find(road => road.errand === inside);
    return begun ? [begun] : shortestRoad(snap.tile ? nearestPlace(snap.tile) : 'edgeville', open);
}

/** What the quest itself still costs. */
const stillToPay = (snap: QuestSnapshot): number => (anywhere(snap, DS_ID.MAP_WORMBRAIN) ? 0 : WORMBRAIN_PRICE)
    + (snap.progress?.stage === DRAGON_STAGE.SPOKEN_OZIACH ? SHIP_PRICE : 0);

/** The coins for Wormbrain, and with them the ship's while the account owns both: she is bought soon after. */
function wormbrainCoins(snap: QuestSnapshot): QuestStep | null {
    const both = WORMBRAIN_PRICE + SHIP_PRICE;
    const owned = (snap.inv.get('coins') ?? 0) + snap.bankCoins;
    const shipAhead = snap.progress?.stage === DRAGON_STAGE.SPOKEN_OZIACH && owned >= both + 1000;
    return coinsShort(snap, WORMBRAIN_PRICE) && coinsShort(snap, shipAhead ? both : WORMBRAIN_PRICE);
}

/** The next leg toward the ship while no Crandor map is owned; the pieces are joined as soon as all three are there. */
function mapPieces(snap: QuestSnapshot): QuestStep {
    const atDoor = snap.tile && DS_LOC.MAZE_DOOR.distanceTo(snap.tile) <= 2;
    const hasKey = (snap.invIds?.get(DS_ID.MAZE_KEY) ?? 0) > 0;
    if (hasKey && !anywhere(snap, DS_ID.MAP_MELZAR) && snap.tile && new Tile(3219, 3218, 0).distanceTo(snap.tile) < 10) {
        const restock = mazeFood(snap);
        if (restock) return restock;
    }
    const next = atDoor && hasKey && !anywhere(snap, DS_ID.MAP_MELZAR) ? 'maze' : errands(snap)[0]?.errand;
    if (next === 'shield') {
        return talkTo(DUKE);
    }
    if (next === 'maze') {
        return mazeFood(snap) ?? (inMaze(snap.tile) ? null : demonRunes(snap, stillToPay(snap))) ?? custom("Melzar's Maze", log => maze.step(log));
    }
    if (next === 'oracle') {
        // Why: asking her sets dragon_oracle to 2, which is what prints the rhyme, and going through her door sets it to 3, which stops printing it.
        // Why: the journal flag therefore goes out again the moment the door is used and cannot gate this on its own.
        // Why: holding all four charms is the honest test, as the door eats them, and standing past it is the one place their absence proves nothing.
        if (!inOracleChestRoom(snap.tile)) {
            const charms = stock(snap, clayHeld(snap) ? SILK_FIRST : ORACLE_CHARMS);
            if (charms) {
                return charms;
            }
            if (!hasFlag(snap.progress, 'asked-oracle')) {
                return talkTo(ORACLE);
            }
        }
        return custom('the chest under Ice Mountain', oracleChest);
    }
    if (next === 'wormbrain') {
        return grabFromWormbrain(snap, (snap.inv.get('coins') ?? 0) >= WORMBRAIN_PRICE)
            ?? wormbrainCoins(snap)
            ?? custom('buy the map piece from Wormbrain', buyMapFromWormbrain);
    }
    return custom('join the map pieces', combineMap);
}

// Why: quest_dragon_getting_map_parts is true from stage 2 to 7, so the maze chest, the Oracle's chest and Wormbrain all hand their piece over again.
// Why: Oziach gives the maze key again whenever neither pack nor bank holds one (oziach.rs2 oziach_first_piece).

/** The map legs run again for a map lost after stage 2; the bank is known by the time this is asked. */
function gatherMapAgain(snap: QuestSnapshot): QuestStep {
    if (inOracleChestRoom(snap.tile) && heldId(snap, DS_ID.MAP_ORACLE) > 0) {
        return custom('leave the oracle chest room', log => openOracleMagicDoor(log, false));
    }
    if (inMaze(snap.tile) && anywhere(snap, DS_ID.MAP_MELZAR)) {
        return custom("walk out of Melzar's Maze", leaveMaze);
    }
    if (!anywhere(snap, DS_ID.MAP_MELZAR)) {
        const key = where(snap, DS_ID.MAZE_KEY);
        if (key === 'banked') {
            return { kind: 'withdraw', items: [{ name: DS_ITEM.MAZE_KEY, qty: 1, id: DS_ID.MAZE_KEY }] };
        }
        if (key === 'nowhere') {
            return custom(`Oziach for another maze key — ${describeJournal()}`, talkOziach);
        }
    }
    const banked = bankedPieces(snap);
    if (banked.length > 0) {
        return { kind: 'withdraw', items: banked };
    }
    return mapPieces(snap);
}

function hireNed(snap: QuestSnapshot): QuestStep {
    if (aboard(snap.tile)) {
        return custom('go ashore', leaveShip);
    }
    if (heldId(snap, DS_ID.MAP) === 0) {
        if (!snap.bankKnown) return { kind: 'scanBank' };
        if (bankedId(snap, DS_ID.MAP) > 0) {
            return { kind: 'withdraw', items: [{ name: DS_ITEM.MAP, qty: 1, id: DS_ID.MAP }] };
        }
        // Why: ned.rs2 answers "Ok, show me the map and we'll set sail now." and returns while the pack holds no dragonmap, so with none owned the talk only loops.
        if (!anywhere(snap, DS_ID.MAP)) {
            return gatherMapAgain(snap);
        }
    }
    return talkTo(NED_HIRE);
}

// Why: Elvarg is level 83 with no bank on the island, and by now the shield is worn and the shopping spent, so the pack has the slots.
const ELVARG_FOOD = 18;
const TRAVEL_FOOD = 3;
const DRAGON_FOODS = ['Shark', 'Lobster', 'Swordfish', 'Tuna', 'Salmon', 'Trout'];
/** Food with which a pack that is full sails all the same. */
const ELVARG_FOOD_FULL = 12;

/** Port Sarim to Karamja is 30gp each way; this covers the round trip and slack. */
const KARAMJA_FARE = 100;

// Why: Crandor is one-way, so anything not aboard when the ship sails is out of reach; killElvarg can only report a missing shield.

/** The last preparation done ashore, or null when the pack is ready. */
function gearUp(snap: QuestSnapshot): QuestStep | null {
    if (!snap.wornIds?.has(DS_ID.SHIELD)) {
        if ((snap.invIds?.get(DS_ID.SHIELD) ?? 0) > 0) {
            return { kind: 'equip', item: DS_ITEM.SHIELD };
        }
        if ((snap.bankIds?.get(DS_ID.SHIELD) ?? 0) > 0) {
            return { kind: 'withdraw', items: [{ name: DS_ITEM.SHIELD, qty: 1, id: DS_ID.SHIELD }] };
        }
        return talkTo(DUKE);
    }
    const jewel = bestEscapeJewellery(snap.invIds ?? new Map()) ? null : bestEscapeJewellery(snap.bankIds ?? new Map());
    if (jewel && snap.freeSlots !== 0) {
        return { kind: 'withdraw', items: [{ name: jewel.name, qty: 1, id: jewel.id }] };
    }
    // Why: the shield is worn so its slot is free for food, and the 3-fish float is sized for walking between banks, which Crandor has none of.
    const food = QuestFood.name;
    if (food) {
        const held = snap.inv.get(food.toLowerCase()) ?? 0;
        const want = Math.min(ELVARG_FOOD - held, snap.bank?.get(food.toLowerCase()) ?? 0);
        // Why: the jewel and what is left of the maze's runes take slots, and a draw into a full pack is asked for again without end.
        if (want > 0 && !(snap.freeSlots === 0 && held >= ELVARG_FOOD_FULL)) {
            return { kind: 'withdraw', items: [{ name: food, qty: want }] };
        }
    }
    return null;
}

/** What a leg has to hold before it starts, and where it comes from when neither pack nor bank has it. */
interface Want {
    readonly id: number;
    readonly name: string;
    readonly qty: number;
    readonly source: (snap: QuestSnapshot, need: number) => QuestStep;
}

const bought = (id: number, name: string, qty = 1): Want =>
    ({ id, name, qty, source: (snap, need) => SUPPLY_GATHERS[name.toLowerCase()](snap, need) });

// Why: the door eats all four on the first pass, so they are stocked only while her piece is still to come.
/** The Oracle's price, in the order the counters fall between Port Sarim and Varrock. */
const ORACLE_CHARMS: readonly Want[] = [
    bought(DS_ID.LOBSTER_POT, DS_ITEM.LOBSTER_POT),
    bought(DS_ID.MIND_BOMB, DS_ITEM.MIND_BOMB),
    bought(DS_ID.UNFIRED_BOWL, DS_ITEM.UNFIRED_BOWL),
    bought(DS_ID.SILK, DS_ITEM.SILK)
];

// Why: the clay comes from the rocks south-west of Varrock, and Thessalia's counter lies between them and the potter's wheel; the wheel first is that way twice.
const SILK_FIRST: readonly Want[] = [ORACLE_CHARMS[0], ORACLE_CHARMS[1], ORACLE_CHARMS[3], ORACLE_CHARMS[2]];

const clayHeld = (snap: QuestSnapshot): boolean => (snap.inv.get('clay') ?? 0) + (snap.inv.get('soft clay') ?? 0) > 0;

// Why: the engine's own provisioning walks record.items on every session start and after every death, so anything the quest eats is stocked here, bank first, at the leg that eats it.
/** The step that brings the pack one item closer to `wants`, or null once it holds them all. */
function stock(snap: QuestSnapshot, wants: readonly Want[]): QuestStep | null {
    const short = wants.map(w => ({ ...w, need: w.qty - heldId(snap, w.id) })).filter(w => w.need > 0);
    if (short.length === 0) {
        return null;
    }
    if (!snap.bankKnown) {
        return { kind: 'scanBank' };
    }
    const banked = short
        .filter(w => bankedId(snap, w.id) > 0)
        .map(w => ({ name: w.name, qty: Math.min(w.need, bankedId(snap, w.id)), id: w.id }));
    if (banked.length > 0) {
        return { kind: 'withdraw', items: banked };
    }
    return short[0].source(snap, short[0].need);
}

/** The next thing the hull needs that the pack lacks, or null once hammer, nails and planks are all aboard. */
function hullErrand(snap: QuestSnapshot): QuestStep | null {
    // Why: a hole takes one plank and four nails together, as lady_lumbridge.rs2 inv_dels both, so what is owed is four nails per plank still to be placed and never the twelve the hull costs.
    // Why: measured against the total, the first patched hole reads as eight missing nails and the bot walks back to the Dwarven Mine with the hull still open.
    // Why: the pack is the ruler and the bank is not, once a plank is carried it is one hole's worth of work, and a spare left in the bank must not inflate the count back to a full hull.
    const planksHeld = heldId(snap, DS_ID.PLANK);
    const planksWanted = planksHeld > 0 ? planksHeld : SHIP_REPAIR.planks;
    const nails: Want = {
        id: DS_ID.NAILS,
        name: DS_ITEM.NAILS,
        qty: planksWanted * SHIP_REPAIR.nailsPerPlank,
        source: (s, need) => {
            if (Skills.effective('smithing') < 34) {
                return waitStep('Smithing 34 is required to make nails; train Smithing or obtain and bank Nails');
            }
            if ((s.inv.get('steel bar') ?? 0) === 0) {
                const bars = steelBarsForNails(need);
                if ((s.inv.get('iron ore') ?? 0) < bars && Skills.effective('mining') < 15) {
                    return waitStep('Mining 15 is required for iron ore; train Mining or obtain iron ore, steel bars or Nails');
                }
                if ((s.inv.get('coal') ?? 0) < bars * 2 && Skills.effective('mining') < 30) {
                    return waitStep('Mining 30 is required for coal; train Mining or obtain coal, steel bars or Nails');
                }
                const ore = Math.max(0, bars - (s.inv.get('iron ore') ?? 0)) + Math.max(0, bars * 2 - (s.inv.get('coal') ?? 0));
                const room = ore + (questPickaxe(s, { carriedOnly: true }) ? 0 : 1);
                if (ore && (s.freeSlots ?? 28) < room && carriedRations(s) > TRAVEL_FOOD) {
                    return {
                        kind: 'deposit', keep: [], keepIds: [...s.invIds?.keys() ?? []], room,
                        roomKeep: { foods: QUEST_FOOD_ITEMS.map(item => item.id), foodFloor: TRAVEL_FOOD }
                    };
                }
            }
            return custom(
                `smith ${need} nails for ${planksWanted} plank${planksWanted === 1 ? '' : 's'}`
                    + ` (${heldId(s, DS_ID.NAILS)} carried / ${bankedId(s, DS_ID.NAILS)} banked)`,
                log => smithNails(need, log, s)
            );
        }
    };
    // Why: at the spawns a part-filled pack is a trip half done rather than a hull half patched, and read the other way it sent the bot back to Port Sarim after every plank.
    const planksToFetch = atPlankSpawns(snap.tile) ? SHIP_REPAIR.planks : planksWanted;
    // Why: smithing belongs to the boat leg rather than the shopping, as it is eighteen slots of ore and wants the pack the map pieces and the Oracle's four charms were using.
    // Why: the hammer comes before it, as the anvil answers nothing without one, and the planks after, as three slots the ore leg would only bank and draw again.
    return stock(snap, [bought(DS_ID.HAMMER, DS_ITEM.HAMMER), nails])
        ?? stock(snap, [bought(DS_ID.PLANK, DS_ITEM.PLANK, planksToFetch)]);
}

export function decide(snap: QuestSnapshot): QuestStep {
    const stage = snap.progress?.stage;
    if (snap.journal === 'complete' || stage === DRAGON_STAGE.COMPLETE) {
        return { kind: 'done' };
    }
    if (stage === undefined) {
        return waitForJournal();
    }
    if (stage === DRAGON_STAGE.NOT_STARTED) {
        return talkTo(GUILDMASTER);
    }
    if (stage === DRAGON_STAGE.SPOKEN_GUILDMASTER) {
        return custom('talk to Oziach', talkOziach);
    }

    if (stage === DRAGON_STAGE.SPOKEN_OZIACH) {
        if (inOracleChestRoom(snap.tile) && heldId(snap, DS_ID.MAP_ORACLE) > 0) {
            return custom('leave the oracle chest room', log => openOracleMagicDoor(log, false));
        }
        if (aboard(snap.tile)) {
            return custom('go ashore', leaveShip);
        }
        // The maze is one-way in; nothing else can start until the bot walks back out.
        if (inMaze(snap.tile) && anywhere(snap, DS_ID.MAP_MELZAR)) {
            return custom("walk out of Melzar's Maze", leaveMaze);
        }
        // Why: Oziach sets the 3 briefing flags and hands over the maze key across several branches, so this keeps returning until all are set.
        // Why: he won't re-issue the key, so scan and withdraw before calling it nowhere (#379).
        const key = where(snap, DS_ID.MAZE_KEY);
        if (hasFlag(snap.progress, 'needs-briefing')) {
            return custom(`get the briefing from Oziach — ${describeJournal()} mazekey=${key}`, talkOziach);
        }
        if (key === 'banked') {
            return {
                kind: 'withdraw',
                items: [{ name: DS_ITEM.MAZE_KEY, qty: 1, id: DS_ID.MAZE_KEY }]
            };
        }
        if (key === 'nowhere' && !snap.bankKnown) {
            return { kind: 'scanBank' };
        }
        if (key === 'nowhere') {
            return custom(`get the briefing from Oziach — ${describeJournal()} mazekey=${key}`, talkOziach);
        }
        const banked = bankedPieces(snap);
        if (banked.length > 0 && !heldById(DS_ID.MAP)) {
            return { kind: 'withdraw', items: banked };
        }
        if (!anywhere(snap, DS_ID.MAP)) {
            return mapPieces(snap);
        }
        if (needsShield(snap)) {
            return talkTo(DUKE);
        }
        const forShip = coinsShort(snap, SHIP_PRICE);
        if (forShip) {
            return forShip;
        }
        return talkTo(KLARENSE);
    }

    if (stage === DRAGON_STAGE.BOUGHT_SHIP) {
        if (hasFlag(snap.progress, 'ship-repaired')) {
            return hireNed(snap);
        }
        const errand = hullErrand(snap);
        if (errand) {
            return aboard(snap.tile) ? custom('go ashore', leaveShip) : errand;
        }
        return custom('patch the Lady Lumbridge', repairShip);
    }
    if (stage === DRAGON_STAGE.REPAIRED_SHIP) {
        return hireNed(snap);
    }
    if (stage === DRAGON_STAGE.NED_GIVEN_MAP) {
        const here = snap.tile;
        if (here && here.level >= 3) {
            return talkTo(NED_ABOARD);
        }
        if (!aboard(here)) {
            const gear = gearUp(snap);
            if (gear) {
                return gear;
            }
        }
        return custom('board the Lady Lumbridge', boardForCrandor);
    }
    // Why: off the island with the wall never opened from Crandor, the passage leg could only walk to the shut Karamja side, so the ship sails again.
    const passageOpen = hasFlag(snap.progress, 'secret-passage') || shortcutOpened;
    if (snap.tile && !onCrandor(snap.tile) && !passageOpen) {
        return sailAgain(snap, snap.tile);
    }
    const foods = questFoodNames(DRAGON_FOODS);
    const hasFood = foods.flatMap(foodForms).some(name => (snap.inv.get(name) ?? 0) > 0);
    const returningThroughWall = snap.tile && DS_LOC.SECRET_WALL_KARAMJA_STAND.equals(snap.tile)
        && snap.wornIds?.has(DS_ID.SHIELD) && hasFood;
    // Why: a mainland respawn needs boat fare, but opening the wall lands us one step from Crandor.
    if (!onCrandor(snap.tile) && !returningThroughWall) {
        const gear = gearUp(snap);
        if (gear) {
            return gear;
        }
        const fare = coinsShort(snap, KARAMJA_FARE);
        if (fare) {
            return fare;
        }
    }
    // Without the way back in, a death against Elvarg ends the run.
    if (!passageOpen) {
        return custom('open the secret passage out of Crandor', unlockShortcut);
    }
    if (hasFood) {
        return custom('kill Elvarg', killElvarg);
    }
    if (onCrandor(snap.tile)) return custom('leave Crandor for food', leaveCrandorLeg);
    if (!snap.bankKnown) return { kind: 'scanBank' };
    for (const name of foods) {
        const qty = Math.min(ELVARG_FOOD, snap.bank?.get(name.toLowerCase()) ?? 0);
        if (qty > 0) return { kind: 'withdraw', items: [{ name, qty }] };
    }
    return { kind: 'wait', reason: 'restock food for Elvarg', prepareFood: { item: QuestFood.name || 'Lobster', count: ELVARG_FOOD } };
}

export const dragonslayer: QuestModule = {
    record: questRecord('dragon'),
    travelArea: tile => tile.level === 0 && (tile.x >> 6) === 42 && (tile.z >> 6) === 52 ? 'legendsGuildRoad' : 'unknown',
    pray: { protect: 'melee', potions: 2 },
    // Port Sarim, Falador, Varrock, the wilderness, Karamja: no one bank is near enough to walk back to.
    bank: 'nearest',
    grind: ['Giant rat', 'Ghost', 'Skeleton', 'Zombie', 'Melzar the mad', 'Lesser demon', 'Elvarg'],
    // Why: the nails leg keeps coins, pickaxe, hammer and maze key and mines 18 slots of ore on top; 6 food made that 28 and every pickup failed silently.
    food: TRAVEL_FOOD,
    tools: [
        'coins', 'maze key', 'key', 'map part', 'crandor map', 'plank', 'nails', 'hammer',
        'dragonfire shield', "wizard's mind bomb", 'unfired bowl', 'lobster pot', 'silk',
        // Food too: the maze, Crandor and the lair are one-way, with no bank trip from inside.
        ...DRAGON_FOODS.map(name => name.toLowerCase()),
        // For Melzar's demon and Wormbrain, and the way home from Elvarg.
        'mind rune', 'air rune', 'fire rune', 'law rune', 'ring of dueling', 'amulet of glory', 'games necklace',
        ...SUPPLY_TOOLS
    ],
    sustain: { foods: DRAGON_FOODS, eatBelowHp: 0.65 },
    // No coin float. Each spending leg fetches its own money; a restored balance would put a bank trip between purchases.
    coinFloat: 0,
    exit: leaveCrandor,
    readProgress: readDragonProgress,
    decide
};

export { SHIP_PRICE, WORMBRAIN_PRICE, inMaze };

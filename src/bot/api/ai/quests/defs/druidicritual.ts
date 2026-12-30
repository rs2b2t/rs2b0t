import { customStep, talkTo, waitForJournal, waitStep } from '../engine/questSteps.js';
import { Modals } from '../../../ui/widgets/Modals.js';
import { findSceneTarget } from '../exec/prompts.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import Tile from '../../../../geometry/Tile.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { GroundItems } from '../../../grounditems/GroundItems.js';
import { Locs } from '../../../locs/Locs.js';
import { Npcs } from '../../../npcs/Npcs.js';
import { Traversal } from '../../../walking/Traversal.js';
import { DirectNavigator } from '../../../../event/webwalk/DirectNavigator.js';
import { questRecord } from '../data/quests.js';
import { bankedName as banked, hasName as held } from '../engine/snapshotItems.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../engine/types.js';
import { runFightStep } from '../exec/fight.js';
import { walkWithHops, type LadderHop, type NpcStop } from '../exec/primitives.js';
import { QuestFood } from '../food.js';

export const DRUIDIC_RITUAL_STAGE = {
    NOT_STARTED: 0,
    STARTED: 1,
    SPOKEN_TO_SANFEW: 2,
    GIVEN_INGREDIENTS: 3,
    COMPLETE: 4
} as const;

export function parseDruidicRitualJournal(lines: readonly string[] | string): number | undefined {
    const text = (typeof lines === 'string' ? lines : lines.join(' '))
        .replace(/@[a-z0-9]{3}@/gi, ' ')
        .replace(/[|\s]+/g, ' ')
        .trim()
        .toLowerCase();

    // Later entries keep earlier history, so match the newest first.
    if (text.includes('quest complete!')) return DRUIDIC_RITUAL_STAGE.COMPLETE;
    if (text.includes('gave them to sanfew') || text.includes('claim my reward')) return DRUIDIC_RITUAL_STAGE.GIVEN_INGREDIENTS;
    if (text.includes('sanfew told me for the ritual')) return DRUIDIC_RITUAL_STAGE.SPOKEN_TO_SANFEW;
    if (text.includes('i should speak to sanfew')) return DRUIDIC_RITUAL_STAGE.STARTED;
    if (text.includes('i can start this quest')) return DRUIDIC_RITUAL_STAGE.NOT_STARTED;
    return undefined;
}

async function readDruidicRitualStage(): Promise<number | undefined> {
    const status = Quests.status('Druidic Ritual');
    if (status === 'complete') return DRUIDIC_RITUAL_STAGE.COMPLETE;
    if (status === 'notStarted') return DRUIDIC_RITUAL_STAGE.NOT_STARTED;
    if (status !== 'inProgress') return undefined;

    // Why: druidquest is a server-only varp, so the rendered journal is the stage oracle.
    const lines = await Quests.journal('Druidic Ritual');
    const stage = parseDruidicRitualJournal(lines);
    await Modals.closeIfOpen();
    return stage;
}

const KAQEMEEX: NpcStop = {
    npc: 'Kaqemeex',
    anchor: new Tile(2924, 3486, 0),
    leash: 8,
    prefer: ["I'm in search of a quest.", 'Ok, I will try and help.']
};

const SANFEW: NpcStop = {
    npc: 'Sanfew',
    anchor: new Tile(2897, 3426, 1),
    leash: 8,
    prefer: ["I've been sent to help purify the Varrock stone circle.", "Ok, I'll do that then."]
};

const FALADOR_WEST_BANK = new Tile(2946, 3369, 0);
const DUNGEON_SURFACE = new Tile(2885, 3397, 0);
const DUNGEON_LADDER = new Tile(2884, 9797, 0);
const CAULDRON_DOOR_OUTSIDE = new Tile(2888, 9831, 0);
const CAULDRON_DOOR_INSIDE = new Tile(2890, 9831, 0);
const CAULDRON_INSIDE = new Tile(2892, 9831, 0);
const CAULDRON_ID = 2142;
const SUIT_OF_ARMOUR_ID = 453;

const DRUIDIC_RITUAL_HOPS: LadderHop[] = [
    {
        stand: DUNGEON_SURFACE,
        locName: 'Ladder',
        op: 'Climb-Down',
        arrive: DUNGEON_LADDER
    },
    {
        stand: DUNGEON_LADDER,
        locName: 'Ladder',
        op: 'Climb-up',
        arrive: new Tile(2884, 3397, 0)
    }
];

interface RitualMeat {
    raw: string;
    enchanted: string;
    npc: string;
    npcId: number;
    anchor: Tile;
    respawnTicks?: number;
}

// All 4 NPCs have a guaranteed raw-meat drop; the order is one continuous route from Falador through Lumbridge.
const RITUAL_MEATS: readonly RitualMeat[] = [
    { raw: 'Raw bear meat', enchanted: 'Enchanted bear', npc: 'Bear', npcId: 105, anchor: new Tile(3159, 3233, 0), respawnTicks: 100 },
    { raw: 'Raw rat meat', enchanted: 'Enchanted rat', npc: 'Giant rat', npcId: 87, anchor: new Tile(3206, 3175, 0) },
    { raw: 'Raw chicken', enchanted: 'Enchanted chicken', npc: 'Chicken', npcId: 41, anchor: new Tile(3228, 3298, 0) },
    { raw: 'Raw beef', enchanted: 'Enchanted beef', npc: 'Cow', npcId: 81, anchor: new Tile(3243, 3295, 0) }
];

const HUNT_RADIUS = 7;
const KEEP_ITEMS = RITUAL_MEATS.flatMap(meat => [meat.raw.toLowerCase(), meat.enchanted.toLowerCase()]);

/** Food drawn for the cauldron trip, and the count under which the next trip goes back for more. */
const CAULDRON_FOOD = 8;
const CAULDRON_FOOD_LOW = 3;

type DruidicRitualArea = 'dungeon' | 'mainland' | 'unknown';

export function druidicRitualArea(tile: QuestSnapshot['tile']): DruidicRitualArea {
    if (!tile) {
        return 'unknown';
    }
    if (tile.x >= 2875 && tile.x <= 2950 && tile.z >= 9785 && tile.z <= 9865) {
        return 'dungeon';
    }
    return 'mainland';
}

const heldForm = (snap: QuestSnapshot, meat: RitualMeat): boolean => held(snap, meat.raw) || held(snap, meat.enchanted);

function acquisitionSpace(snap: QuestSnapshot, slots: number): QuestStep | null {
    if (snap.freeSlots === undefined || snap.freeSlots >= slots) {
        return null;
    }
    const hasSpillover = [...snap.inv.keys()].some(name => !KEEP_ITEMS.includes(name));
    return {
        kind: 'deposit',
        // If only ritual items fill the pack, bank every form and withdraw 1 per species next pass.
        keep: hasSpillover ? KEEP_ITEMS : [],
        bank: FALADOR_WEST_BANK,
        exactKeep: true
    };
}

function meatDrop(meat: RitualMeat) {
    return GroundItems.query().name(meat.raw).within(15).nearest();
}

// Why: the way to the cauldron and back runs through skeletons and two animated suits of armour, and nothing drew food for either.

/** The food for the dungeon, or null when the pack holds it, has no room or the bank has none. */
function cauldronFood(snap: QuestSnapshot): QuestStep | null {
    const food = QuestFood.name;
    if (!food) {
        return null;
    }
    const carried = held(snap, food) ? snap.inv.get(food.toLowerCase()) ?? 0 : 0;
    if (carried >= CAULDRON_FOOD_LOW) {
        return null;
    }
    if (!snap.bankKnown) {
        return { kind: 'scanBank', bank: FALADOR_WEST_BANK };
    }
    const qty = Math.min(CAULDRON_FOOD - carried, banked(snap, food), snap.freeSlots ?? 28);
    return qty > 0 ? { kind: 'withdraw', items: [{ name: food, qty }], bank: FALADOR_WEST_BANK } : null;
}

async function takeMeatDrop(meat: RitualMeat): Promise<boolean> {
    const drop = meatDrop(meat);
    if (!drop || !(await drop.interact('Take'))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.contains(meat.raw), 8000);
}

async function huntMeat(meat: RitualMeat, log: (message: string) => void): Promise<boolean> {
    if (Inventory.contains(meat.raw) || Inventory.contains(meat.enchanted)) {
        return true;
    }
    if (await takeMeatDrop(meat)) {
        return true;
    }
    if (!(await Traversal.walkResilient(meat.anchor, { radius: HUNT_RADIUS, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    const findTarget = () => Npcs.query()
        .where(n => n.id === meat.npcId && !n.inCombat && !n.targetsAnotherPlayer())
        .action('Attack')
        .within(15)
        .nearest();
    await findSceneTarget(() => Game.inCombat() || meatDrop(meat) || findTarget(), meat.respawnTicks);
    if (await takeMeatDrop(meat)) {
        return true;
    }
    if (Game.inCombat()) {
        await Execution.delayUntil(() => !Game.inCombat(), 120_000);
        return takeMeatDrop(meat);
    }
    const target = findTarget();
    if (!target) {
        log(`waiting for an available ${meat.npc} at the guaranteed ${meat.raw} source`);
        return false;
    }
    Game.setCombatStyle('strength');
    log(`attacking ${meat.npc} for ${meat.raw}`);
    if (!(await target.interact('Attack'))) {
        return false;
    }
    await Execution.delayUntil(() => meatDrop(meat) !== null || !target.valid(), 120_000);
    return takeMeatDrop(meat);
}

function inCauldronRoom(): boolean {
    const tile = Game.tile();
    return tile !== null && tile.x >= 2890 && tile.x <= 2896 && tile.z >= 9827 && tile.z <= 9835;
}

async function fightLivingSuit(log: (message: string) => void): Promise<boolean> {
    const suit = Npcs.query()
        .where(n => n.id === SUIT_OF_ARMOUR_ID)
        .action('Attack')
        .within(10)
        .nearest();
    if (!suit) {
        return false;
    }
    log('defeating the animated Suit of armour guarding the cauldron');
    // Why: a bare wait for the fight's end ate nothing; the shared fight eats and leaves a fight it is losing.
    await runFightStep({ kind: 'fight', npc: 'Suit of armour', npcId: SUIT_OF_ARMOUR_ID, anchor: CAULDRON_DOOR_OUTSIDE, radius: 10 }, log);
    return true;
}

async function enterCauldronRoom(log: (message: string) => void): Promise<boolean> {
    if (inCauldronRoom()) {
        return true;
    }
    const tile = Game.tile();
    if (!tile || druidicRitualArea(tile) !== 'dungeon') {
        return walkWithHops(CAULDRON_DOOR_OUTSIDE, 1, DRUIDIC_RITUAL_HOPS, log).then(() => false);
    }
    if (CAULDRON_DOOR_OUTSIDE.distanceTo(tile) > 2) {
        if (!(await Traversal.walkResilient(CAULDRON_DOOR_OUTSIDE, { radius: 1, attempts: 3, timeoutMs: 120_000, log }))) {
            return false;
        }
    }
    if (await fightLivingSuit(log)) {
        return false;
    }
    const door = Locs.query().name('Prison door').action('Open').within(5).nearest();
    if (door) {
        log('opening the Prison door guarding the Cauldron of Thunder');
        if (!(await door.interact('Open'))) {
            return false;
        }
        await Execution.delayUntil(
            () =>
                inCauldronRoom() ||
                Npcs.query()
                    .where(n => n.id === SUIT_OF_ARMOUR_ID)
                    .within(10)
                    .nearest() !== null ||
                Locs.query().name('Prison door').action('Open').within(5).nearest() === null,
            8000
        );
        if (
            Npcs.query()
                .where(n => n.id === SUIT_OF_ARMOUR_ID)
                .within(10)
                .nearest() !== null
        ) {
            return false;
        }
        if (Locs.query().name('Prison door').action('Open').within(5).nearest() !== null) {
            return false;
        }

        // Why: the double-door script first moves an outside player onto the threshold, and the open leaf closes 3 server ticks later.
        await DirectNavigator.walkTo(CAULDRON_DOOR_INSIDE, 0, 3000);
        return inCauldronRoom();
    }
    return Traversal.walkResilient(CAULDRON_INSIDE, { radius: 1, attempts: 3, timeoutMs: 60_000, log });
}

async function dipMeat(meat: RitualMeat, log: (message: string) => void): Promise<boolean> {
    if (Inventory.contains(meat.enchanted)) {
        return true;
    }
    if (!Inventory.contains(meat.raw)) {
        return false;
    }
    if (!(await enterCauldronRoom(log))) {
        return false;
    }
    const cauldron = Locs.query()
        .where(loc => loc.id === CAULDRON_ID)
        .within(6)
        .nearest();
    const raw = Inventory.first(meat.raw);
    if (!cauldron || !raw) {
        log(`could not find ${meat.raw} or the Cauldron of Thunder in its room`);
        return false;
    }
    const rawBefore = Inventory.count(meat.raw);
    const enchantedBefore = Inventory.count(meat.enchanted);
    log(`dipping ${meat.raw} into the Cauldron of Thunder`);
    if (!(await raw.useOn(cauldron))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.count(meat.raw) < rawBefore && Inventory.count(meat.enchanted) > enchantedBefore, 10_000);
}

async function leaveDungeon(log: (message: string) => void): Promise<boolean> {
    const tile = Game.tile();
    if (!tile || druidicRitualArea(tile) !== 'dungeon') {
        return true;
    }
    return walkWithHops(DUNGEON_SURFACE, 2, DRUIDIC_RITUAL_HOPS, log);
}

function stageTwo(snap: QuestSnapshot): QuestStep {
    const allEnchantedHeld = RITUAL_MEATS.every(meat => held(snap, meat.enchanted));
    if (allEnchantedHeld) {
        return talkTo(SANFEW);
    }

    const missingHeld = RITUAL_MEATS.filter(meat => !heldForm(snap, meat));
    const rawHeld = RITUAL_MEATS.find(meat => held(snap, meat.raw));
    const area = druidicRitualArea(snap.tile);

    if (area === 'dungeon') {
        if (missingHeld.length > 0) {
            return customStep('leave the dungeon to recover missing ritual meat', leaveDungeon);
        }
        if (rawHeld) {
            return { kind: 'custom', name: `dip ${rawHeld.raw} in the Cauldron of Thunder`, run: log => dipMeat(rawHeld, log) };
        }
    }

    if (missingHeld.length > 0) {
        if (!snap.bankKnown) {
            return { kind: 'scanBank', bank: FALADOR_WEST_BANK };
        }
        const withdraw: { name: string; qty: number }[] = [];
        for (const meat of missingHeld) {
            if (banked(snap, meat.enchanted) > 0) {
                withdraw.push({ name: meat.enchanted, qty: 1 });
            } else if (banked(snap, meat.raw) > 0) {
                withdraw.push({ name: meat.raw, qty: 1 });
            }
        }
        if (withdraw.length > 0) {
            const space = acquisitionSpace(snap, withdraw.length);
            return space ?? { kind: 'withdraw', items: withdraw, bank: FALADOR_WEST_BANK };
        }
        const space = acquisitionSpace(snap, 1);
        const meat = missingHeld[0];
        return space ?? { kind: 'custom', name: `hunt ${meat.npc} for ${meat.raw}`, run: log => huntMeat(meat, log) };
    }

    if (rawHeld) {
        return cauldronFood(snap)
            ?? { kind: 'custom', name: `dip ${rawHeld.raw} in the Cauldron of Thunder`, run: log => dipMeat(rawHeld, log) };
    }
    return waitStep('ritual meat state is incomplete');
}

export function decide(snap: QuestSnapshot): QuestStep {
    if (snap.journal === 'complete' || (snap.stage ?? 0) >= DRUIDIC_RITUAL_STAGE.COMPLETE) {
        return { kind: 'done' };
    }
    if (snap.journal === 'unknown') {
        return waitForJournal();
    }
    if (snap.stage === undefined) {
        return waitStep('Druidic Ritual stage unavailable');
    }
    if (snap.stage === DRUIDIC_RITUAL_STAGE.NOT_STARTED) {
        return talkTo(KAQEMEEX);
    }
    if (snap.stage === DRUIDIC_RITUAL_STAGE.STARTED) {
        return talkTo(SANFEW);
    }
    if (snap.stage === DRUIDIC_RITUAL_STAGE.SPOKEN_TO_SANFEW) {
        return stageTwo(snap);
    }
    if (snap.stage === DRUIDIC_RITUAL_STAGE.GIVEN_INGREDIENTS) {
        return talkTo(KAQEMEEX);
    }
    return waitStep(`unrecognized Druidic Ritual stage ${snap.stage}`);
}

export const druidicritual: QuestModule = {
    record: questRecord('druid'),
    travelArea: tile => {
        if (FALADOR_WEST_BANK.distanceTo(tile) <= 2) return 'faladorWestBank';
        if (CAULDRON_DOOR_OUTSIDE.distanceTo(tile) <= 1) return 'cauldronDoor';
        return RITUAL_MEATS.find(meat => meat.anchor.distanceTo(tile) <= HUNT_RADIUS)?.npc ?? 'unknown';
    },
    hops: DRUIDIC_RITUAL_HOPS,
    bank: FALADOR_WEST_BANK,
    grind: ['Bear', 'Giant rat', 'Chicken', 'Cow', 'Suit of armour'],
    tools: KEEP_ITEMS,
    ownsInventory: true,
    readStage: readDruidicRitualStage,
    decide
};

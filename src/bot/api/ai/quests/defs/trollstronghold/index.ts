import { customStep as custom, talkTo, waitForJournal, waitStep } from '../../engine/questSteps.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import Tile from '../../../../../geometry/Tile.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { Skills } from '../../../../skills/Skills.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Locs } from '../../../../locs/Locs.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { questRecord } from '../../data/quests.js';
import { bankedName as banked, hasName as held, heldName as heldCount, wornName as worn } from '../../engine/snapshotItems.js';
import { hasFlag, type QuestModule, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { talkChoosingBy } from '../../exec/primitives.js';
import { followFoe } from '../../coverFight.js';
import { COVERS } from '../../fight/covers.js';
import { PACKED_FOODS, QUEST_RATIONS, questFoodNames } from '../../food.js';
import { QuestLoadout, questWornGear } from '../../gear.js';
import { protectedWalk } from '../../prayer.js';
import { STRIKE_RUNES, STRIKE_STAVES, strikesLeft } from '../../strike.js';
import { weaponOf } from '../../../../loadout/loadoutPlan.js';
import {
    BOOT_COST,
    COIN_FLOAT,
    COMBAT_FOODS,
    PRAYER_POTIONS,
    PRAYER_POTION_TARGET,
    DENULTH_START,
    DUNSTAN_FINISH,
    FALADOR_WEST_BANK,
    FOOD_FLOOR,
    FOOD_TARGET,
    ITEM,
    TENZING_BOOTS,
    TENZING_DONE_RULES,
    TILE,
    committed,
    trollZone,
    type TrollZone
} from './areas.js';
import { attackable, fight } from './combat.js';
import { beatsGuards, couldBeatGuards, trollStyles, trollSupplies, type TrollStyles } from './fights.js';
import { TROLL_FLAG, TROLL_STAGE, readTrollStrongholdProgress } from './journal.js';

export {
    parseTrollStrongholdJournal,
    readTrollStrongholdProgress,
    TROLL_FLAG,
    TROLL_QUEST,
    TROLL_STAGE
} from './journal.js';
export { trollZone, committed, ITEM, COMBAT_FOODS, FOOD_TARGET, FALADOR_WEST_BANK } from './areas.js';

// Snapshot helpers

function foodNames(): string[] {
    return questFoodNames(COMBAT_FOODS);
}

function foodHeld(snap: QuestSnapshot): number {
    return foodNames().reduce((total, name) => total + heldCount(snap, name), 0);
}

// Loadout

/** Refusals are silent, `equip` returns false, so a re-picked item burns the run. */
const unwearable = new Set<string>();

const TIERS = ['rune', 'adamant', 'mithril', 'black', 'steel', 'iron', 'bronze'] as const;

const GEAR_SLOTS: readonly { slot: string; kinds: readonly string[] }[] = [
    // Troll General slash defence is 60 against 35 for stab and crush, so a longsword out-damages the same tier of scimitar here.
    { slot: 'weapon', kinds: ['2h sword', 'longsword', 'scimitar', 'battleaxe', 'warhammer', 'mace', 'sword'] },
    { slot: 'body', kinds: ['platebody', 'chainbody'] },
    { slot: 'legs', kinds: ['platelegs', 'plateskirt'] },
    { slot: 'helm', kinds: ['full helm', 'med helm'] },
    { slot: 'shield', kinds: ['kiteshield', 'sq shield'] }
];

function bestInBank(snap: QuestSnapshot, kinds: readonly string[]): string | null {
    for (const tier of TIERS) {
        for (const kind of kinds) {
            const name = `${tier} ${kind}`;
            if (unwearable.has(name)) {
                continue;
            }
            if (banked(snap, name) > 0 || held(snap, name)) {
                // Display casing: every log line and step label carries this name.
                return name[0]!.toUpperCase() + name.slice(1);
            }
        }
    }
    return null;
}

function wearingSlot(snap: QuestSnapshot, kinds: readonly string[]): boolean {
    for (const name of snap.worn) {
        if (kinds.some(kind => name.endsWith(kind))) {
            return true;
        }
    }
    return false;
}

/** What ran before loadouts existed. */
function scavengedGear(snap: QuestSnapshot): string[] {
    const out: string[] = [];
    for (const { slot, kinds } of GEAR_SLOTS) {
        if (wearingSlot(snap, kinds) || (slot === 'shield' && [...out, ...snap.worn].some(n => n.endsWith('2h sword')))) {
            continue;
        }
        const pick = bestInBank(snap, kinds);
        if (pick) {
            out.push(pick);
        }
    }
    return out;
}

/** A declared loadout is taken literally; declaring nothing falls back to scavenging, past the stile from the pack alone. */
export function plannedGear(snap: QuestSnapshot): string[] {
    const inReach = committed(trollZone(snap.tile)) ? { ...snap, bank: new Map<string, number>() } : snap;
    const declared = Object.values(questWornGear(inReach));
    const names = declared.length > 0 ? declared : scavengedGear(inReach);
    return names.filter(name => !unwearable.has(name.toLowerCase()) && !worn(snap, name));
}

const styles = (snap: QuestSnapshot): TrollStyles => trollStyles(snap, plannedGear(snap));

const stageOf = (snap: QuestSnapshot): number | undefined => snap.progress?.stage ?? snap.stage;

/** Whether the general is still to be beaten for his key. */
const generalStands = (snap: QuestSnapshot): boolean =>
    (stageOf(snap) ?? 0) <= TROLL_STAGE.DEFEATED_DAD && !held(snap, ITEM.PRISON_KEY);

/** Whether one of the trolls ahead is shot. */
const packsStrikes = (snap: QuestSnapshot): boolean => generalStands(snap) && styles(snap).general === 'cast';

/** Whether the next troll is shot. */
const shoots = (snap: QuestSnapshot): boolean =>
    packsStrikes(snap) && (stageOf(snap) === TROLL_STAGE.DEFEATED_DAD || styles(snap).dad === 'cast');

/** Below it a pocket has no key to give, and the guard must fall for one. */
const GUARD_THIEVING = 30;

/** Whether the account fights by hand on this trip: Dad, or the cell guards under the Thieving that opens their pockets. */
const takesKit = (snap: QuestSnapshot): boolean => styles(snap).dad === 'melee' || Skills.level('thieving') < GUARD_THIEVING;

/** What is left to put on; nothing for an account that shoots all it fights, as armour makes its spells miss. */
const fightGear = (snap: QuestSnapshot): string[] => takesKit(snap) ? plannedGear(snap) : [];

function potionsHeld(snap: QuestSnapshot): number {
    return PRAYER_POTIONS.reduce((total, name) => total + heldCount(snap, name), 0);
}

function keepSet(snap: QuestSnapshot): string[] {
    return [
        ...PRAYER_POTIONS,
        ITEM.COINS,
        ITEM.CLIMBING_BOOTS,
        ITEM.PRISON_KEY,
        ITEM.CELL_KEY_1,
        ITEM.CELL_KEY_2,
        ...foodNames(),
        ...QUEST_RATIONS,
        ...fightGear(snap),
        ...(packsStrikes(snap) ? [...STRIKE_RUNES, ...STRIKE_STAVES] : [])
    ].map(n => n.toLowerCase());
}

function scanBank(): QuestStep {
    return { kind: 'scanBank', bank: FALADOR_WEST_BANK };
}

/** The kit in one step; a step per piece pays a task hand-off each, and `equip` already waits for the item to land. Refusals are shed. */
export function wearAll(names: readonly string[]): QuestStep {
    return {
        kind: 'custom',
        name: `wear ${names.join(', ')}`,
        run: async log => {
            await putOn(names, log);
            return true;
        }
    };
}

async function putOn(names: readonly string[], log: (m: string) => void): Promise<void> {
    for (const name of names) {
        if (Equipment.contains(name) || (await Equipment.equip(name))) {
            continue;
        }
        log(`cannot wear ${name} — level or quest requirement; banking it and moving on`);
        unwearable.add(name.toLowerCase());
    }
}

/** Armour in the pack that came off for the spells. The weapon stays off, as a staff may stand in for runes. */
export function armourTakenOff(snap: QuestSnapshot): string[] {
    const weapon = weaponOf(QuestLoadout.current)?.toLowerCase();
    return plannedGear(snap).filter(name => held(snap, name) && name.toLowerCase() !== weapon
        && !GEAR_SLOTS[0]!.kinds.some(kind => name.toLowerCase().endsWith(kind)));
}

const wearOrShed = (name: string): QuestStep => wearAll([name]);

// Why: the boots are required, so a refusal is a dead end.
// Why: `opheld2,death_climbingboots` only lets them on once Death Plateau is complete, so the step says so and parks.

/** Wear the climbing boots. */
function wearBoots(): QuestStep {
    if (unwearable.has(ITEM.CLIMBING_BOOTS.toLowerCase())) {
        return waitStep('the server will not let these Climbing boots on — Death Plateau is not actually complete');
    }
    return wearOrShed(ITEM.CLIMBING_BOOTS);
}

function withdraw(items: { name: string; qty: number }[]): QuestStep {
    return { kind: 'withdraw', items, bank: FALADOR_WEST_BANK };
}

// Why: this runs on every decide() tick while you're still on the mainland, so each branch has to be idempotent.
// Why: a step that does not change the snapshot spins here forever.

/** The loadout, in one pure pass; null when the pack is ready. */
export function prepare(snap: QuestSnapshot, zone: TrollZone = 'mainland'): QuestStep | null {
    const bootsReady = held(snap, ITEM.CLIMBING_BOOTS) || worn(snap, ITEM.CLIMBING_BOOTS);
    // Past the stile a bank trip means climbing back down the secret way; only a spent pack or missing boots is worth that.
    if (committed(zone) && bootsReady && foodHeld(snap) >= FOOD_FLOOR && (!packsStrikes(snap) || strikesLeft(snap))) {
        if (!worn(snap, ITEM.CLIMBING_BOOTS)) {
            return wearBoots();
        }
        // Armour taken off for the spells goes back on once nothing is left to shoot.
        const carried = shoots(snap) ? [] : fightGear(snap).filter(name => held(snap, name));
        if (carried.length > 0) {
            return wearAll(carried);
        }
        return null;
    }

    if (!snap.bankKnown) {
        return scanBank();
    }

    const keep = keepSet(snap);
    if ([...snap.inv.keys()].some(name => !keep.includes(name))) {
        return { kind: 'deposit', keep, bank: FALADOR_WEST_BANK, exactKeep: true };
    }

    // One visit: Tenzing is 40 tiles west and the bank is east.
    const fromBank: { name: string; qty: number }[] = [];
    // One purchase, a standing float would mean a bank trip for 12gp of change.
    const needsBootMoney = !bootsReady && banked(snap, ITEM.CLIMBING_BOOTS) === 0;
    if (needsBootMoney && heldCount(snap, ITEM.COINS) < COIN_FLOAT && banked(snap, ITEM.COINS) > 0) {
        fromBank.push({
            name: ITEM.COINS,
            qty: Math.min(COIN_FLOAT - heldCount(snap, ITEM.COINS), banked(snap, ITEM.COINS))
        });
    }
    if (!bootsReady && banked(snap, ITEM.CLIMBING_BOOTS) > 0) {
        fromBank.push({ name: ITEM.CLIMBING_BOOTS, qty: 1 });
    }
    // A loadout names what you want; the bank may not have it.
    const missing: string[] = [];
    for (const name of fightGear(snap)) {
        if (held(snap, name)) {
            continue;
        }
        if (banked(snap, name) > 0) {
            fromBank.push({ name, qty: 1 });
        } else {
            missing.push(name);
        }
    }
    // Optional. The quest is winnable on food alone.
    let wantPotions = PRAYER_POTION_TARGET - potionsHeld(snap);
    for (const name of PRAYER_POTIONS) {
        if (wantPotions <= 0) {
            break;
        }
        const available = banked(snap, name);
        if (available > 0) {
            const take = Math.min(wantPotions, available);
            fromBank.push({ name, qty: take });
            wantPotions -= take;
        }
    }

    const have = foodHeld(snap);
    if (have < FOOD_TARGET) {
        for (const name of foodNames()) {
            const available = banked(snap, name);
            if (available > 0) {
                fromBank.push({ name, qty: Math.min(FOOD_TARGET - have, available) });
                break;
            }
        }
    }
    if (fromBank.length > 0) {
        return withdraw(fromBank);
    }

    // Wear it here; the detour to Tenzing is 40 tiles of carrying it.
    const toWear = fightGear(snap).filter(name => held(snap, name));
    if (toWear.length > 0) {
        return wearAll(toWear);
    }

    if (!bootsReady) {
        if (heldCount(snap, ITEM.COINS) < BOOT_COST) {
            return waitStep(`need ${BOOT_COST} gp for Climbing boots — bank has none`);
        }
        return custom('buy Climbing boots from Tenzing (12gp)', buyBoots);
    }
    if (!worn(snap, ITEM.CLIMBING_BOOTS)) {
        return wearBoots();
    }

    if (foodHeld(snap) === 0) {
        return waitStep(`no combat food in the bank (tried ${foodNames().join(', ')})`);
    }
    // Missing armour is survivable; a missing weapon is not worth walking up for.
    const weapon = weaponOf(QuestLoadout.current);
    if (weapon !== null && missing.some(name => name.toLowerCase() === weapon.toLowerCase())) {
        return waitStep(`loadout weapon '${weapon}' is not in the bank`);
    }
    if (takesKit(snap) && !wearingSlot(snap, GEAR_SLOTS[0]!.kinds)) {
        return waitStep('no melee weapon — put one in your loadout, or bank one');
    }
    return null;
}

/** `prepare`, then what Dad and the general take on top of it. */
function fightKit(snap: QuestSnapshot, zone: TrollZone, dadStands: boolean): QuestStep | null {
    if (!committed(zone) && Skills.level('thieving') < GUARD_THIEVING && !couldBeatGuards(snap, plannedGear(snap))) {
        return waitStep(`need Thieving ${GUARD_THIEVING} for the cell keys — a woken guard beats this account`);
    }
    return prepare(snap, zone) ?? trollSupplies(snap, styles(snap), dadStands, keepSet(snap));
}

// Custom steps

/** The guard's eleven, with room for the walk of a tick that reads him awake. */
const DOZE_TICKS = 14;

const WALK = { radius: 4, attempts: 4, timeoutMs: 300_000 } as const;

async function walkTo(tile: Tile, radius: number, log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here && here.level === tile.level && tile.distanceTo(here) <= radius) {
        return true;
    }
    return Traversal.walkResilient(tile, { ...WALK, radius, log });
}

/** Mountain side of the troll pass, where the thrower gauntlet begins. */
const CAVE_MOUTH = new Tile(2908, 3654, 0);
/** troll_thrower attackrange is 8; arm a little before they can start. */
const THROWER_RANGE = 11;

// Why: 5 thrower trolls between the cave exit and the stronghold door open on sight at 8 tiles, and a walk never fights back, so the crossing is pure damage Protect from Missiles blocks outright.
// Why: prayer drains per tick, and held from Falador it empties the bar before the level-113 general is in sight.
// Why: the crossing is its own leg with the prayer following the throwers: up while one is in range, down once the last is behind us, about 40 tiles before the door.

/** Walk to the stronghold under a threat-tracking protection prayer. */
async function walkToStronghold(tile: Tile, radius: number, log: (m: string) => void): Promise<boolean> {
    const zone = trollZone(Game.tile());
    if (zone === 'stronghold') {
        return walkTo(tile, radius, log);
    }
    if (zone !== 'mountain' && !(await walkTo(CAVE_MOUTH, 3, log))) {
        return false;
    }
    const throwerNear = (): boolean =>
        Npcs.query().name('Thrower Troll').within(THROWER_RANGE).nearest() !== null;
    return protectedWalk('missiles', throwerNear, () => walkTo(tile, radius, log));
}

async function buyBoots(log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains(ITEM.CLIMBING_BOOTS) || Equipment.contains(ITEM.CLIMBING_BOOTS)) {
        return true;
    }
    if (Inventory.count(ITEM.COINS) < BOOT_COST) {
        log(`need ${BOOT_COST} coins for Climbing boots`);
        return false;
    }
    // Radius 1: Tenzing is inside his hut, and any wider radius is satisfied on the doorstep with the shut door in the way.
    if (!(await walkTo(TILE.TENZING, 1, log))) {
        return false;
    }
    const before = Inventory.count(ITEM.CLIMBING_BOOTS);
    // Why: judge by the boots; Tenzing's shop loop often leaves an objbox up, so `talkChoosingBy` reports failure for a talk that already handed them over and the retry walks the leg twice.
    await talkChoosingBy(TENZING_BOOTS.npc, TENZING_DONE_RULES, TENZING_BOOTS.prefer, log);
    return Execution.delayUntil(() => Inventory.count(ITEM.CLIMBING_BOOTS) > before, 8000);
}

/** The arena from end to end. */
const ARENA_SPAN = 30;
/** Ticks to shoot Dad in: longer than he stays in his arena. */
const DAD_GUARD = 1200;
/** Ticks to shoot a general in: 777 casts at Magic 1. */
const GENERAL_GUARD = 4200;

// Why: below 20 hitpoints `defeat_dad` fires, setting the quest stage, healing Dad to full and offering a forfeit dialogue.
// Why: draining that dialogue is the win condition; leaving it up loses the win.

/** Fight Dad to his forfeit and drain the dialogue. */
async function fightDad(casting: boolean, log: (m: string) => void): Promise<boolean> {
    if (!(await (casting ? walkTo(COVERS.dad.stands[0], 0, log) : walkTo(TILE.DAD, 6, log)))) {
        return false;
    }
    let forfeited = false;
    let seen = false;
    const find = (): ReturnType<typeof attackable> => {
        const npc = attackable('Dad', ARENA_SPAN);
        if (npc) {
            seen = true;
        }
        return npc;
    };
    return fight(
        {
            what: 'Dad',
            target: find,
            // Why: the Arena Exit re-adds him while the quest is below stage 20, and the Arena Entrance only spawns him once, so the Exit is the way back after a resume.
            // Why: a Dad whose fight was broken off refuses spells until he leaves the arena, and the Exit sends out a fresh one, which an account that shoots must run from at once.
            onMissing: async () => {
                log('no Dad to fight in the arena — poking the Arena Exit to bring him back');
                if (!(await walkTo(new Tile(2916, 3628, 0), 1, log))) {
                    return false;
                }
                const exit = Locs.query().name('Arena Exit').action('Open').within(6).nearest();
                if (exit) {
                    await exit.interact('Open');
                    await Execution.delayTicks(3);
                }
                return !casting;
            },
            // The death path also sets the stage, so a Dad who vanished after we engaged counts as a win.
            won: () => forfeited || (!casting && seen && attackable('Dad', ARENA_SPAN) === null && !Game.inCombat()),
            onDialogue: () => {
                forfeited = true;
            },
            dialogue: ["I'll be going now."],
            ...(casting ? { cover: COVERS.dad, guard: DAD_GUARD } : { guard: 600 })
        },
        log
    );
}

async function takeGround(name: string, log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains(name)) {
        return true;
    }
    const drop = GroundItems.query().name(name).within(12).nearest();
    if (!drop) {
        return false;
    }
    log(`taking ${name}`);
    if (!(await drop.interact('Take'))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.contains(name), 8000);
}

/** Goes to a general and brings back his key. `armour` is worn past the throwers, and the fight takes off again what spoils its spells. */
async function huntGeneral(casting: boolean, armour: readonly string[], log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains(ITEM.PRISON_KEY) || (await takeGround(ITEM.PRISON_KEY, log))) {
        return true;
    }
    if (armour.length > 0 && trollZone(Game.tile()) !== 'stronghold') {
        log(`wearing ${armour.join(', ')} for the Thrower Trolls`);
        await putOn(armour, log);
    }
    const approach = (): Promise<boolean> =>
        casting ? walkToStronghold(COVERS.trollGeneral.stands[0], 0, log) : walkToStronghold(TILE.GENERAL, 5, log);
    if (!(await approach())) {
        return false;
    }
    const keyIsOurs = (): boolean =>
        Inventory.contains(ITEM.PRISON_KEY) || GroundItems.query().name(ITEM.PRISON_KEY).within(12).nearest() !== null;
    const ok = await fight(
        {
            what: 'Troll General',
            target: casting ? followFoe(COVERS.trollGeneral.ids) : () => attackable('Troll General', 12),
            won: keyIsOurs,
            // Cowardly hunt mode: they never open on us, so a missing general is a respawn wait.
            onMissing: approach,
            ...(casting ? { cover: COVERS.trollGeneral, guard: GENERAL_GUARD } : { guard: 900 })
        },
        log
    );
    if (!ok) {
        return false;
    }
    return takeGround(ITEM.PRISON_KEY, log);
}

/** The prison door is a baked crossing: walking to the cells unlocks it. */
async function enterPrison(log: (m: string) => void): Promise<boolean> {
    return walkToStronghold(TILE.PRISON_LANDING, 3, log);
}

// Why: a woken guard gives up eight tiles from his post and sleeps again eleven ticks after the last blow, so an account he would beat walks up the corridor and comes back to the pocket.
async function letDoze(guard: string, log: (m: string) => void): Promise<boolean> {
    log(`${guard} is awake — waiting out of his reach until he sleeps`);
    if (!(await walkTo(TILE.CELL_RETREAT, 2, log))) {
        return false;
    }
    for (let tick = 0; tick < DOZE_TICKS && !EventSignal.pending(); tick++) {
        await Sustain.run();
        await Execution.delayTicks(1);
    }
    return !EventSignal.pending();
}

// Why: cell keys sit on the belts of 2 sleeping guards, and pickpocketing is the quiet way.
// Why: a failed steal wakes the guard and killing the woken guard drops the same key, so neither outcome is a dead end.

/** Take a cell key off a sleeping guard. `fights` is false for an account that a woken one would beat. */
export async function stealCellKey(guard: string, key: string, stand: Tile, log: (m: string) => void, fights: boolean): Promise<boolean> {
    if (!fights) {
        Game.setAutoRetaliate(false);
    }
    for (let attempt = 0; attempt < 25; attempt++) {
        if (Inventory.contains(key) || (await takeGround(key, log))) {
            return true;
        }
        if (!(await walkTo(stand, 2, log))) {
            return false;
        }
        const sleeping = Npcs.query().name(guard).action('Pickpocket').within(6).nearest();
        if (sleeping && Skills.effective('thieving') >= GUARD_THIEVING) {
            const before = Inventory.count(key);
            if (await sleeping.interact('Pickpocket')) {
                if (await Execution.delayUntil(() => Inventory.count(key) > before, 5000)) {
                    log(`pickpocketed ${guard} for ${key}`);
                    return true;
                }
            }
            await Execution.delayTicks(2);
            continue;
        }
        // Awake (or Thieving too low): put it down and take the key off the floor.
        const woken = attackable(guard, 8);
        if (!woken) {
            await Execution.delayTicks(2);
            continue;
        }
        if (!fights) {
            if (!(await letDoze(guard, log))) {
                return false;
            }
            continue;
        }
        await fight(
            {
                what: guard,
                target: () => attackable(guard, 8),
                won: () =>
                    Inventory.contains(key) || GroundItems.query().name(key).within(8).nearest() !== null,
                guard: 400
            },
            log
        );
    }
    log(`could not get ${key} from ${guard}`);
    return false;
}

export async function unlockCell(key: string, door: Tile, stand: Tile, log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(stand, 1, log))) {
        return false;
    }
    const cell = Locs.query()
        .name('Cell Door')
        .action('Unlock')
        .where(l => l.tile().x === door.x && l.tile().z === door.z)
        .nearest();
    if (!cell) {
        log(`no Cell Door to Unlock at (${door.x},${door.z})`);
        return false;
    }
    const before = Inventory.count(key);
    if (!(await cell.interact('Unlock'))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.count(key) < before, 8000);
}

const GODRIC_DOOR = new Tile(2832, 10078, 0);
const EADGAR_DOOR = new Tile(2832, 10082, 0);

// Why: freeing Godric advances the stage and `decide()` then walks out to Dunstan, so anything optional happens first.
// Why: Eadgar is optional here and required for Eadgar's Ruse, which is worth one pickpocket while standing here.

/** Free both prisoners, Eadgar before Godric. */
async function freePrisoners(freedEadgar: boolean, fights: boolean, log: (m: string) => void): Promise<boolean> {
    if (!(await walkToStronghold(TILE.PRISON_LANDING, 4, log))) {
        return false;
    }
    if (!freedEadgar) {
        if (await stealCellKey('Berry', ITEM.CELL_KEY_2, TILE.EADGAR_CELL, log, fights)) {
            if (!(await unlockCell(ITEM.CELL_KEY_2, EADGAR_DOOR, TILE.EADGAR_CELL, log))) {
                log("could not open Mad Eadgar's cell — carrying on to Godric");
            }
        } else {
            log('could not free Mad Eadgar — carrying on to Godric');
        }
    }
    if (!(await stealCellKey('Twig', ITEM.CELL_KEY_1, TILE.GODRIC_CELL, log, fights))) {
        return false;
    }
    return unlockCell(ITEM.CELL_KEY_1, GODRIC_DOOR, TILE.GODRIC_CELL, log);
}

// decide

export function decide(snap: QuestSnapshot): QuestStep {
    const stage = stageOf(snap);
    if (snap.journal === 'complete' || (stage ?? 0) >= TROLL_STAGE.COMPLETE) {
        return { kind: 'done' };
    }
    if (snap.journal === 'unknown') {
        return waitForJournal();
    }
    if (stage === undefined) {
        return waitStep('Troll Stronghold journal stage unavailable');
    }
    if (stage === TROLL_STAGE.NOT_STARTED && Quests.status('Death Plateau') !== 'complete') {
        return waitStep('Death Plateau must be complete before Troll Stronghold');
    }

    const zone = trollZone(snap.tile);

    if (stage === TROLL_STAGE.NOT_STARTED) {
        return fightKit(snap, 'mainland', true) ?? talkTo(DENULTH_START);
    }
    if (stage === TROLL_STAGE.STARTED) {
        return fightKit(snap, zone, true) ?? custom('defeat Dad in the troll arena', log => fightDad(shoots(snap), log));
    }
    if (stage === TROLL_STAGE.DEFEATED_DAD && held(snap, ITEM.PRISON_KEY)) {
        return prepare(snap, zone) ?? custom('unlock the troll prison', enterPrison);
    }
    if (stage === TROLL_STAGE.DEFEATED_DAD) {
        return fightKit(snap, zone, false) ?? custom('kill a Troll General for the Prison key', log => huntGeneral(shoots(snap), armourTakenOff(snap), log));
    }
    if (stage === TROLL_STAGE.ENTERED_PRISON) {
        // A resume can land here from anywhere, a death sends you to Lumbridge, and the prison needs the boots on.
        const prep = prepare(snap, zone);
        if (prep) {
            return prep;
        }
        const freedEadgar = hasFlag(snap.progress, TROLL_FLAG.FREED_EADGAR);
        return custom(
            freedEadgar ? 'free Godric from his cell' : 'free Mad Eadgar and Godric from their cells',
            log => freePrisoners(freedEadgar, beatsGuards(snap), log)
        );
    }
    if (stage === TROLL_STAGE.FREED_GODRIC) {
        return talkTo(DUNSTAN_FINISH);
    }
    return waitStep(`unrecognized Troll Stronghold stage ${stage}`);
}

function warnTrollStrongholdReadiness(): string | null {
    const bits: string[] = [];
    if (Skills.level('agility') < 15) {
        bits.push('Agility 15 is required for the secret-way rocks');
    }
    if (Skills.level('thieving') < GUARD_THIEVING) {
        bits.push(`Thieving ${GUARD_THIEVING} steals the cell keys; below it both guards have to be killed`);
    }
    return bits.length > 0 ? `Troll Stronghold: ${bits.join('; ')}` : null;
}

export const trollstronghold: QuestModule = {
    record: questRecord('troll'),
    pray: { protect: 'melee', potions: 2, optional: true },
    autoRetaliate: snap => takesKit(snap) && !shoots(snap),
    bank: FALADOR_WEST_BANK,
    grind: ['Dad', 'Troll General', 'Twig', 'Berry'],
    tools: [
        'coins',
        'climbing boots',
        'prison key',
        'cell key 1',
        'cell key 2',
        ...STRIKE_RUNES,
        ...STRIKE_STAVES,
        ...COMBAT_FOODS.map(f => f.toLowerCase())
    ],
    ownsInventory: true,
    readProgress: readTrollStrongholdProgress,
    sustain: { foods: PACKED_FOODS, eatBelowHp: 0.6 },
    coinFloat: COIN_FLOAT,
    warnReadiness: warnTrollStrongholdReadiness,
    decide
};

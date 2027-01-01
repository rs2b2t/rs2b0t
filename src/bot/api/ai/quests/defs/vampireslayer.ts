import { customStep, prepareItem, talkTo, waitForJournal, waitStep } from '../engine/questSteps.js';
import { Modals } from '../../../ui/widgets/Modals.js';
import { findSceneTarget } from '../exec/prompts.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import Tile from '../../../../geometry/Tile.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { Skills } from '../../../skills/Skills.js';
import { Locs } from '../../../locs/Locs.js';
import { Npcs } from '../../../npcs/Npcs.js';
import { Prayer } from '../../../prayer/Prayer.js';
import { Traversal } from '../../../walking/Traversal.js';
import { questRecord } from '../data/quests.js';
import { bankedId, bankedName as banked, hasName as held, heldId, heldName as heldCount, wornName as worn } from '../engine/snapshotItems.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../engine/types.js';
import { talkThrough, type NpcStop } from '../exec/primitives.js';
import { GARLIC, MORGAN_STAIRS_TOP, takeGarlic } from '../exec/garlic.js';
import { QuestFood } from '../food.js';
import { PRAYER_FLOOR, PRAYER_POTION_IDS, prayerUpkeep } from '../prayer.js';

export const VAMPIRE_SLAYER_STAGE = {
    NOT_STARTED: 0,
    STARTED: 1,
    SPOKEN_TO_HARLOW: 2,
    COMPLETE: 3
} as const;

export function parseVampireSlayerJournal(lines: readonly string[] | string): number | undefined {
    const text = (typeof lines === 'string' ? lines : lines.join(' '))
        .replace(/@[a-z0-9]{3}@/gi, ' ')
        .replace(/[|\s]+/g, ' ')
        .trim()
        .toLowerCase();

    if (text.includes('quest complete!')) return VAMPIRE_SLAYER_STAGE.COMPLETE;
    if (text.includes('i have spoken to dr harlow') || text.includes('dr harlow gave me a stake')) {
        return VAMPIRE_SLAYER_STAGE.SPOKEN_TO_HARLOW;
    }
    if (text.includes('i need to speak to dr harlow')) return VAMPIRE_SLAYER_STAGE.STARTED;
    if (text.includes('i can start this quest')) return VAMPIRE_SLAYER_STAGE.NOT_STARTED;
    return undefined;
}

async function readVampireSlayerStage(): Promise<number | undefined> {
    const status = Quests.status('Vampire Slayer');
    if (status === 'complete') return VAMPIRE_SLAYER_STAGE.COMPLETE;
    if (status === 'notStarted') return VAMPIRE_SLAYER_STAGE.NOT_STARTED;
    if (status !== 'inProgress') return undefined;

    const lines = await Quests.journal('Vampire Slayer');
    const stage = parseVampireSlayerJournal(lines);
    await Modals.closeIfOpen();
    return stage;
}

const ITEM = {
    BEER: 'Beer',
    GARLIC,
    HAMMER: 'Hammer',
    STAKE: 'Stake',
    SWORD: 'Black sword',
    KEBAB: 'Kebab'
} as const;

const BEER_ID = 1917;
const COUNT_DRAYNOR_ID = 757;
const COFFIN_CLOSED_ID = 2614;

const COIN_FLOAT = 5000;
const COIN_RESERVE = 2000;
const BEER_GP = 2;
const HAMMER_GP = 100;
const SWORD_GP = 1000;

const DRAYNOR_BANK = new Tile(3093, 3243, 0);
// Why: a Defence 1, 29 HP account fighting on food died to the Count four times running; Protect from Melee blocks his hits, so it stands in for the levels.
const COUNT_FLOOR = { defence: 20, hitpoints: 30, protectMelee: 43 } as const;
const JOLLY_BOAR = new Tile(3277, 3490, 0);
const VARROCK_GENERAL = { npc: 'Shop keeper', anchor: new Tile(3218, 3415, 0) };
const VARROCK_SWORDS = { npc: 'Shop keeper', anchor: new Tile(3203, 3397, 0) };
const MANOR_STAIRS_DOWN = new Tile(3115, 3357, 0);
const CRYPT_ARRIVAL = new Tile(3077, 9771, 0);
const CRYPT_STAIRS_UP = new Tile(3077, 9768, 0);
const COFFIN = new Tile(3077, 9775, 0);

const MORGAN: NpcStop = {
    npc: 'Morgan',
    anchor: new Tile(3098, 3268, 0),
    leash: 5,
    prefer: ["Ok, I'm up for an adventure."]
};

const HARLOW_FIRST: NpcStop = {
    npc: 'Dr Harlow',
    anchor: new Tile(3277, 3492, 0),
    leash: 5,
    prefer: ['Morgan needs your help']
};

const HARLOW_STAKE: NpcStop = {
    ...HARLOW_FIRST,
    prefer: ['Ok mate.']
};

const SAFE_WEAPONS = ['Black sword', 'Steel sword', 'Iron sword', 'Bronze sword'] as const;
const PRAYER_DOSES = ['Prayer potion(4)', 'Prayer potion(3)', 'Prayer potion(2)', 'Prayer potion(1)'] as const;
const BANK_FOODS = [
    'Shark',
    'Lobster',
    'Swordfish',
    'Tuna',
    'Salmon',
    'Trout',
    'Bread',
    'Cooked meat',
    'Cooked chicken',
    'Cake',
    ITEM.KEBAB
] as const;

type VampireSlayerArea = 'morganUpper' | 'crypt' | 'mainland' | 'unknown';

export function vampireSlayerArea(tile: QuestSnapshot['tile']): VampireSlayerArea {
    if (!tile) return 'unknown';
    if (tile.level === 1 && tile.x >= 3088 && tile.x <= 3110 && tile.z >= 3255 && tile.z <= 3280) {
        return 'morganUpper';
    }
    if (tile.level === 0 && tile.x >= 3040 && tile.x <= 3140 && tile.z >= 9700 && tile.z <= 9850) {
        return 'crypt';
    }
    if (tile.level === 0 && tile.z < 5000) return 'mainland';
    return 'unknown';
}

function foodNames(): string[] {
    const configured = QuestFood.name?.trim();
    const names = [configured, ...BANK_FOODS].filter((name): name is string => Boolean(name));
    return [...new Map(names.map(name => [name.toLowerCase(), name])).values()];
}

function exactKeep(): string[] {
    return [
        'coins',
        ITEM.BEER.toLowerCase(),
        ITEM.GARLIC.toLowerCase(),
        ITEM.HAMMER.toLowerCase(),
        ITEM.STAKE.toLowerCase(),
        ...SAFE_WEAPONS.map(name => name.toLowerCase()),
        ...PRAYER_DOSES.map(name => name.toLowerCase()),
        ...foodNames().map(name => name.toLowerCase())
    ];
}

function scanBank(): QuestStep {
    return { kind: 'scanBank', bank: DRAYNOR_BANK };
}

function withdraw(items: { name: string; id?: number; qty: number }[]): QuestStep {
    return { kind: 'withdraw', items, bank: DRAYNOR_BANK };
}

function makeSpace(snap: QuestSnapshot, slots: number): QuestStep | null {
    if (snap.freeSlots === undefined || snap.freeSlots >= slots) return null;
    const keep = exactKeep();
    if ([...snap.inv.keys()].some(name => !keep.includes(name))) {
        return { kind: 'deposit', keep, bank: DRAYNOR_BANK, exactKeep: true };
    }
    // Why: a restart can hold nothing but an oversized pile of valid supplies or food and the generic deposit can't keep quantities, so bank everything but coins and withdraw 1 clean loadout.
    return { kind: 'deposit', keep: ['coins'], bank: DRAYNOR_BANK, exactKeep: true };
}

function normalizePack(snap: QuestSnapshot): QuestStep | null {
    const keep = exactKeep();
    return [...snap.inv.keys()].some(name => !keep.includes(name))
        ? { kind: 'deposit', keep, bank: DRAYNOR_BANK, exactKeep: true }
        : null;
}

/** Coins from the bank up to the float, or nothing when the pack pays `price` and the bank is empty. */
function sourceCoins(snap: QuestSnapshot, price: number): QuestStep | null {
    const inPack = heldCount(snap, 'Coins');
    // One 5k withdrawal covers the beer, hammer, sword and kebabs; don't cross the map to refill a couple of coins.
    if (inPack >= COIN_RESERVE) return null;
    const inBank = banked(snap, 'Coins');
    // Why: a new account may own less than the reserve, and waiting for more coins never brings any.
    if (inBank <= 0) return inPack >= price ? null : waitStep('need coins for Vampire Slayer supplies');
    const space = inPack === 0 ? makeSpace(snap, 1) : null;
    return space ?? withdraw([{ name: 'Coins', qty: Math.min(COIN_FLOAT - inPack, inBank) }]);
}

function sourceBankedOr(
    snap: QuestSnapshot,
    name: string,
    fallback: () => QuestStep
): QuestStep | null {
    if (held(snap, name)) return null;
    if (banked(snap, name) > 0) {
        return makeSpace(snap, 1) ?? withdraw([{ name, qty: 1 }]);
    }
    return fallback();
}

function heldSafeWeapon(snap: QuestSnapshot): string | null {
    return SAFE_WEAPONS.find(name => held(snap, name)) ?? null;
}

function wornWeapon(snap: QuestSnapshot): boolean {
    if (SAFE_WEAPONS.some(name => worn(snap, name))) return true;
    return [...snap.worn].some(name => /(?:sword|scimitar|dagger|mace|battleaxe|warhammer|spear|halberd|whip|axe)$/.test(name));
}

function bankWeapon(snap: QuestSnapshot): string | null {
    return SAFE_WEAPONS.find(name => banked(snap, name) > 0) ?? null;
}

async function leaveMorganUpper(log: (message: string) => void): Promise<boolean> {
    if (Game.tile()?.level !== 1) return true;
    // Why: the upper staircase's map tile is blocked by its own collision shape, so on a restart the loaded staircase is clicked before navigation is asked for an impossible route.
    const visible = Locs.query().name('Staircase').action('Climb-down').within(8).nearest();
    if (visible) {
        if (!(await visible.interact('Climb-down'))) return false;
        return Execution.delayUntil(() => Game.tile()?.level === 0, 8000);
    }
    if (!(await Traversal.walkResilient(MORGAN_STAIRS_TOP, { radius: 2, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    const stairs = Locs.query().name('Staircase').action('Climb-down').within(6).nearest();
    if (!stairs || !(await stairs.interact('Climb-down'))) {
        log("Morgan's Staircase did not offer Climb-down");
        return false;
    }
    return Execution.delayUntil(() => Game.tile()?.level === 0, 8000);
}

async function buyBeer(log: (message: string) => void): Promise<boolean> {
    if (Inventory.contains(BEER_ID)) return true;
    if (!(await Traversal.walkResilient(JOLLY_BOAR, { radius: 3, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    const before = Inventory.count(BEER_ID);
    if (!(await talkThrough('Bartender', ["I'll have a beer please."], log))) return false;
    return Execution.delayUntil(() => Inventory.count(BEER_ID) > before, 6000);
}

async function eatFood(): Promise<boolean> {
    const allowed = new Set(foodNames().map(name => name.toLowerCase()));
    const food = Inventory.items().find(item => item.name !== null
        && allowed.has(item.name.toLowerCase())
        && item.actions().some(action => /^(eat|drink)$/i.test(action)));
    if (!food) return false;
    const action = food.actions().find(op => /^(eat|drink)$/i.test(op));
    if (!action) return false;
    const beforeCount = Inventory.items().length;
    const beforeHp = Skills.effective('hitpoints');
    if (!(await food.interact(action))) return false;
    return Execution.delayUntil(
        () => Inventory.items().length < beforeCount || Skills.effective('hitpoints') !== beforeHp,
        4000
    );
}

async function leaveCrypt(log: (message: string) => void): Promise<boolean> {
    if (vampireSlayerArea(Game.tile()) !== 'crypt') return true;
    if (!(await Traversal.walkResilient(CRYPT_STAIRS_UP, { radius: 2, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    const stairs = Locs.query().name('Stairs').action('Walk-Up').within(6).nearest();
    if (!stairs || !(await stairs.interact('Walk-Up'))) {
        log('the crypt Stairs did not offer Walk-Up');
        return false;
    }
    return Execution.delayUntil(() => vampireSlayerArea(Game.tile()) !== 'crypt', 8000);
}

async function enterCrypt(log: (message: string) => void): Promise<boolean> {
    if (vampireSlayerArea(Game.tile()) === 'crypt') return true;
    if (!(await Traversal.walkResilient(MANOR_STAIRS_DOWN, { radius: 2, attempts: 5, timeoutMs: 240_000, log }))) {
        return false;
    }
    const stairs = Locs.query().name('Stairs').action('Walk-Down').within(7).nearest();
    if (!stairs || !(await stairs.interact('Walk-Down'))) {
        log('the manor Stairs did not offer Walk-Down');
        return false;
    }
    return Execution.delayUntil(() => {
        const tile = Game.tile();
        return vampireSlayerArea(tile) === 'crypt' && CRYPT_ARRIVAL.distanceTo(tile!) <= 8;
    }, 10_000);
}

async function drinkPrayerDose(): Promise<boolean> {
    const dose = Inventory.items().find(item => PRAYER_POTION_IDS.includes(item.id));
    if (!dose) return false;
    const before = Prayer.points();
    if (!(await dose.interact('Drink'))) return false;
    return Execution.delayUntil(() => Prayer.points() > before, 4000);
}

function livePrayerAction(): CountPrayerAction {
    const levels = { defence: Skills.level('defence'), hitpoints: Skills.level('hitpoints'), prayerLevel: Prayer.max() };
    const doses = Inventory.items().filter(item => PRAYER_POTION_IDS.includes(item.id)).length;
    return countPrayerAction(levels, Prayer.points(), doses);
}

function liveCount() {
    return Npcs.query().where(npc => npc.id === COUNT_DRAYNOR_ID && !npc.targetsAnotherPlayer()).within(12).nearest();
}

async function fightCount(log: (message: string) => void): Promise<boolean> {
    if (vampireSlayerArea(Game.tile()) !== 'crypt') {
        await enterCrypt(log);
        return false;
    }

    while (Skills.hpFraction() < 0.9 && Inventory.items().some(item => item.actions().some(op => /^(eat|drink)$/i.test(op)))) {
        if (!(await eatFood())) break;
    }

    if (!(await Traversal.walkResilient(COFFIN, { radius: 3, attempts: 3, timeoutMs: 60_000, log }))) {
        return false;
    }
    let count = liveCount();
    if (!count) {
        let prayer = livePrayerAction();
        while (prayer === 'drink') {
            if (!(await drinkPrayerDose())) return false;
            prayer = livePrayerAction();
        }
        if (prayer === 'hold') {
            log(`Protect from Melee has ${Prayer.points()} prayer points and no dose, so Count Draynor's Coffin stays shut`);
            return false;
        }
        const coffin = await findSceneTarget(() => Locs.query().where(loc => loc.id === COFFIN_CLOSED_ID).action('Open').within(7).nearest(), 2);
        if (!coffin) {
            log('waiting for Count Draynor\'s Coffin to close');
            return false;
        }
        if (!(await coffin.interact('Open'))) return false;
        await Execution.delayUntil(() => liveCount() !== null, 10_000);
        count = liveCount();
    }
    if (!count) {
        log('Count Draynor did not emerge from the Coffin');
        return false;
    }

    const deadline = performance.now() + 180_000;
    while (performance.now() < deadline) {
        if (Quests.status('Vampire Slayer') === 'complete') return true;
        if (Skills.hpFraction() < 0.6) await eatFood();
        else await prayerUpkeep();

        count = liveCount();
        if (!count) {
            return Execution.delayUntil(() => Quests.status('Vampire Slayer') === 'complete', 12_000);
        }
        if (!Game.inCombat()) {
            if (!(await count.interact('Attack'))) return false;
            await Execution.delayUntil(() => Game.inCombat() || liveCount() === null, 5000);
        }
        await Execution.delayTicks(1);
    }
    log('Count Draynor fight exceeded three minutes');
    return false;
}

// Why: a free quest is fought at low level against low-level things, so food is not what makes the loadout complete; the run still eats whatever it happens to carry.
function completeCombatLoadout(snap: QuestSnapshot): boolean {
    return held(snap, ITEM.STAKE)
        && held(snap, ITEM.GARLIC)
        && held(snap, ITEM.HAMMER)
        && wornWeapon(snap);
}

function stageTwo(snap: QuestSnapshot, area: VampireSlayerArea): QuestStep {
    if (area === 'crypt' && !completeCombatLoadout(snap)) {
        return customStep('leave the crypt to recover supplies', leaveCrypt);
    }
    if (area === 'morganUpper') {
        return held(snap, ITEM.GARLIC)
            ? customStep("leave Morgan's upper floor", leaveMorganUpper)
            : customStep("take garlic from Morgan's cupboard", takeGarlic);
    }
    if (area === 'unknown') return waitStep('return to the mainland to resume Vampire Slayer');
    if (!snap.bankKnown) return scanBank();
    const normalize = normalizePack(snap);
    if (normalize) return normalize;

    if (!held(snap, ITEM.STAKE)) {
        if (banked(snap, ITEM.STAKE) > 0) {
            return makeSpace(snap, 1) ?? withdraw([{ name: ITEM.STAKE, qty: 1 }]);
        }
        const heldBeer = snap.invIds ? heldId(snap, BEER_ID) : heldCount(snap, ITEM.BEER);
        if (heldBeer > 0) return talkTo(HARLOW_STAKE);
        const bankedBeer = snap.bankIds ? bankedId(snap, BEER_ID) : banked(snap, ITEM.BEER);
        if (bankedBeer > 0) {
            return makeSpace(snap, 1) ?? withdraw([{ name: ITEM.BEER, id: BEER_ID, qty: 1 }]);
        }
        const coins = sourceCoins(snap, BEER_GP);
        return coins ?? customStep('buy Dr Harlow a Beer', buyBeer);
    }

    const garlic = sourceBankedOr(snap, ITEM.GARLIC, () => customStep("take garlic from Morgan's cupboard", takeGarlic));
    if (garlic) return garlic;

    const hammer = sourceBankedOr(snap, ITEM.HAMMER, () => {
        const coins = sourceCoins(snap, HAMMER_GP);
        return coins ?? { kind: 'buy', item: ITEM.HAMMER, qty: 1, shop: VARROCK_GENERAL, estGp: HAMMER_GP };
    });
    if (hammer) return hammer;

    if (!wornWeapon(snap)) {
        const weapon = heldSafeWeapon(snap);
        if (weapon) return { kind: 'equip', item: weapon };
        const inBank = bankWeapon(snap);
        if (inBank) return makeSpace(snap, 1) ?? withdraw([{ name: inBank, qty: 1 }]);
        const coins = sourceCoins(snap, SWORD_GP);
        if (coins) return coins;
        return { kind: 'buy', item: ITEM.SWORD, qty: 1, shop: VARROCK_SWORDS, estGp: SWORD_GP };
    }

    const short = countFloorShortfall(snap);
    if (short) {
        return area === 'crypt' ? customStep('leave the crypt until the account can fight the Count', leaveCrypt) : waitStep(short);
    }
    const prayer = countPrayerAction(snap, snap.prayer, prayerDoses(snap));
    if (prayer === 'drink') return customStep('drink a prayer dose before opening the Coffin', drinkPrayerDose);
    if (prayer === 'hold') {
        if (area === 'crypt') return customStep('leave the crypt until Protect from Melee has prayer points', leaveCrypt);
        const potion = PRAYER_DOSES.find(name => banked(snap, name) > 0);
        return potion ? makeSpace(snap, 1) ?? withdraw([{ name: potion, qty: 1 }]) : prepareItem('Prayer potion(3)');
    }
    return customStep('enter the crypt and defeat Count Draynor', fightCount);
}

/** Why the account should not fight the Count yet; null when Protect from Melee holds or the levels are unread. */
export function countFloorShortfall(snap: QuestSnapshot): string | null {
    const { defence = 0, hitpoints = 0, prayerLevel = 0 } = snap;
    if (defence <= 0 || hitpoints <= 0 || prayerLevel >= COUNT_FLOOR.protectMelee) return null;
    if (defence >= COUNT_FLOOR.defence && hitpoints >= COUNT_FLOOR.hitpoints) return null;
    return `Count Draynor needs Defence ${COUNT_FLOOR.defence} and Hitpoints ${COUNT_FLOOR.hitpoints}, or Prayer ${COUNT_FLOOR.protectMelee}`
        + ` (have ${defence}, ${hitpoints}, ${prayerLevel})`;
}

type CountLevels = Pick<QuestSnapshot, 'defence' | 'hitpoints' | 'prayerLevel'>;

/** Whether the account clears the Count floor only through Protect from Melee. */
function countReliesOnPrayer({ defence = 0, hitpoints = 0, prayerLevel = 0 }: CountLevels): boolean {
    if (defence <= 0 || hitpoints <= 0 || prayerLevel < COUNT_FLOOR.protectMelee) return false;
    return defence < COUNT_FLOOR.defence || hitpoints < COUNT_FLOOR.hitpoints;
}

function prayerDoses(snap: QuestSnapshot): number {
    return PRAYER_DOSES.reduce((sum, name) => sum + heldCount(snap, name), 0);
}

export type CountPrayerAction = 'fight' | 'drink' | 'hold';

// Why: base Prayer 43 with no points can't raise Protect from Melee, so an account let through on the prayer exception would open the Coffin with no protection and only its own Defence and Hitpoints.
/** Whether the Coffin can be opened, needs a prayer dose first, or must stay shut; unread points never hold the fight. */
export function countPrayerAction(levels: CountLevels, points: number | undefined, doses: number): CountPrayerAction {
    if (!countReliesOnPrayer(levels) || points === undefined || points > PRAYER_FLOOR) return 'fight';
    return doses > 0 ? 'drink' : 'hold';
}

export function decide(snap: QuestSnapshot): QuestStep {
    if (snap.journal === 'complete' || (snap.stage ?? 0) >= VAMPIRE_SLAYER_STAGE.COMPLETE) {
        return { kind: 'done' };
    }
    if (snap.journal === 'unknown') return waitForJournal();
    if (snap.stage === undefined) return waitStep('Vampire Slayer journal stage unavailable');

    const area = vampireSlayerArea(snap.tile);
    if (area === 'crypt') {
        return snap.stage === VAMPIRE_SLAYER_STAGE.SPOKEN_TO_HARLOW
            ? stageTwo(snap, area)
            : customStep('leave the crypt before continuing the quest', leaveCrypt);
    }
    if (area === 'morganUpper') {
        if (snap.stage === VAMPIRE_SLAYER_STAGE.STARTED && !held(snap, ITEM.GARLIC)) {
            return customStep("take garlic from Morgan's cupboard", takeGarlic);
        }
        return customStep("leave Morgan's upper floor", leaveMorganUpper);
    }
    if (area === 'unknown') return waitStep('return to the mainland to resume Vampire Slayer');
    if (!snap.bankKnown) return scanBank();
    const normalize = normalizePack(snap);
    if (normalize) return normalize;

    if (snap.stage === VAMPIRE_SLAYER_STAGE.NOT_STARTED) {
        const short = countFloorShortfall(snap);
        return short ? waitStep(short) : talkTo(MORGAN);
    }
    if (snap.stage === VAMPIRE_SLAYER_STAGE.STARTED) {
        const garlic = sourceBankedOr(snap, ITEM.GARLIC, () => customStep("take garlic from Morgan's cupboard", takeGarlic));
        return garlic ?? talkTo(HARLOW_FIRST);
    }
    if (snap.stage === VAMPIRE_SLAYER_STAGE.SPOKEN_TO_HARLOW) return stageTwo(snap, area);
    return waitStep(`unrecognized Vampire Slayer stage ${snap.stage}`);
}

export const vampireslayer: QuestModule = {
    record: questRecord('vampire'),
    travelArea: tile => DRAYNOR_BANK.distanceTo(tile) <= 2 ? 'draynorBank' : 'unknown',
    pray: { protect: 'melee', potions: 2 },
    bank: DRAYNOR_BANK,
    grind: ['Count Draynor'],
    tools: ['beer', 'garlic', 'hammer', 'stake', 'sword', 'kebab', 'coins'],
    ownsInventory: true,
    readStage: readVampireSlayerStage,
    sustain: { foods: foodNames(), eatBelowHp: 0.6 },
    decide
};

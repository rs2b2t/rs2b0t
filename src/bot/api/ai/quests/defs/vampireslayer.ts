import { customStep, talkTo, waitForJournal, waitStep } from '../engine/questSteps.js';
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
import { Traversal } from '../../../walking/Traversal.js';
import { questRecord } from '../data/quests.js';
import { bankedId, bankedName as banked, hasName as held, heldId, heldName as heldCount, wornName as worn } from '../engine/snapshotItems.js';
import type { QuestModule, QuestSnapshot, QuestStep, FightStep } from '../engine/types.js';
import { runFightStep } from '../exec/fight.js';
import { talkThrough, type NpcStop } from '../exec/primitives.js';
import { GARLIC, MORGAN_STAIRS_TOP, takeGarlic } from '../exec/garlic.js';
import { foeByNpc, type Foe } from '../fight/melee.js';
import { rationStep, type PlannedFight } from '../fight/plan.js';
import { QuestFood } from '../food.js';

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
    KEBAB: 'Kebab'
} as const;

const BEER_ID = 1917;
const COUNT_DRAYNOR_ID = 757;
const COFFIN_CLOSED_ID = 2614;

const COIN_FLOAT = 5000;
const COIN_RESERVE = 2000;

const DRAYNOR_BANK = new Tile(3093, 3243, 0);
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

/** Varrock's swords, best first, with the Attack level each takes. */
const SWORDS: readonly { name: string; id: number; attack: number }[] = [
    { name: 'Black sword', id: 1283, attack: 10 },
    { name: 'Steel sword', id: 1281, attack: 5 },
    { name: 'Iron sword', id: 1279, attack: 1 },
    { name: 'Bronze sword', id: 1277, attack: 1 }
];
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

// Why: `count_draynor_garlic` takes 10 hitpoints, 10 Attack, 10 Strength and 40 Defence off him at the first blow of either side, and garlic in the pack adds 1 to every hit on him.
const count = foeByNpc(COUNT_DRAYNOR_ID)!;
const WEAKENED: Foe = {
    ...count, hitpoints: count.hitpoints - 10, attack: count.attack - 10, strength: count.strength - 10, defence: Math.max(0, count.defence - 40)
};
/** Why: the Coffin adds him for 500 ticks and a few pass before the first swing, so a fight that needs longer never ends. */
const COUNT_FIGHT: PlannedFight = { foe: WEAKENED, extraHit: 1, lasts: 480, flick: true };
const COUNT_STEP: FightStep = {
    kind: 'fight', npc: count.name, npcId: COUNT_DRAYNOR_ID, anchor: COFFIN, radius: 12, pray: 'melee', budgetMs: 320_000, retreat: CRYPT_STAIRS_UP
};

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
        ...SWORDS.map(({ name }) => name.toLowerCase()),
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

function sourceCoins(snap: QuestSnapshot): QuestStep | null {
    const inPack = heldCount(snap, 'Coins');
    // One 5k withdrawal covers the beer, hammer, sword and kebabs; don't cross the map to refill a couple of coins.
    if (inPack >= COIN_RESERVE) return null;
    const inBank = banked(snap, 'Coins');
    if (inBank <= 0) return waitStep('need coins for Vampire Slayer supplies');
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

const wields = (snap: QuestSnapshot) => SWORDS.filter(({ attack }) => (snap.attack ?? Infinity) >= attack).map(({ name }) => name);

function wornWeapon(snap: QuestSnapshot): boolean {
    if (SWORDS.some(({ name }) => worn(snap, name))) return true;
    return [...snap.worn].some(name => /(?:sword|scimitar|dagger|mace|battleaxe|warhammer|spear|halberd|whip|axe)$/.test(name));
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
    if (!liveCount()) {
        const coffin = await findSceneTarget(() => Locs.query().where(loc => loc.id === COFFIN_CLOSED_ID).action('Open').within(7).nearest(), 2);
        if (!coffin) {
            log('waiting for Count Draynor\'s Coffin to close');
            return false;
        }
        if (!(await coffin.interact('Open'))) return false;
        if (!(await Execution.delayUntil(() => liveCount() !== null, 10_000))) {
            log('Count Draynor did not emerge from the Coffin');
            return false;
        }
    }
    return await runFightStep(COUNT_STEP, log)
        && Execution.delayUntil(() => Quests.status('Vampire Slayer') === 'complete', 12_000);
}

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
        const coins = sourceCoins(snap);
        return coins ?? customStep('buy Dr Harlow a Beer', buyBeer);
    }

    const garlic = sourceBankedOr(snap, ITEM.GARLIC, () => customStep("take garlic from Morgan's cupboard", takeGarlic));
    if (garlic) return garlic;

    const hammer = sourceBankedOr(snap, ITEM.HAMMER, () => {
        const coins = sourceCoins(snap);
        return coins ?? { kind: 'buy', item: ITEM.HAMMER, qty: 1, shop: VARROCK_GENERAL, estGp: 100 };
    });
    if (hammer) return hammer;

    if (!wornWeapon(snap)) {
        const swords = wields(snap);
        const weapon = swords.find(name => held(snap, name));
        if (weapon) return { kind: 'equip', item: weapon };
        const inBank = swords.find(name => banked(snap, name) > 0);
        if (inBank) return makeSpace(snap, 1) ?? withdraw([{ name: inBank, qty: 1 }]);
        const coins = sourceCoins(snap);
        if (coins) return coins;
        return { kind: 'buy', item: swords[0]!, qty: 1, shop: VARROCK_SWORDS, estGp: 1000 };
    }

    const rations = rationStep(snap, COUNT_FIGHT, foodNames(), DRAYNOR_BANK);
    if (rations) return area === 'crypt' ? customStep('leave the crypt for more food', leaveCrypt) : rations;
    return customStep('enter the crypt and defeat Count Draynor', fightCount);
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
        return talkTo(MORGAN);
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

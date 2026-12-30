import { VARROCK_ANVIL_STAND } from '../../../../acquisition/ToolAcquire.js';
import { liveQuestPickaxe, questPickaxe } from '../../pickaxe.js';
import { customStep as custom, waitStep } from '../../engine/questSteps.js';
import { UNBANKABLE_IDS } from '../../engine/room.js';
import { findSceneTarget } from '../../exec/prompts.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Bank } from '../../../../bank/Bank.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { Shop } from '../../../../shop/Shop.js';
import { Skills } from '../../../../skills/Skills.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Locs } from '../../../../locs/Locs.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { CLAY_ROCK_IDS, IRON_ROCK_IDS, COAL_ROCK_IDS } from '../../../../../data/miningRocks.js';
import Tile from '../../../../../geometry/Tile.js';
import { talkThrough } from '../../exec/primitives.js';
import { openBankLeg } from '../../exec/steps.js';
import { QuestFood } from '../../food.js';
import { steelBarsForNails } from '../../nails.js';
import { barbarianOutpostPlankSpawns } from '../../data/barbarianOutpost.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';

// Why: 4 of the 7 shopping items are bought; planks only lie on the ground (nearest pile outside Crandor is the Graveyard of Shadows), nails are 2 to a steel bar, and an unfired bowl is clay, water and a potter's wheel.

/** `wildernessPlanks` false fetches them at the Barbarian Outpost, the longer walk that no player can attack on. */
export const DragonSupplies = { wildernessPlanks: true };

export const SUPPLY = {
    /** Hammers, buckets and jugs: any general store, and Falador's is by the bank. */
    GENERAL_STORE: { npc: 'Shop keeper', anchor: new Tile(2955, 3389, 0) },
    /** Silk, 30gp. */
    THESSALIA: { npc: 'Thessalia', anchor: new Tile(3204, 3417, 0) },
    /** Lobster pots, 20gp. */
    GERRANT: { npc: 'Gerrant', anchor: new Tile(3013, 3225, 0) },
    /** The Rising Sun barmaid pours a mind bomb for 2gp; no shop interface. */
    BARMAID: { npc: 'Barmaid', anchor: new Tile(2957, 3371, 0) },
    /** Pickaxes, in the Dwarven Mine itself. */
    NURMOF: { npc: 'Nurmof', anchor: new Tile(2998, 9844, 0) }
} as const;

const SUPPLY_LOC = {
    FOUNTAIN: new Tile(2949, 3381, 0),
    // Why: clay is the Varrock mine beside Thessalia; iron and coal anchors sit in the Dwarven Mine's southern seams (5 iron, 13 coal in one radius) since the 3-rock outcrop by the ladder can't keep up with 6 bars.
    CLAY_ROCKS: new Tile(3181, 3373, 0),
    IRON_ROCKS: new Tile(3040, 9773, 0),
    COAL_ROCKS: new Tile(3042, 9760, 0),
    FURNACE: new Tile(2974, 3369, 0),
    POTTERS_WHEEL: new Tile(3087, 3410, 0),
    /** The nearest free planks: wilderness, level 18-20, over open ground. */
    PLANK_SPAWNS: [
        new Tile(3154, 3659, 0),
        new Tile(3154, 3670, 0),
        new Tile(3148, 3671, 0),
        new Tile(3182, 3669, 0),
        new Tile(3171, 3680, 0)
    ]
} as const;

const SUPPLY_ITEM = {
    JUG: 'Jug',
    JUG_WATER: 'Jug of water',
    CLAY: 'Clay',
    SOFT_CLAY: 'Soft clay',
    STEEL_BAR: 'Steel bar',
    IRON_ORE: 'Iron ore',
    COAL: 'Coal',
    PICKAXE: 'Bronze pickaxe'
} as const;

/** Intermediates that must survive the pre-quest deposit. */
export const SUPPLY_TOOLS: readonly string[] = [
    'jug', 'clay', 'steel bar', 'iron ore', 'coal', 'pickaxe', 'bucket'
];

const walk = (to: Tile, log: (m: string) => void, radius = 2): Promise<boolean> =>
    Traversal.walkResilient(to, { radius, attempts: 3, timeoutMs: 180_000, log });

const sceneLoaded = (): Promise<boolean> =>
    Execution.delayUntil(() => Locs.query().within(10).exists(), 6000);

const buy = (item: string, qty: number, shop: { npc: string; anchor: Tile }, estGp: number): QuestStep =>
    ({ kind: 'buy', item, qty, shop: { npc: shop.npc, anchor: shop.anchor }, estGp });

// Why: no standing coin float; it's topped up every provisioning loop and would put a bank trip between purchases.

/** Fetch spending money only when a leg is about to spend it. */
export async function ensureCoins(need: number, log: (m: string) => void): Promise<boolean> {
    if (Inventory.count('Coins') >= need) {
        return true;
    }
    if (!(await openBankLeg('no bank to draw spending money from', undefined, log))) {
        return false;
    }
    await Bank.withdrawX('Coins', Math.max(need, 2000));
    await Modals.close();
    return Inventory.count('Coins') >= need;
}

/** The barmaid sells through dialogue, so the generic buy step cannot see her. */
async function buyMindBomb(log: (m: string) => void): Promise<boolean> {
    if (!(await ensureCoins(10, log))) {
        log('no coins for a mind bomb');
        return false;
    }
    // Why: she takes the money regardless, and a bomb bought into a full pack lands on the floor, so check here too.
    if (Inventory.isFull()) {
        log('pack is full — she would pour the mind bomb onto the floor');
        return false;
    }
    if (!(await walk(SUPPLY.BARMAID.anchor, log, 2))) {
        return false;
    }
    const before = Inventory.count("Wizard's mind bomb");
    log('ordering a Wizard\'s Mind Bomb at the Rising Sun');
    if (!(await talkThrough(SUPPLY.BARMAID.npc, ["I'll try the Mind Bomb."], log))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.count("Wizard's mind bomb") > before, 5000);
}

// Why: a timeout throws away the current swing and the caller re-clicks, so one shorter than the ore takes loops forever and looks like a slow rock. Hence the loud log.
const MINE_TIMEOUT_MS = 20_000;

/** Mines until the pack holds `want` of the named ore. */
async function mineFor(rockIds: readonly number[], item: string, want: number, at: Tile, log: (m: string) => void): Promise<boolean> {
    if (Inventory.count(item) >= want) {
        return true;
    }
    if (!liveQuestPickaxe({ carriedOnly: true })) {
        log('no pickaxe in the pack');
        return false;
    }
    // Why: a full pack doesn't refuse the Mine op, the rock never yields, which looks like an empty rock.
    if (Inventory.isFull()) {
        log(`pack is full — no room for ${item}`);
        return false;
    }
    const ids = new Set(rockIds);
    // Wide enough to cross a seam: a mined rock is a different loc until it respawns, so a tight radius parks the leg on its own leftovers.
    const rock = () => Locs.query().where(l => ids.has(l.id)).action('Mine').within(14).nearest();
    const seam = (): number => Locs.query().where(l => ids.has(l.id)).action('Mine').within(14).count();
    if (!rock()) {
        log(`no live ${item} rock within 14 — walking to the seam at (${at.x},${at.z})`);
        if (!(await walk(at, log, 2)) || !(await sceneLoaded())) {
            log(`could not reach the ${item} seam at (${at.x},${at.z})`);
            return false;
        }
    }
    const target = await findSceneTarget(rock, 5);
    if (!target) {
        log(`no ${item} rocks in reach — waiting on a respawn (mining ${Skills.level('mining')}, `
            + `${Inventory.count(item)}/${want} ${item} held)`);
        return false;
    }
    const before = Inventory.count(item);
    const spot = target.tile();
    log(`mining ${item} ${before}/${want} — rock ${target.id} at (${spot.x},${spot.z}) `
        + `${target.distance()} tile(s) away, ${seam()} live rock(s) in the seam, ${Inventory.free()} free slot(s)`);
    if (!(await target.interact('Mine'))) {
        log(`the Mine click on rock ${target.id} was not accepted`);
        return false;
    }
    const swungAt = Date.now();
    const landed = await Execution.delayUntil(() => Inventory.count(item) > before, MINE_TIMEOUT_MS);
    const took = ((Date.now() - swungAt) / 1000).toFixed(1);
    if (!landed) {
        log(`gave up on rock ${target.id} after ${took}s with no ${item} — mining ${Skills.level('mining')}; `
            + 'the next pass re-clicks and restarts the swing, so a rock slower than '
            + `${MINE_TIMEOUT_MS / 1000}s never finishes`);
        return false;
    }
    const now = Inventory.count(item);
    log(`got ${item} ${now}/${want} in ${took}s`);
    return now >= want;
}

// Why: bronze pickaxes lie on the ground free, one 13 tiles from the Falador bank; Nurmof is at the bottom of the Dwarven Mine, so he's last.
const PICKAXE_SPAWNS: readonly Tile[] = [
    new Tile(3009, 3342, 0), // Falador, south of the bank
    new Tile(3081, 3429, 0), // Barbarian Village
    new Tile(2963, 3216, 0)  // Rimmington
];

const pickaxeTried = new Set<string>();

async function ensurePickaxe(snap: QuestSnapshot, log: (m: string) => void): Promise<boolean> {
    const pick = questPickaxe(snap);
    if ((pick && !pick.carried) || (!snap.bankKnown && !liveQuestPickaxe({ carriedOnly: true }))) {
        if (!(await openBankLeg('no bank for a mining pickaxe', undefined, log)) || !(await Bank.waitReady())) return false;
        const best = liveQuestPickaxe();
        const ready = !best || best.carried || await Bank.withdrawXById(best.id, 1);
        await Bank.close();
        if (!ready) return false;
    }
    if (liveQuestPickaxe({ carriedOnly: true })) {
        pickaxeTried.clear();
        return true;
    }
    const loose = GroundItems.query().name(SUPPLY_ITEM.PICKAXE).within(12).nearest();
    if (loose) {
        log('taking the pickaxe off the ground');
        if (await loose.interact('Take')) {
            return Execution.delayUntil(() => Inventory.contains(SUPPLY_ITEM.PICKAXE), 8000);
        }
    }
    const here = Game.tile();
    const spawn = PICKAXE_SPAWNS
        .filter(t => !pickaxeTried.has(`${t.x},${t.z}`))
        .sort((a, b) => (here ? a.distanceTo(here) - b.distanceTo(here) : 0))[0];
    if (spawn) {
        pickaxeTried.add(`${spawn.x},${spawn.z}`);
        log(`checking the pickaxe spawn at (${spawn.x},${spawn.z})`);
        await walk(spawn, log, 1);
        await sceneLoaded();
        return false;
    }
    // Every spawn was bare; Nurmof always has one.
    log('no pickaxe on the ground anywhere — buying one from Nurmof');
    if (!(await ensureCoins(200, log)) || !(await walk(SUPPLY.NURMOF.anchor, log, 2))) {
        return false;
    }
    if (!(await Shop.open(SUPPLY.NURMOF.npc))) {
        log('could not open Nurmof\'s shop');
        return false;
    }
    await Shop.buy(SUPPLY_ITEM.PICKAXE, 1);
    await Shop.close();
    return Inventory.contains(SUPPLY_ITEM.PICKAXE);
}

/** Clay, water and a potter's wheel; the bowl is fired later or not at all. */
async function makeUnfiredBowl(snap: QuestSnapshot, log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains('Unfired bowl')) {
        return true;
    }
    if (Inventory.contains(SUPPLY_ITEM.SOFT_CLAY)) {
        if (!(await walk(SUPPLY_LOC.POTTERS_WHEEL, log, 1)) || !(await sceneLoaded())) {
            return false;
        }
        const wheel = Locs.query().name("Potter's Wheel").within(5).nearest();
        const clay = Inventory.first(SUPPLY_ITEM.SOFT_CLAY);
        if (!wheel || !clay) {
            log('no potter\'s wheel in reach');
            return false;
        }
        log('throwing a bowl on the wheel');
        if (!(await clay.useOn(wheel))) {
            return false;
        }
        // skill_multi3 is if_openchat, a chat make menu; the anvil uses the main skill panel.
        if (!(await Execution.delayUntil(() => ChatDialog.isMakeMenu(), 6000))) {
            log('the wheel did not offer anything to make');
            return false;
        }
        if (!(await ChatDialog.make('Bowl'))) {
            return false;
        }
        return Execution.delayUntil(() => Inventory.contains('Unfired bowl'), 10_000);
    }
    if (Inventory.contains(SUPPLY_ITEM.CLAY) && Inventory.contains(SUPPLY_ITEM.JUG_WATER)) {
        const clay = Inventory.first(SUPPLY_ITEM.CLAY);
        const water = Inventory.first(SUPPLY_ITEM.JUG_WATER);
        if (!clay || !water) {
            return false;
        }
        log('mixing the clay with water');
        if (!(await clay.useOn(water))) {
            return false;
        }
        return Execution.delayUntil(() => Inventory.contains(SUPPLY_ITEM.SOFT_CLAY), 8000);
    }
    if (!Inventory.contains(SUPPLY_ITEM.JUG_WATER)) {
        if (!Inventory.contains(SUPPLY_ITEM.JUG)) {
            log('buying a jug');
            if (!(await ensureCoins(200, log))) {
                return false;
            }
            if (!(await walk(SUPPLY.GENERAL_STORE.anchor, log, 2)) || !(await Shop.open(SUPPLY.GENERAL_STORE.npc))) {
                return false;
            }
            await Shop.buy(SUPPLY_ITEM.JUG, 1);
            await Shop.close();
            return Inventory.contains(SUPPLY_ITEM.JUG);
        }
        if (!(await walk(SUPPLY_LOC.FOUNTAIN, log, 1)) || !(await sceneLoaded())) {
            return false;
        }
        const fountain = Locs.query().name('Fountain').within(5).nearest();
        const jug = Inventory.first(SUPPLY_ITEM.JUG);
        if (!fountain || !jug) {
            log('no fountain in reach');
            return false;
        }
        log('filling the jug');
        if (!(await jug.useOn(fountain))) {
            return false;
        }
        return Execution.delayUntil(() => Inventory.contains(SUPPLY_ITEM.JUG_WATER), 8000);
    }
    if (!(await ensurePickaxe(snap, log))) {
        return false;
    }
    return mineFor(CLAY_ROCK_IDS, SUPPLY_ITEM.CLAY, 1, SUPPLY_LOC.CLAY_ROCKS, log);
}

/** Nails are 2 to a steel bar and nothing sells bars: 1 iron and 2 coal per bar at the Falador furnace, then the Varrock west anvil. */
export async function smithNails(need: number, log: (m: string) => void, snap: QuestSnapshot): Promise<boolean> {
    if (need <= 0) {
        return true;
    }
    const bars = steelBarsForNails(need);
    const ore = (): number => Inventory.count(SUPPLY_ITEM.IRON_ORE);
    // Why: a banked maze key reads to decide() as "the briefing never happened", Ned waits on the map, and the shield can't be fetched once the ship has sailed.
    const KEEP = ['coins', 'pickaxe', 'hammer', 'maze key', 'crandor map', 'map part', 'dragonfire shield',
        'iron ore', 'coal', 'steel bar', 'nails',
        'shark', 'lobster', 'swordfish', 'tuna', 'salmon', 'trout'];
    const food = QuestFood.name?.trim().toLowerCase();
    const shouldBank = (name: string, id: number): boolean => {
        if (UNBANKABLE_IDS.has(id)) return false;
        const key = name.toLowerCase();
        return key !== food && !KEEP.some(k => key.includes(k));
    };
    const coal = (): number => Inventory.count(SUPPLY_ITEM.COAL);
    const steel = (): number => Inventory.count(SUPPLY_ITEM.STEEL_BAR);

    // Why: mine the load, smelt the load, hammer the load; per-bar it's 6 round trips between furnace and anvil.
    if (steel() === 0 && (ore() < bars || coal() < bars * 2)) {
        // Why: 6 bars is 18 slots of ore, so the shopping goes in the bank until the ship needs it.
        if (Inventory.items().some(i => i.name !== null && shouldBank(i.name, i.id))) {
            log('banking the shopping to make room for ore');
            if (!(await openBankLeg('no bank to clear the pack at', undefined, log))) {
                return false;
            }
            const spare = Inventory.items()
                .filter(i => i.name !== null && shouldBank(i.name, i.id))
                .map(i => i.name);
            await Bank.depositAllMatching(shouldBank);
            log(`banked ${spare.length} items for ore room: ${spare.join(', ')}`);
            // Why: the bank stays open since QuestEngine only re-reads it while the interface is up; a stale snapshot makes the deposit look lost and sends the bot back to Oziach for the maze key.
            return false;
        }
        if (!(await ensurePickaxe(snap, log))) {
            return false;
        }
        if (ore() < bars) {
            return mineFor(IRON_ROCK_IDS, SUPPLY_ITEM.IRON_ORE, bars, SUPPLY_LOC.IRON_ROCKS, log);
        }
        return mineFor(COAL_ROCK_IDS, SUPPLY_ITEM.COAL, bars * 2, SUPPLY_LOC.COAL_ROCKS, log);
    }

    if (ore() > 0 && coal() >= 2) {
        if (!(await walk(SUPPLY_LOC.FURNACE, log, 1)) || !(await sceneLoaded())) {
            return false;
        }
        // Why: the furnace's Smelt op opens the quantity panel; ore used on it takes the oplocu branch, smelt_ore_single, one bar and no menu.
        const smelter = Locs.query().name('Furnace').action('Smelt').within(5).nearest();
        const furnace = smelter ?? Locs.query().name('Furnace').within(5).nearest();
        if (!furnace) {
            log('no furnace in reach');
            return false;
        }
        log(`smelting ${Math.min(ore(), Math.floor(coal() / 2))} steel bars`);
        if (smelter) {
            if (!(await smelter.interact('Smelt'))) {
                return false;
            }
        } else {
            const held = Inventory.first(SUPPLY_ITEM.IRON_ORE);
            if (!held || !(await held.useOn(furnace))) {
                return false;
            }
        }
        if (!(await Execution.delayUntil(() => ChatDialog.isMakeMenu(), 6000))) {
            // A furnace with no Smelt op answers with a single bar and no menu.
            return steel() > 0;
        }
        if (!(await ChatDialog.make('Steel'))) {
            return false;
        }
        // The make menu runs a batch. Wait for the ore to run out or the anvil leg starts with one bar.
        await Execution.delayUntil(() => ore() === 0 || coal() < 2, 180_000);
        return steel() > 0;
    }

    if (steel() === 0) {
        log('no steel and nothing to smelt it from');
        return false;
    }
    // An anvil without a hammer does nothing and says nothing.
    if (!Inventory.contains('Hammer')) {
        log('no hammer — an anvil will not answer without one');
        return false;
    }
    if (!(await walk(VARROCK_ANVIL_STAND, log, 0)) || !(await sceneLoaded())) {
        return false;
    }
    const anvil = Locs.query().name('Anvil').within(5).nearest();
    const bar = Inventory.first(SUPPLY_ITEM.STEEL_BAR);
    if (!anvil || !bar) {
        log('no anvil in reach');
        return false;
    }
    log(`hammering ${steel()} bars into nails`);
    if (!(await bar.useOn(anvil))) {
        return false;
    }
    if (!(await Execution.delayUntil(() => ChatDialog.isMainMakePanel(), 6000))) {
        return false;
    }
    if (!(await ChatDialog.makeFromPanelMax('Nails'))) {
        return false;
    }
    for (let remaining = steel(); remaining > 0; remaining = steel()) {
        if (!(await Execution.delayUntil(() => steel() < remaining, 6000))) {
            return false;
        }
    }
    return Inventory.count('Nails') >= need;
}

const plankSpawns = (): readonly Tile[] => (DragonSupplies.wildernessPlanks ? SUPPLY_LOC.PLANK_SPAWNS : barbarianOutpostPlankSpawns());

/** Within a few tiles of the plank spawns the user's switch picks. */
export const atPlankSpawns = (t: { x: number; z: number; level: number } | null | undefined): boolean =>
    !!t && t.level === 0 && plankSpawns().some(s => Math.abs(s.x - t.x) <= 8 && Math.abs(s.z - t.z) <= 8);

/** Spawns already emptied this trip, so the walk moves on instead of circling. */
const plankTried = new Set<string>();

// Why: `need` is the shortfall the engine still wants; compared against the pack, "2 held, 1 short" reads as satisfied and the third plank never gets fetched.

/** Walk the plank spawns picking up what lies there. */
async function grabPlanks(need: number, log: (m: string) => void): Promise<boolean> {
    if (need <= 0) {
        plankTried.clear();
        return true;
    }
    const findPlank = () => GroundItems.query().name('Plank').within(14).nearest();
    const loose = findPlank();
    if (loose) {
        const before = Inventory.count('Plank');
        log('taking a plank');
        if (!(await loose.interact('Take'))) {
            return false;
        }
        await Execution.delayUntil(() => Inventory.count('Plank') > before, 8000);
        return Inventory.count('Plank') >= need;
    }
    const here = Game.tile();
    if (here) {
        for (const t of plankSpawns()) {
            if (t.distanceTo(here) <= 6 && t.level === here.level) {
                plankTried.add(`${t.x},${t.z}`);
            }
        }
    }
    const next = plankSpawns()
        .filter(t => !plankTried.has(`${t.x},${t.z}`))
        .sort((a, b) => (here ? a.distanceTo(here) - b.distanceTo(here) : 0))[0];
    if (!next) {
        log('every plank spawn was empty — they respawn, so waiting');
        plankTried.clear();
        await findSceneTarget(findPlank, 10);
        return false;
    }
    log(`walking to the plank spawn at (${next.x},${next.z})`);
    await walk(next, log, 2);
    await sceneLoaded();
    return false;
}

// Why: the mining load is left out since 18 slots of ore is what fills the pack, and smithNails re-mines whatever gets banked.
const SHOPPING_KEEP: readonly string[] = [
    'coins', 'maze key', 'pickaxe', 'hammer', 'lobster pot', "wizard's mind bomb",
    'unfired bowl', 'silk', 'plank', 'jug', 'clay'
];

// Why: a purchase into a full pack isn't refused, `inv_add` drops the overflow at your feet and the coins are gone, so the "did it arrive" check loops and pays every lap.

/** Free `slots` inventory slots before an acquisition, or null when there is room. */
function makeRoom(snap: QuestSnapshot, slots = 1): QuestStep | null {
    if (snap.freeSlots === undefined || snap.freeSlots >= slots) {
        return null;
    }
    const food = QuestFood.name?.toLowerCase();
    const keep = food ? [...SHOPPING_KEEP, food] : [...SHOPPING_KEEP];
    const spare = [...snap.inv.keys()].some(name => !keep.some(k => name.includes(k)));
    return spare
        ? { kind: 'deposit', keep }
        : waitStep(`no room for ${slots} more item${slots === 1 ? '' : 's'} and nothing spare to bank`);
}

/** Keyed by item display name; decide() draws on these at the leg that spends the item. */
export const SUPPLY_GATHERS: Record<string, (snap: QuestSnapshot, need: number) => QuestStep> = {
    hammer: snap => makeRoom(snap) ?? buy('Hammer', 1, SUPPLY.GENERAL_STORE, 100),
    silk: snap => makeRoom(snap) ?? buy('Silk', 1, SUPPLY.THESSALIA, 200),
    'lobster pot': snap => makeRoom(snap) ?? buy('Lobster pot', 1, SUPPLY.GERRANT, 200),
    "wizard's mind bomb": snap => makeRoom(snap) ?? custom('buy a mind bomb at the Rising Sun', buyMindBomb),
    // A jug, then water, then clay, then the bowl: one free slot carries the lot.
    'unfired bowl': snap => Skills.effective('crafting') < 8
        ? waitStep('Crafting 8 is required to make an unfired bowl; train Crafting or obtain and bank an Unfired bowl')
        : makeRoom(snap) ?? custom('make an unfired bowl', log => makeUnfiredBowl(snap, log)),
    plank: (snap, need) => makeRoom(snap, need) ?? custom(
        `fetch ${need} plank${need === 1 ? '' : 's'}${DragonSupplies.wildernessPlanks ? '' : ' at the Barbarian Outpost'}`,
        log => grabPlanks(need, log)
    )
};


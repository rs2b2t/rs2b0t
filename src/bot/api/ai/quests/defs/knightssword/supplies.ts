import { questPickaxe } from '../../pickaxe.js';
import { customStep, waitStep } from '../../engine/questSteps.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Skills } from '../../../../skills/Skills.js';
import { Locs } from '../../../../locs/Locs.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { cachedBankId as bankedId, heldId } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { isUnderground } from '../../exec/primitives.js';
import { driveUntil, useOnLoc } from '../../exec/prompts.js';
import { GENERAL_STORE, KS_ID, KS_NAME, KS_TILE, WYDIN } from './areas.js';

export { bankedId, heldId };

const COINS_ID = 995;

// Why: `buy` withdraws `estGp` per shortfall, so fixed-balance top-ups would add a bank trip after every item.
export const COIN_FLOAT = 1000;
export const COIN_LOW = 200;

/** Over any price here, under the float. */
const SHOP_GP = 30;

/** All 4 fields are required; a defaulted low-water mark is a branch that never fires. */
export interface FoodWant {
    name: string;
    held: number;
    target: number;
    low: number;
}

function withdraw(items: { name: string; qty: number; id?: number }[]): QuestStep {
    return { kind: 'withdraw', items };
}

// Why: no bank is pinned, as the quest runs across Falador, Varrock, Port Sarim and Rimmington.
// Why: bank contents are global, so naming one booth costs a kingdom-crossing on every leg that touches it.
const scanBank: QuestStep = { kind: 'scanBank' };

// Why: `ownsInventory` opts this quest out of the engine's coin and food withdrawal, so the module draws both itself.
// Why: food is only asked for above ground; a top-up mid-dungeon walks the bot back out.

/** The module's own coin and food withdrawal, or null when the pack is ready. */
export function kit(snap: QuestSnapshot, food?: FoodWant | null): QuestStep | null {
    const underground = snap.tile ? isUnderground(snap.tile) : false;
    const items: { name: string; qty: number; id?: number }[] = [];
    if (heldId(snap, COINS_ID) < COIN_LOW) {
        items.push({ name: 'Coins', qty: COIN_FLOAT, id: COINS_ID });
    }
    if (food && !underground && food.held < food.low) {
        items.push({ name: food.name, qty: food.target - food.held });
    }
    if (items.length === 0) {
        return null;
    }
    return snap.bankKnown ? withdraw(items) : scanBank;
}

/** The palace-kitchen sink, 2 tiles from the pie-dish spawn. */
async function fillBucket(log: (m: string) => void): Promise<boolean> {
    return useOnLoc(
        KS_ID.BUCKET,
        { name: 'Sink', near: KS_TILE.KITCHEN_SINK },
        [],
        () => Inventory.countById(KS_ID.BUCKET_OF_WATER) > 0,
        log
    );
}

// Why: the server drops a use sent while the last action still holds the account, and says nothing; the menu opens within a tick or two of one that landed.
const DOUGH_USES = 3;
const DOUGH_MENU_MS = 4000;

async function mixDough(log: (m: string) => void): Promise<boolean> {
    // Why: The server closes the journal at tick end, cancelling a dough prompt opened in the same tick.
    await Execution.delayTicks(2);
    if (EventSignal.pending()) return false;
    const mixed = (): boolean => Inventory.countById(KS_ID.PASTRY_DOUGH) > 0;
    for (let use = 1; use <= DOUGH_USES; use++) {
        const flour = Inventory.first(KS_NAME.POT_OF_FLOUR);
        const water = Inventory.first(KS_NAME.BUCKET_OF_WATER);
        if (!flour || !water) {
            log('no flour or water in the pack to mix');
            return false;
        }
        if (!(await flour.useOn(water))) {
            return false;
        }
        if (await Execution.delayUntil(() => mixed() || ChatDialog.isOpen() || ChatDialog.canContinue(), DOUGH_MENU_MS)) {
            // dough_interface offers bread / pastry / pizza / pitta; only pastry makes a shell.
            return driveUntil(mixed, ['Pastry dough'], log);
        }
        log(`the flour on the water got no answer (${use}/${DOUGH_USES})`);
    }
    return false;
}

// Why: the Range carries no ops; cooking is `[oplocu,_cooking_oven]`, a use-on like filling the bucket.
// Why: Redberry pie requires an oven; a fire is rejected.

/** Bake the redberry pie on a range. */
async function cookPie(log: (m: string) => void): Promise<boolean> {
    return useOnLoc(
        KS_ID.UNCOOKED_PIE,
        { name: 'Range', near: KS_TILE.RANGE },
        [],
        () => Inventory.countById(KS_ID.REDBERRY_PIE) > 0
            || Inventory.countById(KS_ID.BURNT_PIE) > 0,
        log
    );
}

async function emptyBurntPie(log: (m: string) => void): Promise<boolean> {
    const burnt = Inventory.first(KS_NAME.BURNT_PIE);
    if (!burnt) {
        return true;
    }
    log('the pie burnt — recovering the dish');
    if (!(await burnt.interact('Empty Dish'))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.countById(KS_ID.PIE_DISH) > 0, 8000);
}

const buy = (item: string, shop: { npc: string; anchor: typeof KS_TILE.WYDIN }): QuestStep =>
    ({ kind: 'buy', item, qty: 1, shop, estGp: SHOP_GP });

/** The only non-members source is the Varrock palace kitchen ground spawn. */
export const pieDish = (snap: QuestSnapshot): QuestStep =>
    bankedId(snap, KS_ID.PIE_DISH) > 0
        ? withdraw([{ name: KS_NAME.PIE_DISH, qty: 1, id: KS_ID.PIE_DISH }])
        : { kind: 'grabGround', item: KS_NAME.PIE_DISH, anchor: KS_TILE.PIE_DISH_SPAWN, waitIfMissing: true };

const combine = (item: string, target: string, product: string): QuestStep =>
    ({ kind: 'useOn', item, targetKind: 'item', target, anchor: KS_TILE.WYDIN, product });

// Why: the chain is read backwards from the pie, so a part-built chain resumes at the right rung.
// Why: nothing in the game sells a redberry pie and there is no ground spawn, so it has to be baked.

/** Whether the pie is past its Varrock errands, the bucket of water and the dish. */
export function pieLeftVarrock(snap: QuestSnapshot): boolean {
    return [KS_ID.BUCKET_OF_WATER, KS_ID.PASTRY_DOUGH, KS_ID.PIE_SHELL, KS_ID.UNCOOKED_PIE, KS_ID.BURNT_PIE]
        .some(id => heldId(snap, id) > 0);
}

/** The next rung of the redberry-pie chain. */
export function pie(snap: QuestSnapshot): QuestStep {
    if (heldId(snap, KS_ID.REDBERRY_PIE) > 0) {
        return waitStep('redberry pie already held');
    }
    if (!snap.bankKnown) {
        return scanBank;
    }
    if (bankedId(snap, KS_ID.REDBERRY_PIE) > 0) {
        return withdraw([{ name: KS_NAME.REDBERRY_PIE, qty: 1, id: KS_ID.REDBERRY_PIE }]);
    }
    // Why: the burnt pie still holds the dish and Empty Dish is a free op; re-deriving would walk back to Varrock.
    if (heldId(snap, KS_ID.BURNT_PIE) > 0) {
        return customStep('empty the burnt dish', emptyBurntPie);
    }
    if (heldId(snap, KS_ID.UNCOOKED_PIE) > 0) {
        return customStep('cook the redberry pie', cookPie);
    }
    if (heldId(snap, KS_ID.PIE_SHELL) > 0) {
        return heldId(snap, KS_ID.REDBERRIES) > 0
            ? combine(KS_NAME.REDBERRIES, KS_NAME.PIE_SHELL, KS_NAME.UNCOOKED_PIE)
            : buy(KS_NAME.REDBERRIES, WYDIN);
    }
    if (heldId(snap, KS_ID.PASTRY_DOUGH) > 0) {
        return heldId(snap, KS_ID.PIE_DISH) > 0
            ? combine(KS_NAME.PASTRY_DOUGH, KS_NAME.PIE_DISH, KS_NAME.PIE_SHELL)
            : pieDish(snap);
    }
    // Why: the water side is a Varrock errand and the rest is Port Sarim, so the bucket and sink come first and each town is left once.
    // Why: buying the bucket from Port Sarim's reach costs a 360-tile round trip back to Falador between the berries and the range.
    if (heldId(snap, KS_ID.BUCKET_OF_WATER) === 0) {
        return heldId(snap, KS_ID.BUCKET) > 0
            ? customStep('fill the bucket', fillBucket)
            : buy(KS_NAME.BUCKET, GENERAL_STORE);
    }
    if (heldId(snap, KS_ID.PIE_DISH) === 0) {
        return pieDish(snap);
    }
    if (heldId(snap, KS_ID.POT_OF_FLOUR) === 0) {
        return buy(KS_NAME.POT_OF_FLOUR, WYDIN);
    }
    if (heldId(snap, KS_ID.REDBERRIES) === 0) {
        return buy(KS_NAME.REDBERRIES, WYDIN);
    }
    return customStep('mix pastry dough', mixDough);
}

// Why: smelting.rs2 loses half of every batch, "The ore is too impure and you fail to refine it."
// Why: 8 ore leaves a 9-in-256 chance of not clearing 2 bars, and a short batch is a no-op as the loop re-derives from the bar count.
export const ORE_PER_TRIP = 8;

export function pickaxeAt(snap: QuestSnapshot, miningLevel: number): QuestStep | null {
    const pick = questPickaxe(snap, { mining: miningLevel });
    if (pick?.carried) return null;
    if (!snap.bankKnown) return scanBank;
    if (pick) return withdraw([{ name: pick.name, qty: 1, id: pick.id }]);
    return { kind: 'grabGround', item: 'Bronze pickaxe', anchor: KS_TILE.PICKAXE_SPAWN, waitIfMissing: true };
}

async function smeltIron(log: (m: string) => void): Promise<boolean> {
    if (!(await Traversal.walkResilient(KS_TILE.FURNACE, { radius: 2, attempts: 4, timeoutMs: 300_000, log }))) {
        return false;
    }
    const before = Inventory.countById(KS_ID.IRON_BAR);
    const furnace = Locs.query().name('Furnace').action('Smelt').within(8).nearest();
    if (!furnace || !(await furnace.interact('Smelt'))) {
        log('the Falador furnace did not answer');
        return false;
    }
    if (!(await Execution.delayUntil(() => ChatDialog.isMakeMenu(), 8000))) {
        log('the smelting menu never opened');
        return false;
    }
    if (!(await ChatDialog.makeX('Iron', ORE_PER_TRIP))) {
        log(`no 'Iron' in the smelt menu: [${ChatDialog.makeProducts().join(', ')}]`);
        return false;
    }
    await Execution.delayUntil(() => Inventory.countById(KS_ID.IRON_ORE) === 0, 120_000);
    return Inventory.countById(KS_ID.IRON_BAR) > before;
}

/** Nothing sells iron bars, Drogo's Mining Emporium stocks zero and the only ground spawn is deep in the Wilderness, so smelt them. */
export function ironBarsAt(snap: QuestSnapshot, miningLevel: number, smithingLevel: number): QuestStep {
    const held = heldId(snap, KS_ID.IRON_BAR);
    if (held >= 2) {
        return waitStep('two iron bars already held');
    }
    if (!snap.bankKnown) {
        return scanBank;
    }
    const banked = bankedId(snap, KS_ID.IRON_BAR);
    if (banked > 0) {
        return withdraw([{ name: KS_NAME.IRON_BAR, qty: Math.min(2 - held, banked), id: KS_ID.IRON_BAR }]);
    }
    if (smithingLevel < 15) {
        return waitStep('Smithing 15 is required to smelt iron bars; train Smithing or obtain and bank two Iron bars');
    }
    // Why: `mineRock` ignores its qty and mines one ore per invocation, so the batch is counted here.
    // Why: smelting on the first ore would walk the 130 tiles between Rimmington and the furnace 8 times.
    if (heldId(snap, KS_ID.IRON_ORE) >= ORE_PER_TRIP) {
        return customStep('smelt iron bars', smeltIron);
    }
    if (miningLevel < 15) {
        return waitStep('Mining 15 is required to mine iron ore; train Mining or obtain and bank two Iron bars');
    }
    return pickaxeAt(snap, miningLevel)
        ?? { kind: 'mineRock', rock: 'Iron', item: KS_NAME.IRON_ORE, qty: ORE_PER_TRIP, anchor: KS_TILE.IRON_ROCKS };
}

// Why: Thurgo takes one blurite ore and two iron bars and never asks when they were made (`quest_squire.rs2`), so they can ride along on a road the quest walks anyway.

/** The bars and the pickaxe the bank holds, in one withdrawal; null when it holds neither or was never read. */
export function smithKitFromBank(snap: QuestSnapshot, miningLevel: number): QuestStep | null {
    if (!snap.bankKnown) {
        return null;
    }
    const items: { name: string; qty: number; id: number }[] = [];
    const bars = Math.min(2 - heldId(snap, KS_ID.IRON_BAR), bankedId(snap, KS_ID.IRON_BAR));
    if (bars > 0) {
        items.push({ name: KS_NAME.IRON_BAR, qty: bars, id: KS_ID.IRON_BAR });
    }
    const pick = questPickaxe(snap, { mining: miningLevel });
    if (pick && !pick.carried) {
        items.push({ name: pick.name, qty: 1, id: pick.id });
    }
    return items.length > 0 ? withdraw(items) : null;
}

// Why: it never waits, since an account below the levels still has the portrait to fetch, and never banks, since the nearest bank from here may be the wrong way.

/** The next step to the bars and the pickaxe from rocks, furnace and spawn; null with both in the pack or none to be had. */
export function smithKitFromGround(snap: QuestSnapshot, miningLevel: number, smithingLevel: number): QuestStep | null {
    const bars = heldId(snap, KS_ID.IRON_BAR) < 2 ? ironBarsAt(snap, miningLevel, smithingLevel) : null;
    const offered = [bars, pickaxeAt(snap, miningLevel)];
    return offered.find(step => step !== null && !['wait', 'scanBank', 'withdraw'].includes(step.kind)) ?? null;
}

export const pickaxe = (snap: QuestSnapshot): QuestStep | null => pickaxeAt(snap, Skills.level('mining'));

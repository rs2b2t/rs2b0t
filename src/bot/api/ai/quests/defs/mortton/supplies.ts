import { reader } from '../../../../../adapter/ClientAdapter.js';
import Tile from '../../../../../geometry/Tile.js';
import { waitStep } from '../../engine/questSteps.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Locs } from '../../../../locs/Locs.js';
import type { GroundItem } from '../../../../model/GroundItem.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { Bank } from '../../../../bank/Bank.js';
import { QUEST_FOOD_ITEMS, QuestFood, rationLoadout } from '../../food.js';
import { cachedBankId as bankedId, bankedName, heldId, heldName } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { findSceneTarget, settleScene, useOnLoc } from '../../exec/prompts.js';
import { SM_ID, SM_LOC, SM_LOC_ID, SM_NAME, SM_STAGE, SM_TILE, VARROCK_GENERAL } from './areas.js';
import { EVENT_HOLD_CAP_MS, EVENT_SQUARES, EventClock, HELD_GAP_MS, FIRE_LOC, burnVerdict, canLightHere, inEventSquare, nextBurnTile, same, type BurnOutcome, type Spot } from './burn.js';

export { bankedId, heldId };

export const COIN_TARGET = 30_000;
export const COIN_LOW = 5_000;
// Why: 6 is what the temple loadout can spare; the shopping trip fills 15 slots and Morytania has no bank to trim against.
export const FOOD_TARGET = 6;
// Why: the only bank inside Morytania is Canifis, 200 tiles north of the temple, so a restock only happens when the last food has gone.
export const FOOD_LOW = 1;
/** A brewed vial of serum 207 carries 3 doses. */
export const DOSES_PER_VIAL = 3;
const TINDERBOX_GP = 100;
// Why: a fire burns 100-200 ticks before it drops its ashes and the spawn has its own timer, so 2 burns is minutes.
const BURN_BUDGET_MS = 420_000;

/** Kept through any deposit this quest issues. */
export const SM_TOOLS: readonly string[] = [
    'coins', 'tinderbox', 'hammer', 'logs', 'ashes', 'diary', 'vial', 'herb',
    'tarromin', 'unfinished potion', 'serum 207', 'loar remains', 'olive oil',
    'sacred oil', 'pyre logs', 'plank', 'limestone brick', 'swamp paste'
];

/** Serum 207 by dose count, highest first, `next_obj_stage` walks a vial down this list. */
export const SERUM_BY_DOSE: readonly (readonly [number, number])[] = [
    [SM_ID.SERUM4, 4],
    [SM_ID.SERUM3, 3],
    [SM_ID.SERUM2, 2],
    [SM_ID.SERUM1, 1]
];

/** Serum 207(p): the sanctified vial, whose dose sets a villager's permanent bit. */
export const PERM_SERUM_BY_DOSE: readonly (readonly [number, number])[] = [
    [SM_ID.SERUM_PERM4, 4],
    [SM_ID.SERUM_PERM3, 3],
    [SM_ID.SERUM_PERM2, 2],
    [SM_ID.SERUM_PERM1, 1]
];

function doses(snap: QuestSnapshot, table: readonly (readonly [number, number])[]): number {
    return table.reduce((sum, [id, per]) => sum + heldId(snap, id) * per, 0);
}

/** Doses of serum 207 in the pack. */
export const serumDoses = (snap: QuestSnapshot): number => doses(snap, SERUM_BY_DOSE);

/** Doses of the sanctified serum 207(p) in the pack. */
export const permSerumDoses = (snap: QuestSnapshot): number => doses(snap, PERM_SERUM_BY_DOSE);

/** Vials of serum 207 held, whatever their dose. */
export function serumVials(snap: QuestSnapshot): number {
    return SERUM_BY_DOSE.reduce((sum, [id]) => sum + heldId(snap, id), 0);
}

function firstHeld(table: readonly (readonly [number, number])[]): number | null {
    for (const [id] of table) {
        if (Inventory.countById(id) > 0) {
            return id;
        }
    }
    return null;
}

/** The serum 207 vial to spend a dose from. */
export const serumVialId = (): number | null => firstHeld(SERUM_BY_DOSE);

/** The serum 207(p) vial to spend a dose from. */
export const permSerumVialId = (): number | null => firstHeld(PERM_SERUM_BY_DOSE);

const scanBank: QuestStep = { kind: 'scanBank' };

export function recoverPyreSupplies(snap: QuestSnapshot, needLogs: boolean, needOil: boolean, needRemains: boolean): QuestStep | null {
    if (!needLogs && !needOil && !needRemains) return null;
    if (!snap.bankKnown) return scanBank;
    const items: { name: string; id: number; qty: number }[] = [];
    if (needLogs && bankedId(snap, SM_ID.PYRE_LOGS) > 0) {
        items.push({ name: SM_NAME.PYRE_LOGS, id: SM_ID.PYRE_LOGS, qty: 1 });
    } else if (needOil) {
        const oil = [SM_ID.SACRED_OIL4, SM_ID.SACRED_OIL3, SM_ID.SACRED_OIL2, SM_ID.OLIVE_OIL4, SM_ID.OLIVE_OIL3, SM_ID.OLIVE_OIL2]
            .find(id => bankedId(snap, id) > 0);
        if (oil !== undefined) items.push({ name: oil <= SM_ID.OLIVE_OIL2 ? 'Olive oil' : 'Sacred oil', id: oil, qty: 1 });
    }
    if (needRemains && bankedId(snap, SM_ID.REMAINS) > 0) {
        items.push({ name: SM_NAME.REMAINS, id: SM_ID.REMAINS, qty: 1 });
    }
    if (items.length === 0) return null;
    if ((snap.freeSlots ?? items.length) < items.length) {
        const keep = [...SM_TOOLS, ...(QuestFood.name ? [QuestFood.name.toLowerCase()] : [])];
        const expendable = [...snap.inv].some(([name, count]) => count > 0 && !keep.some(k => name.toLowerCase().includes(k)));
        return expendable ? { kind: 'deposit', keep } : waitStep('no pack room for pyre recovery');
    }
    return { kind: 'withdraw', items };
}

// Why: a dose is spent per villager conversation the quest still owes, and each conversation is gated on a stage, so what is left to brew falls out of where the quest is.

/** Doses of serum the rest of the quest still spends from this stage on. */
export function dosesNeeded(stage: number): number {
    let doses = 1; // Ulsquire, once the pyre is lit
    if (stage < SM_STAGE.KILL_SHADES) {
        doses++; // Razmire, to be sent after the shades
    }
    if (stage < SM_STAGE.SHADES_TO_RAZMIRE) {
        doses++; // Razmire, to take the remains
    }
    if (stage < SM_STAGE.ULSQUIRE_TEMPLE) {
        doses++; // Ulsquire, who studies the remains and then names the temple
    }
    return doses;
}

// Why: counting a half-brewed vial as a vial stops the chain on the unfinished potion and leaves the last conversation unpayable.

/** Serums still to brew for the rest of the quest, at 3 doses a vial. */
export function serumsShort(snap: QuestSnapshot, stage: number): number {
    const have = serumDoses(snap) + permSerumDoses(snap);
    return Math.max(0, Math.ceil((dosesNeeded(stage) - have) / DOSES_PER_VIAL));
}

export function recoverSerum(snap: QuestSnapshot, stage: number): QuestStep | null {
    if (stage < SM_STAGE.READ_DIARY || serumsShort(snap, stage) === 0) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank;
    }
    const ingredients = [
        { id: SM_ID.TARROMIN_UNF, name: 'Unfinished potion' },
        { id: SM_ID.TARROMIN, name: 'Tarromin' },
        { id: SM_ID.UNID_TARROMIN, name: 'Herb' }
    ];
    const serums = stage >= SM_STAGE.MADE_SERUM ? [
        ...PERM_SERUM_BY_DOSE.map(([id, dose]) => ({ id, name: `Serum 207(p) (${dose})` })),
        ...SERUM_BY_DOSE.map(([id, dose]) => ({ id, name: `Serum 207 (${dose})` }))
    ] : [];
    const candidates = [
        ...serums,
        ...(ingredients.some(item => heldId(snap, item.id) > 0) ? [] : ingredients)
    ];
    const item = candidates.find(item => bankedId(snap, item.id) > 0);
    if (!item) {
        return null;
    }
    if (snap.freeSlots === 0) {
        const keep = ['coins', 'serum 207', 'pyre logs', 'loar remains', 'sacred oil', 'olive oil'];
        const expendable = [...snap.inv].some(([name, count]) => count > 0 && !keep.some(k => name.toLowerCase().includes(k)));
        return expendable ? { kind: 'deposit', keep } : waitStep('no pack room for serum recovery');
    }
    return { kind: 'withdraw', items: [{ ...item, qty: 1 }] };
}

// Why: nothing inside Morytania sells or spawns logs and no axe is carried, so the 2 spawns beside the Varrock east bank feed both the ashes and the pyre.

/** Ashes still to burn: one per serum this quest has yet to brew. */
export function ashesShort(snap: QuestSnapshot, stage: number): number {
    return Math.max(0, serumsShort(snap, stage) - heldId(snap, SM_ID.ASHES));
}

// Why: After `logs_on_pyre`, the log has been consumed and should not trigger another swamp trip.

/** Logs the pack still needs: one per outstanding burn, plus the one the pyre consumes. */
export function logsShort(snap: QuestSnapshot, stage: number): number {
    const spent = stage >= SM_STAGE.LOGS_ON_PYRE || (stage >= SM_STAGE.CREATED_PYRE_LOGS && heldId(snap, SM_ID.PYRE_LOGS) > 0);
    return Math.max(0, ashesShort(snap, stage) + (spent ? 0 : 1) - heldId(snap, SM_ID.LOGS));
}

// Why: `ownsInventory` opts this quest out of the engine's coin and food withdrawal, so both are drawn here.
// Why: the tinderbox and the logs ride the same trip, since the ashes leg burns them at the Varrock spawn on the way east.

/** Coins, food, tinderbox and logs, bank first. Null once the approach pack is ready. */
export function kit(snap: QuestSnapshot, stage: number): QuestStep | null {
    const foodName = QuestFood.name?.trim();
    const temple = stage >= SM_STAGE.ULSQUIRE_TEMPLE && stage <= SM_STAGE.CAN_LIGHT_ALTAR;
    const foodHeld = QUEST_FOOD_ITEMS.reduce((sum, item) => sum + (snap.invIds?.get(item.id) ?? heldName(snap, item.name)), 0);
    const needCoins = heldId(snap, SM_ID.COINS) < COIN_LOW;
    const needFood = (temple || Boolean(foodName)) && foodHeld < FOOD_LOW;
    const needTinderbox = heldId(snap, SM_ID.TINDERBOX) === 0;
    const needLogs = logsShort(snap, stage) > 0;

    if (!needCoins && !needFood && !needTinderbox && !needLogs) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank;
    }

    const items: { name: string; qty: number; id?: number }[] = [];
    const bankedCoins = snap.bank?.get('coins') ?? 0;
    if (needCoins && bankedCoins > 0) {
        items.push({ name: SM_NAME.COINS, qty: Math.min(COIN_TARGET, bankedCoins), id: SM_ID.COINS });
    }
    if (needFood) {
        const food = rationLoadout(FOOD_TARGET - foodHeld, item => snap.bankIds?.get(item.id) ?? bankedName(snap, item.name));
        if (temple && !food.length) {
            return { kind: 'wait', reason: 'restock food for the temple', prepareFood: { item: foodName || 'Lobster', count: FOOD_TARGET } };
        }
        for (const { item, qty } of food) items.push({ ...item, qty });
    }
    if (needTinderbox && bankedId(snap, SM_ID.TINDERBOX) > 0) {
        items.push({ name: SM_NAME.TINDERBOX, qty: 1, id: SM_ID.TINDERBOX });
    }
    if (needLogs && bankedId(snap, SM_ID.LOGS) > 0) {
        items.push({ name: SM_NAME.LOGS, qty: logsShort(snap, stage), id: SM_ID.LOGS });
    }
    if (items.length > 0) {
        return { kind: 'withdraw', items };
    }
    if (needTinderbox) {
        return { kind: 'buy', item: SM_NAME.TINDERBOX, qty: 1, shop: VARROCK_GENERAL, estGp: TINDERBOX_GP };
    }
    return null;
}

// Why: the fire burns 100-200 ticks before `obj_addall` drops its ashes, so the wait is minutes.
const ASHES_WAIT_MS = 180_000;
// Why: the server rolls every four ticks until the log catches, and a second tinderbox use ends that loop with the log unlit on the floor.
const CATCH_WAIT_MS = 20_000;
const POLL_MS = 600;

/** A random event holds the player: one is waiting for its solver, or the player stands in an event's own map square. */
function eventHolds(): boolean {
    if (EventSignal.pending()) {
        return true;
    }
    const me = reader.worldTile();
    return me !== null && inEventSquare(me, EVENT_SQUARES);
}

const tileKey = (t: Spot): string => `${t.x},${t.z},${t.level}`;

function fireOn(t: Spot): boolean {
    return Locs.query().where(l => l.id === FIRE_LOC && same(l.tile(), t)).first() !== null;
}

/** Light one held log on the open ground east of the log house, and take the ashes the fire leaves behind. */
async function burnOne(refused: Set<string>, budget: EventClock, log: (m: string) => void): Promise<BurnOutcome> {
    const blocked = (t: Spot): boolean => refused.has(tileKey(t)) || fireOn(t);
    for (let walks = 0; walks < 3; walks++) {
        const me = reader.worldTile();
        if (me && canLightHere(me, blocked)) {
            break;
        }
        const next = me ? nextBurnTile(me, blocked) : null;
        if (!next) {
            log('burnOne: every burn tile by the log house has a fire on it or refused one');
            return 'failed';
        }
        await Traversal.walkResilient(next, { radius: 0, attempts: 2, timeoutMs: 30_000, log });
    }
    const at = reader.worldTile();
    const tinder = Inventory.items().find(i => i.id === SM_ID.TINDERBOX);
    const logs = Inventory.items().find(i => i.id === SM_ID.LOGS);
    if (!at || !tinder || !logs) {
        log('burnOne: no tinderbox or no logs in the pack');
        return 'failed';
    }
    const fire = Tile.from(at);
    const before = Inventory.countById(SM_ID.ASHES);
    const logsBefore = Inventory.countById(SM_ID.LOGS);
    const mark = GameMessages.mark();
    if (!(await tinder.useOn(logs))) {
        return 'failed';
    }
    const dropped = await Execution.delayUntil(
        () => Inventory.countById(SM_ID.LOGS) < logsBefore || GameMessages.sawSince(mark, /can't light a fire/i),
        4000
    );
    if (!dropped || GameMessages.sawSince(mark, /can't light a fire/i)) {
        log(`burnOne: the logs would not light at ${fire.x},${fire.z}`);
        refused.add(tileKey(fire));
        return 'refused';
    }
    const caught = await Execution.delayUntil(() => {
        const me = reader.worldTile();
        return GameMessages.sawSince(mark, /fire catches/i) || (me !== null && !same(me, fire));
    }, CATCH_WAIT_MS);
    if (!caught) {
        log(`burnOne: the logs at ${fire.x},${fire.z} did not catch in ${CATCH_WAIT_MS / 1000}s`);
    }
    const ashesAt = (): GroundItem | null => GroundItems.query().where(g => g.id === SM_ID.ASHES).withinOf(fire, 1).nearest();
    const clock = new EventClock(performance.now(), HELD_GAP_MS);
    let afterEvent = 0;
    while (clock.spent < ASHES_WAIT_MS && clock.held < EVENT_HOLD_CAP_MS && ashesAt() === null) {
        const holds = eventHolds();
        clock.sample(performance.now(), holds);
        if (!holds && clock.held > 0) {
            afterEvent ||= performance.now();
            // Why: after an event, a few seconds back on the burn's ground before the fire and the floor are read.
            if (performance.now() - afterEvent > 5000 && !fireOn(fire)) {
                break;
            }
        }
        await Execution.delay(POLL_MS);
    }
    const ash = ashesAt();
    const got = ash !== null && (await ash.interact('Take'))
        && (await Execution.delayUntil(() => Inventory.countById(SM_ID.ASHES) > before, 8000));
    budget.sample(performance.now(), false);
    budget.credit(clock.held);
    const outcome = burnVerdict(got, clock.held);
    if (outcome === 'lost') {
        log(`burnOne: a random event held the player ${Math.round(clock.held / 1000)}s and the fire's ashes were lost: burning again`);
    } else if (outcome === 'failed') {
        log('burnOne: the fire never left any ashes');
    }
    return outcome;
}

// Why: the spawn is 2 logs at a time on its own timer, so the loop burns whatever is spare as it goes.

/** Take logs from the Varrock spawns, burning them until the pack holds the ashes and the pyre log. */
export function makeAshes(want: { ashes: number; logs: number }): (log: (m: string) => void) => Promise<boolean> {
    return async (log: (m: string) => void): Promise<boolean> => {
        if (Bank.isOpen()) {
            await Bank.close();
        }
        if (!(await Traversal.walkResilient(SM_TILE.VARROCK_LOGS, { radius: 2, attempts: 3, timeoutMs: 180_000, log }))) {
            return false;
        }
        await settleScene();
        const refused = new Set<string>();
        // Why: time a random event holds the player is not the burn's, or a maze run eats the budget the fires need.
        const clock = new EventClock(performance.now());
        while (clock.spent < BURN_BUDGET_MS && clock.held < EVENT_HOLD_CAP_MS) {
            clock.sample(performance.now(), eventHolds());
            const burnsLeft = Math.max(0, want.ashes - Inventory.countById(SM_ID.ASHES));
            const held = Inventory.countById(SM_ID.LOGS);
            if (burnsLeft === 0 && held >= want.logs) {
                return true;
            }
            if (burnsLeft > 0 && held > want.logs) {
                const outcome = await burnOne(refused, clock, log);
                clock.sample(performance.now(), false);
                if (outcome === 'failed') {
                    return false;
                }
                continue;
            }
            const me = reader.worldTile();
            if (me && Math.max(Math.abs(me.x - SM_TILE.VARROCK_LOGS.x), Math.abs(me.z - SM_TILE.VARROCK_LOGS.z)) > 4
                && !(await Traversal.walkResilient(SM_TILE.VARROCK_LOGS, { radius: 2, attempts: 3, timeoutMs: 60_000, log }))) {
                return false;
            }
            const spawn = await findSceneTarget(() => GroundItems.query().where(g => g.id === SM_ID.LOGS).within(8).nearest(), 4);
            if (!spawn) {
                // Both spawns are taken; they come back on their own timer.
                continue;
            }
            if (await spawn.interact('Take')) {
                await Execution.delayUntil(() => Inventory.countById(SM_ID.LOGS) > held, 8000);
            }
        }
        log(`makeAshes: gave up holding ${Inventory.countById(SM_ID.ASHES)} ashes and ${Inventory.countById(SM_ID.LOGS)} logs`);
        return false;
    };
}

/** Fill an empty vial at the Mort'ton sink, from the one stand its house door can't wall off. */
export async function fillVial(log: (m: string) => void): Promise<boolean> {
    const before = Inventory.countById(SM_ID.VIAL_WATER);
    const here = Game.tile();
    if (!here || here.x !== SM_TILE.SINK.x || here.z !== SM_TILE.SINK.z) {
        await Traversal.walkResilient(SM_TILE.SINK, { radius: 0, attempts: 3, timeoutMs: 180_000, log });
    }
    return useOnLoc(
        SM_ID.VIAL_EMPTY,
        { name: SM_LOC.SINK, near: SM_TILE.SINK, id: SM_LOC_ID.SINK, within: 8 },
        [],
        () => Inventory.countById(SM_ID.VIAL_WATER) > before,
        log
    );
}

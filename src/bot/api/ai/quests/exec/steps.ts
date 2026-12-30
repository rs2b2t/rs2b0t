import { findSceneTarget, Reach } from '../../../walking/Reach.js';
import { reader, type WorldTile } from '../../../../adapter/ClientAdapter.js';
import { Execution } from '../../../execution/Execution.js';
import { EventSignal } from '../../../execution/EventSignal.js';
import { Game } from '../../../game/Game.js';
import Tile from '../../../../geometry/Tile.js';
import { Bank } from '../../../bank/Bank.js';
import { Equipment } from '../../../equipment/Equipment.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Modals } from '../../../ui/widgets/Modals.js';
import { ChatDialog } from '../../../ui/dialogue/ChatDialog.js';
import { Shop } from '../../../shop/Shop.js';
import { bankDistance, bankTile, nearestBank, nearestBanks } from '../../../bank/BankLocations.js';
import { Banking, NEARBY_BANK_RADIUS, seersCountersBlocked } from '../../../bank/Banking.js';
import { Navigator } from '../../../../event/webwalk/Navigator.js';
import { WalkExecutor } from '../../../../event/webwalk/WalkExecutor.js';
import { GroundItems } from '../../../grounditems/GroundItems.js';
import { Locs } from '../../../locs/Locs.js';
import { Npcs } from '../../../npcs/Npcs.js';
import { Traversal } from '../../../walking/Traversal.js';
import { QUEST_ROCK_TYPES, ROCK_TYPES } from '../../../../data/miningRocks.js';
import { leavePothole } from '../defs/junglepotion.js';
import type { QuestStep } from '../engine/types.js';
import { gotoNpc, talkThrough, type LadderHop } from './primitives.js';
import { buyPurseTopUp } from '../engine/provisioning.js';
import { NO_ROOM } from '../engine/room.js';
import { depositForRoom, drawToolsForBankSpace, roomForWithdraw, roomForFetch, slotsForOne } from './room.js';
import { runFightStep } from './fight.js';

/** How deep into the straight-line shortlist to look before giving up. */
const BANK_CANDIDATES = 6;

// Why: from the Lumbridge respawn the 3 closest banks by air, Al Kharid, Shantay Pass and the Duel Arena, sit behind the same 10gp toll gate, and the navigator prunes a fare it can't pay.
// Why: a bot that has died can't reach any of those, and the first bank it can walk to is 3rd on the list, so the navigator is asked for path costs.

/** The nearest bank measured by walking cost. */
async function reachableBank(from: WorldTile, log: (m: string) => void): Promise<Tile | undefined> {
    const candidates = nearestBanks(from).slice(0, BANK_CANDIDATES);
    let best: { tile: Tile; cost: number } | null = null;
    for (const bank of candidates) {
        // Why: stopping once a known route beats the next candidate's crow-flight is exact on open ground, as a walk is never shorter than its straight line.
        // Why: a ladder or a ship can beat that line, so this can settle for a bank short of the cheapest.
        // Why: it can never settle for an unreachable bank, as nothing breaks the loop until a path has already been found.
        // Why: the common case stays at 1 or 2 pathfinds instead of 6.
        if (best !== null && bankDistance(from, bank.tile) >= best.cost) {
            break;
        }
        const path = await Navigator.findPath(from, bank.tile);
        if (path.ok && (best === null || path.cost < best.cost)) {
            best = { tile: bank.tile, cost: path.cost };
        }
    }
    if (best) {
        return best.tile;
    }
    log(`no bank answered a path from (${from.x},${from.z}), trying the closest anyway`);
    return candidates[0]?.tile;
}

export async function openBankLeg(noBankMsg: string, override: Tile | undefined, log: (m: string) => void): Promise<boolean> {
    if (!(await leavePothole(log))) return false;
    const here = Game.tile();
    const stand = override ?? (here ? await reachableBank(here, log) : undefined);
    if (!stand) {
        log(noBankMsg);
        return false;
    }
    // Why: Banking.open honours Shantay's Bank chest (plus its continue) and other non-booth access.
    // Why: hardcoding "Bank booth" / Use-quickly looped forever at Shantay during Tourist Trap buys.
    if (await Banking.open({ stand, log })) return true;
    if (!override) {
        const now = Game.tile();
        if (!now || !stand.equals(bankTile('Seers'))) return false;
        if (WalkExecutor.lastOutcome !== 'failed' && WalkExecutor.lastOutcome !== 'unreachable') return false;
        if (EventSignal.pending({ includeHandling: true }) || reader.countDialogOpen() || ChatDialog.isOpen()) return false;
        if (Bank.isOpen() || Bank.closePending()) return false;
        if (!seersCountersBlocked(now)) return false;
        log('Cannot reach any Seers counter. Trying the Catherby bank');
        return Banking.open({ stand: bankTile('Catherby'), preferNearby: false, log });
    }
    if (!here || bankDistance(here, override) <= NEARBY_BANK_RADIUS) return false;
    if (!ChatDialog.isOpen() || EventSignal.pending()) return false;
    const local = nearestBank(here);
    if (!local?.access || bankDistance(here, local.tile) > NEARBY_BANK_RADIUS) return false;
    log(`bank: ${local.name} dialogue stalled, trying the quest bank at ${override}`);
    return Banking.open({ stand: override, preferNearby: false, log });
}

// Why: `distanceTo` is a plan distance, so the floor below a first-storey shop reads as 4 tiles from it (the Magic Guild counter was directly overhead while the step failed 23 times).
async function ensureAt(anchor: Tile, radius: number, log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here && here.level === anchor.level && anchor.distanceTo(here) <= radius) {
        return true;
    }
    return Traversal.walkResilient(anchor, { radius, attempts: 3, timeoutMs: 90_000, log });
}

async function waitForRestock(item: string, ticks: number, log: (m: string) => void): Promise<boolean> {
    const stock = () => Shop.stock().find(row => row.name.toLowerCase() === item.toLowerCase())?.count;
    if (stock() !== 0) return true;
    log(`buy: waiting for ${item} to restock`);
    const interrupted = () => EventSignal.pending() || !Shop.isOpen();
    const ready = await Execution.delayUntilTicks(() => interrupted() || (stock() ?? 0) > 0, ticks);
    return ready && !interrupted();
}

// Why: `ensureAt` measures through walls, so a street a few tiles from the anchor reads as arrived, and `Shop.open` only clicks Trade: a keeper behind his wall, or behind a door another player shut, answered none of them.

/** Opens the keeper's shop, walking round to his side and opening the door in front of him when the plain Trade gets no answer. */
async function openShop(shop: { npc: string; anchor: Tile }, log: (m: string) => void): Promise<boolean> {
    if (await Shop.open(shop.npc)) {
        return true;
    }
    if (!(await Traversal.walkResilient(shop.anchor, { radius: 3, attempts: 3, timeoutMs: 90_000, log }))) {
        return false;
    }
    return await Reach.entityOp({
        find: () => Npcs.query().name(shop.npc).action('Trade').nearest(),
        op: 'Trade',
        expect: () => Shop.isOpen(),
        openWhenUnreachable: true,
        what: shop.npc,
        log
    }) === 'done';
}

export async function executeStep(step: QuestStep, hops: LadderHop[], log: (m: string) => void): Promise<boolean> {
    switch (step.kind) {
        case 'talk': {
            if (!(await gotoNpc(step.stop, hops, log))) {
                return false;
            }
            return talkThrough(step.stop.npc, step.stop.prefer, log, step.stop.gapMs);
        }
        case 'grabGround': {
            // Why: arriving at the spawn isn't a take; Cook's egg logged grab success with an empty pen.
            // Why: re-query after the walk and Take if it's there, otherwise the gather is still outstanding.
            const tryTake = async (waitTicks = 0): Promise<boolean> => {
                const before = Inventory.count(step.item);
                const g = await findSceneTarget(() => GroundItems.query().name(step.item).within(12).nearest(), waitTicks);
                if (!g) {
                    return false;
                }
                if (!(await g.interact('Take'))) {
                    return false;
                }
                return Execution.delayUntil(() => Inventory.count(step.item) > before, 8000);
            };
            if (await tryTake()) {
                return true;
            }
            if (!(await ensureAt(step.anchor, 2, log))) {
                return false;
            }
            return tryTake(step.waitIfMissing ? 2 : 0);
        }
        case 'pickLoc': {
            if (!(await roomForFetch(slotsForOne(step.item), step.item, log))) {
                return false;
            }
            const find = () => Locs.query().name(step.loc).action(step.op).within(10).nearest();
            let loc = find();
            if (!loc && await ensureAt(step.anchor, 2, log)) {
                loc = await findSceneTarget(find);
            }
            if (!loc) {
                return false;
            }
            const before = Inventory.count(step.item);
            if (!(await loc.interact(step.op))) {
                return false;
            }
            return Execution.delayUntil(() => Inventory.count(step.item) > before, 8000);
        }
        case 'interactLoc': {
            const loc = Locs.query().name(step.loc).action(step.op).within(10).nearest();
            if (!loc) {
                return ensureAt(step.anchor, 2, log);
            }
            if (!(await loc.interact(step.op))) {
                return false;
            }
            if (step.expectItem !== undefined) {
                const item = step.expectItem;
                return Execution.delayUntil(() => Inventory.contains(item), 8000);
            }
            await Execution.delayTicks(3);
            return true;
        }
        case 'useOn': {
            if (step.targetKind === 'item') {
                const held = Inventory.first(step.item);
                if (!held) {
                    log(`useOn: no '${step.item}' in the pack`);
                    return false;
                }
                const targetItem = Inventory.first(step.target);
                if (!targetItem) {
                    log(`useOn: no '${step.target}' in the pack`);
                    return false;
                }
                const beforeProduct = step.product !== undefined ? Inventory.count(step.product) : 0;
                if (!(await held.useOn(targetItem))) {
                    return false;
                }
                if (step.product !== undefined) {
                    const product = step.product;
                    return Execution.delayUntil(() => Inventory.count(product) > beforeProduct, 10_000);
                }
                await Execution.delayTicks(3);
                return true;
            }
            if (!(await ensureAt(step.anchor, 4, log))) {
                return false;
            }
            const held = Inventory.first(step.item);
            if (!held) {
                log(`useOn: no '${step.item}' in the pack`);
                return false;
            }
            const target = step.targetKind === 'npc'
                ? Npcs.query().name(step.target).within(10).nearest()
                : Locs.query().name(step.target).within(10).nearest();
            if (!target) {
                log(`useOn: no '${step.target}' near the anchor`);
                return false;
            }
            const beforeProduct = step.product !== undefined ? Inventory.count(step.product) : 0;
            if (!(await held.useOn(target))) {
                return false;
            }
            if (step.product !== undefined) {
                const product = step.product;
                return Execution.delayUntil(() => Inventory.count(product) > beforeProduct, 10_000);
            }
            await Execution.delayTicks(3);
            return true;
        }
        case 'equip':
            return Equipment.equip(step.item);
        case 'scanBank':
            return openBankLeg('scanBank: no known bank', step.bank, log);
        case 'withdraw': {
            if (!(await openBankLeg('withdraw: no known bank', step.bank, log))) {
                return false;
            }
            // Why: a redraw that came up short fails the step before the kit is drawn, so the quest retries at the bank instead of leaving with less than it kept.
            if (!(await roomForWithdraw(step, log)).ok) {
                if (!step.leaveOpen) {
                    await Modals.close();
                }
                return false;
            }
            let ok = true;
            for (const it of step.items) {
                const withdrawn = it.id === undefined
                    ? await Bank.withdrawX(it.name, it.qty)
                    : await Bank.withdrawXById(it.id, it.qty);
                if (!withdrawn) {
                    const exact = it.id === undefined ? '' : ` (id ${it.id})`;
                    const full = step.room !== undefined && Inventory.free() === 0 ? `: ${NO_ROOM}` : '';
                    log(`withdraw: '${it.name}'${exact} x${it.qty} failed${full}`);
                    ok = false;
                }
            }
            if (!step.leaveOpen) {
                await Modals.close();
            }
            return ok;
        }
        case 'deposit': {
            if (!(await openBankLeg('deposit: no known bank', step.bank, log))) {
                return false;
            }
            const keepIds = new Set(step.keepIds ?? []);
            const shed = new Set(step.shed ?? []);
            const kept = (name: string, id: number): boolean => {
                if (shed.has(id)) {
                    return false;
                }
                if (keepIds.has(id)) {
                    return true;
                }
                const n = name.toLowerCase();
                return step.keep.some(k => step.exactKeep ? n === k.toLowerCase() : n.includes(k.toLowerCase()));
            };
            let ok = await Bank.backpackReady(undefined, log);
            if (ok && (step.fullBankTools || step.fullBankKeep || step.fullBankFallback)) ok = await drawToolsForBankSpace(step, keepIds, kept);
            if (ok) {
                await Bank.depositAllMatching((name, id) => !kept(name, id), log);
                ok = await Bank.backpackReady(undefined, log)
                    && Inventory.items().every(item => kept(item.name ?? '', item.id));
            }
            for (const cap of step.caps ?? []) {
                while (ok && Inventory.countById(cap.id) > cap.qty) {
                    const before = Inventory.countById(cap.id);
                    const item = Inventory.items().find(item => item.id === cap.id);
                    const op = item?.actions().find(op => /^deposit[\s-]+1$/i.test(op));
                    ok = Boolean(item && op && await item.interact(op)
                        && await Execution.delayUntil(() => Inventory.countById(cap.id) < before, 3000)
                        && await Bank.backpackReady(undefined, log));
                }
            }
            if (!ok) {
                log('deposit: backpack contents did not confirm the deposit');
            } else if (step.room !== undefined && !(await depositForRoom(step.room, step.roomKeep ?? {}, log)).ok) {
                ok = false;
            }
            if (!step.leaveOpen) {
                await Modals.close();
            }
            return ok;
        }
        case 'buy': {
            const owned = () => Inventory.count(step.item) + (step.alternative ? Inventory.count(step.alternative) : 0);
            const before = owned();
            const purse = buyPurseTopUp(Inventory.count('Coins'), step.estGp);
            const purseSlot = purse.need && Inventory.count('Coins') === 0 ? 1 : 0;
            if (!(await roomForFetch(slotsForOne(step.item) + purseSlot, `${step.item} from ${step.shop.npc}`, log))) {
                return false;
            }
            if (purse.need) {
                // Why: `reachableBank` picks by walking cost, and Shilo's teller has no booth behind its map icon, so `Banking.open` needs the npc access the location declares.
                if (!(await openBankLeg('buy: no known bank for coins', step.bank, log))) {
                    return false;
                }
                // Why: `withdrawX` adds its count on top of the pack, so asking for the full target draws it twice (Legends' float plus a guild estimate carried 110k into a level-187 demon fight).
                await Bank.withdrawX('Coins', purse.draw);
                await Modals.close();
                if (Inventory.count('Coins') < step.estGp) {
                    log(`buy: bank could not cover ${step.estGp} gp for ${step.item}`);
                    return false;
                }
            }
            if (!(await ensureAt(step.shop.anchor, 3, log))) {
                return false;
            }
            if (!(await openShop(step.shop, log))) {
                log(`buy: could not open ${step.shop.npc}'s shop near the anchor`);
                return false;
            }
            const item = step.alternative && !Shop.stock().some(row => row.name.toLowerCase() === step.item.toLowerCase() && row.count > 0)
                ? step.alternative : step.item;
            if (!step.restockTicks || await waitForRestock(item, step.restockTicks, log)) {
                await Shop.buy(item, step.qty);
            }
            await Shop.close();
            const bought = owned() > before;
            if (step.restockTicks && bought) Execution.noteProgress();
            return bought;
        }
        case 'mineRock': {
            const before = Inventory.count(step.item);
            const rockType = step.rock.replace(/ ore$/i, '');
            const rockIds = ROCK_TYPES[rockType] ?? QUEST_ROCK_TYPES[rockType];
            if (!rockIds) {
                log(`mineRock: no rock-id mapping for '${rockType}'`);
                return false;
            }
            const idSet = new Set(rockIds);
            const rock = Locs.query().where(l => idSet.has(l.id)).action('Mine').within(10).nearest();
            if (!rock) {
                return ensureAt(step.anchor, 3, log);
            }
            if (!(await rock.interact('Mine'))) {
                return false;
            }
            return Execution.delayUntil(() => Inventory.count(step.item) > before, 20_000);
        }
        case 'fight':
            return runFightStep(step, log);
        case 'custom':
            return step.run(log);
        case 'wait':
            await Execution.delayTicks(2);
            return true;
        case 'done':
            return true;
    }
}

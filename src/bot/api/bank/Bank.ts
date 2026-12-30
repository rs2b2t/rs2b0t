import type { InvItemSnapshot, ModalCloseObservation, WorldTile } from '../../adapter/ClientAdapter.js';
import { reader, actions } from '../../adapter/ClientAdapter.js';
import { Input } from '../../input/Input.js';
import { lockedBankAt, nearestBank, type BankNpcAccess, type BankObjectAccess } from './BankLocations.js';
import { BotHost } from '../../runtime/BotHost.js';
import { Execution } from '../execution/Execution.js';
import { Reachability } from '../../event/webwalk/geometry/Reachability.js';
import { WalkExecutor } from '../../event/webwalk/WalkExecutor.js';
import { Traversal } from '../walking/Traversal.js';
import { type Loc, Locs } from '../locs/Locs.js';
import { Npcs } from '../npcs/Npcs.js';
import { ChatDialog } from '../ui/dialogue/ChatDialog.js';
import { backpackCapacity, backpackSnapshots, Inventory } from '../inventory/Inventory.js';
import { ambiguousItemName, liveCatalog, notedId } from '../market/catalog.js';
import { withdrawOp } from './bankOps.js';

export { withdrawOp };

const BANK_CERT_VARP = 115;

export async function selectNoteMode(on: boolean): Promise<boolean> {
    const selected = () => reader.varp(BANK_CERT_VARP) === Number(on);
    if (!Bank.isOpen()) return false;
    if (selected()) return true;
    if (!actions.ifButton(on ? 5386 : 5387)) return false;
    await Execution.delayUntil(() => !Bank.isOpen() || selected(), 2500);
    return Bank.isOpen() && selected();
}

function bankRow(item: string | number): InvItemSnapshot | undefined {
    const rows = reader.bankItems();
    if (typeof item === 'number') return rows.find(row => row.id === item);
    if (ambiguousItemName(item)) return undefined;
    const name = item.toLowerCase();
    const matches = rows.filter(row => row.name?.toLowerCase() === name);
    return matches.length === 1 ? matches[0] : undefined;
}

async function withdrawItem(item: string, op: string): Promise<boolean> {
    if (!await selectNoteMode(false)) return false;
    const row = bankRow(item);
    return !!row && clickInvButtonById(reader.bankItems(), row.id, op);
}

let pendingClose: { readonly baseline: ModalCloseObservation; readonly side: number } | null = null;

function backpackFull(): boolean {
    const size = backpackCapacity();
    return size > 0 && backpackSnapshots().length >= size;
}

export type BackpackItem = Pick<InvItemSnapshot, 'slot' | 'id' | 'name' | 'count'>;

function sameBackpack(
    left: readonly BackpackItem[],
    right: readonly BackpackItem[]
): boolean {
    if (left.length !== right.length) {
        return false;
    }
    return left.every(item => right.some(candidate =>
        candidate.slot === item.slot
        && candidate.id === item.id
        && candidate.count === item.count
    ));
}

// Why: 6 ticks is about the 4 s a withdrawal waits, counted on the server's clock so a stalled connection refuses nothing.

/** Server ticks without an answer after which a deposit with nothing landing behind it counts as refused. */
const REFUSED_AFTER_TICKS = 6;

function stillHeld(item: BackpackItem, pack: readonly BackpackItem[]): boolean {
    return pack.some(row => row.slot === item.slot && row.id === item.id && row.count === item.count);
}

async function bankBackpackReady(): Promise<boolean> {
    if (reader.bankComId() === -1) {
        return false;
    }
    const ready = (): boolean => reader.modals().side !== -1 && reader.bankSideSnapshotReady();
    if (!ready()) {
        await Execution.delayUntil(() => ready() || reader.bankComId() === -1, 2000);
    }
    return reader.bankComId() !== -1 && ready();
}

async function continueObjectBankDialog(log?: (msg: string) => void): Promise<boolean> {
    if (!(await ChatDialog.continue())) {
        log?.('bank: failed to Continue the object dialogue');
        return false;
    }
    if (!(await Execution.delayUntil(() => Bank.isOpen(), 4000))) {
        log?.('bank: object dialogue completed without opening the bank');
        return false;
    }
    return true;
}

async function interactAndCheckBankOpen(booth: Loc, op: string, log?: (msg: string) => void): Promise<boolean> {
    await booth.interact(op);
    if (!(await Execution.delayUntil(() => Bank.isOpen() || ChatDialog.canContinue(), 8000))) {
        return false;
    }
    if (ChatDialog.canContinue() && await continueObjectBankDialog(log)) {
        return true;
    }
    return Bank.isOpen();
}

/**
 * The bank interface.
 * Why: `isOpen()` only checks the component; item data and the deposit view arrive later.
 * @see docs/reference/api-items.md#bank
 */
export const Bank = {
    isOpen(): boolean {
        return reader.bankComId() !== -1;
    },

    // Item data arrives after the component opens and after deposits; counts are 0 until then.
    loaded(): boolean {
        return reader.bankItems().length > 0;
    },

    // Why: `loaded()` means "the list is non-empty", which an empty bank can never satisfy; the fallback covers a bank opening with no deposit side panel to snapshot against.
    ready(): boolean {
        return Bank.isOpen() && (Bank.snapshotReady() || Bank.loaded());
    },

    /** Wait for the item list the open packet promises. */
    async waitReady(timeoutMs = 4000, log?: (msg: string) => void): Promise<boolean> {
        if (!Bank.isOpen() || Bank.ready()) {
            return Bank.ready();
        }
        await Execution.delayUntil(() => !Bank.isOpen() || Bank.ready(), timeoutMs);
        if (Bank.isOpen() && !Bank.ready()) {
            log?.('bank: opened but the item list never arrived');
        }
        return Bank.ready();
    },

    snapshotReady(): boolean {
        return reader.bankSnapshotReady();
    },

    snapshotGeneration(): number {
        return reader.bankSnapshotGeneration();
    },

    async waitSnapshotAfter(generation: number, timeoutMs = 4000): Promise<boolean> {
        if (generation < 0) {
            return false;
        }
        const refreshed = () => reader.bankSnapshotGeneration() > generation && reader.bankSnapshotReady();
        await Execution.delayUntil(() => !Bank.isOpen() || refreshed(), timeoutMs);
        return Bank.isOpen() && refreshed();
    },

    /** @internal */
    normalBackpackSnapshot(): BackpackItem[] | null {
        if (Bank.isOpen() || reader.inventorySize() !== 28 || !reader.inventorySnapshotReady()) {
            return null;
        }
        return reader.inventory().map(({ slot, id, name, count }) => ({ slot, id, name, count }));
    },

    /** @internal */
    async backpackReady(
        expected?: readonly BackpackItem[],
        log?: (msg: string) => void
    ): Promise<boolean> {
        if (!(await bankBackpackReady())) {
            log?.('bank: side backpack modal did not become ready');
            return false;
        }
        if (!expected) {
            return true;
        }
        await Execution.delayUntil(
            () => !Bank.isOpen()
                || (reader.bankSideSnapshotReady() && sameBackpack(reader.bankSideItems(), expected)),
            4000
        );
        const ready = Bank.isOpen()
            && reader.bankSideSnapshotReady()
            && sameBackpack(reader.bankSideItems(), expected);
        if (!ready) {
            log?.('bank: side backpack did not match the pre-open backpack');
        }
        return ready;
    },

    // bank_main:com_93/94 (5386/5387) = Note/Item; opening the bank resets to Item, so set after opening
    async setNoteMode(on: boolean): Promise<void> {
        await selectNoteMode(on);
    },

    items(): InvItemSnapshot[] {
        return reader.bankItems();
    },

    count(name: string): number {
        const wanted = name.toLowerCase();
        return reader
            .bankItems()
            .filter(i => i.name?.toLowerCase() === wanted)
            .reduce((sum, i) => sum + i.count, 0);
    },

    countById(id: number): number {
        return reader
            .bankItems()
            .filter(i => i.id === id)
            .reduce((sum, i) => sum + i.count, 0);
    },

    withdraw(name: string, op: string = 'Withdraw-1'): boolean | Promise<boolean> {
        return withdrawItem(name, op);
    },

    withdrawById(id: number, op: string = 'Withdraw-1'): boolean | Promise<boolean> {
        return clickInvButtonById(reader.bankItems(), id, op);
    },

    async withdrawX(item: string | number, count: number, form: 'unnoted' | 'noted' = 'unnoted'): Promise<boolean> {
        if (count <= 0) return true;
        const row = bankRow(item);
        if (!row) return false;
        const expected = form === 'noted' ? notedId(liveCatalog(), row.id) : row.id;
        if (expected === null) return false;
        return Bank.withdrawXById(row.id, count, expected);
    },

    // Why: in note mode the pack receives the noted obj with a different id, so `landsAsId` says what to watch for; without it the wait times out on a withdraw that worked.
    async withdrawXById(id: number, count: number, landsAsId: number = id): Promise<boolean> {
        if (count <= 0) {
            return true;
        }
        if (!(await bankBackpackReady())) {
            return false;
        }
        if (!await selectNoteMode(landsAsId !== id)) return false;
        const invCount = (): number => Inventory.countById(landsAsId);
        const item = reader.bankItems().find(i => i.id === id);
        if (!item) {
            return false;
        }
        const before = invCount();
        const available = Math.max(0, item.count);
        if (available === 0) {
            return false;
        }
        const take = Math.min(count, available);
        const target = before + take;
        const fixedOp = take === 1 || take === 5 || take === 10 ? withdrawOp(item.ops, `${take}`) : null;
        const op = fixedOp ?? withdrawOp(item.ops, 'x');
        if (!op || !(await clickInvButtonById(reader.bankItems(), id, op))) {
            return false;
        }
        if (!fixedOp) {
            if (!(await Execution.delayUntil(() => reader.countDialogOpen(), 3000))) {
                return false;
            }
            if (!actions.answerCountDialog(take)) {
                return false;
            }
        }
        return Execution.delayUntil(
            () => invCount() >= target || (invCount() > before && backpackFull()),
            4000
        );
    },

    /**
     * Fill the pack from one bank item: Withdraw-All when the op exists, otherwise Withdraw-X for the free slots.
     * Why: the 10-at-a-time fallback is several clicks slower than one X (#710).
     */
    async withdrawLoad(name: string | number): Promise<boolean> {
        if (!(await bankBackpackReady())) {
            return false;
        }
        if (!(await selectNoteMode(false))) return false;
        const item = bankRow(name);
        if (!item || item.count <= 0) {
            return false;
        }
        const want = Inventory.free();
        if (want <= 0) {
            return true;
        }
        const allOp = withdrawOp(item.ops, 'all');
        if (allOp) {
            const count = (): number => Inventory.countById(item.id);
            const before = count();
            const target = before + Math.min(want, item.count);
            if (!(await Bank.withdrawById(item.id, allOp))) {
                return false;
            }
            return Execution.delayUntil(
                () => count() >= target || (count() > before && backpackFull()),
                4000
            );
        }
        return Bank.withdrawXById(item.id, want);
    },

    deposit(name: string, op: string = 'Deposit-1'): boolean | Promise<boolean> {
        return clickInvButton(reader.bankSideItems(), name, op);
    },

    async depositXById(id: number, count: number): Promise<boolean> {
        if (count <= 0) return true;
        if (!(await bankBackpackReady())) return false;
        const held = Inventory.countById(id);
        if (held < count) return false;
        const amount = count === held ? 'All' : [1, 5, 10].includes(count) ? String(count) : 'X';
        if (!(await clickInvButtonById(reader.bankSideItems(), id, 'Deposit-' + amount))) return false;
        if (amount === 'X') {
            await Execution.delayUntil(() => !Bank.isOpen() || reader.countDialogOpen(), 3000);
            if (!Bank.isOpen() || !reader.countDialogOpen() || !actions.answerCountDialog(count)) return false;
        }
        const landed = () => Bank.isOpen() && reader.bankSideSnapshotReady() && Inventory.countById(id) === held - count;
        await Execution.delayUntil(() => !Bank.isOpen() || landed(), 4000);
        return landed();
    },

    async depositInventory(): Promise<void> {
        await Bank.depositAllMatching(() => true);
    },

    // Why: the server answers clicks in order, so once a deposit lands, everything clicked before it and still held was refused; silence alone may be a late update.
    async depositAllMatching(
        match: (name: string, id: number) => boolean,
        log?: (msg: string) => void,
        batchSize: 1 | 5 = 1,
        { stopOnStall = false } = {}
    ): Promise<void> {
        const asked = new Map<number, { item: InvItemSnapshot; tick: number }>();
        const refused = new Set<number>();
        for (let guard = 0; guard < 32; guard++) {
            let items = reader.bankSideItems();
            if (items.length === 0 && Bank.isOpen() && !reader.bankSideSnapshotReady()) {
                log?.('deposit view not ready — waiting for the side backpack');
                await Execution.delayUntil(() => reader.bankSideSnapshotReady() || reader.bankSideItems().length > 0 || !Bank.isOpen(), 1200);
                items = reader.bankSideItems();
            }
            const batch = new Map<number, InvItemSnapshot>();
            for (const item of [...items.filter(row => !asked.has(row.id)), ...items.filter(row => asked.has(row.id))]) {
                if (batch.has(item.id) || refused.has(item.id) || !match(item.name ?? '', item.id)) continue;
                const allOp = item.ops.findIndex(op => op?.toLowerCase().includes('all'));
                const op = allOp !== -1 ? allOp + 1 : bestOpIndex(item.ops);
                if (op === -1) continue;
                batch.set(item.id, item);
                Input.invButton(item.id, item.slot, item.comId, op);
                if (batch.size === batchSize) break;
            }
            if (!batch.size) return;
            if (batchSize === 1) {
                for (const [id, item] of batch) {
                    if (!asked.has(id)) asked.set(id, { item, tick: BotHost.tickCount });
                }
            }
            const watched = batchSize === 1 ? [...asked.values()].map(({ item }) => item) : [...batch.values()];
            const changed = await Execution.delayUntil(() => {
                const current = reader.bankSideItems();
                return !Bank.isOpen() || watched.some(item => !stillHeld(item, current));
            }, 2000);
            if (!Bank.isOpen() || (!changed && (stopOnStall || batchSize > 1))) return;

            const current = reader.bankSideItems();
            let landed = false;
            for (const [id, { item, tick }] of [...asked].reverse()) {
                if (!stillHeld(item, current)) {
                    landed = true;
                    asked.delete(id);
                } else if (landed || (!changed && BotHost.tickCount - tick >= REFUSED_AFTER_TICKS)) {
                    asked.delete(id);
                    refused.add(id);
                    log?.(`the bank will not take ${item.name ?? `obj ${id}`}, leaving it in the pack`);
                }
            }
        }
    },

    async openBooth(stand: WorldTile, boothName: string, op: string, log?: (msg: string) => void): Promise<boolean> {
        const locked = lockedBankAt(stand);
        if (locked) {
            log?.(`bank: cannot use ${locked.name}; access requirements not met`);
            return false;
        }
        const pick = (acts: string[]): string | undefined =>
            acts.find(a => a.toLowerCase() === op.toLowerCase()) ?? acts.find(a => /^use/i.test(a)) ?? acts[0];

        for (let attempt = 0; attempt < 4 && !Bank.isOpen(); attempt++) {
            const booth = Locs.query().name(boothName).where(l => l.actions().length > 0 && !lockedBankAt(l.tile())).nearest()
                ?? Locs.query().name(boothName).where(l => !lockedBankAt(l.tile())).nearest();
            if (!booth) {
                log?.(`no '${boothName}' in the scene — waiting`);
                await Execution.delayTicks(2);
                continue;
            }

            const chosen = pick(booth.actions());
            if (chosen && await interactAndCheckBankOpen(booth, chosen, log)) {
                return openedReady(log);
            }

            log?.(`booth didn't open from here — stepping near (${stand.x}, ${stand.z}, ${stand.level})`);
            // radius 1: adjacent is enough to click the booth; an exact-tile pin looks robotic.
            // 90s: 15s was too short for long camp-to-bank legs (Rimmington to Fally E).
            await Traversal.walkTo(stand, { radius: 1, timeoutMs: 90_000, log });
            await Execution.delayTicks(1);
            const adj = Locs.query().name(boothName).where(l => l.actions().length > 0 && l.distance() <= 1 && !lockedBankAt(l.tile())).nearest();
            const adjOp = adj ? pick(adj.actions()) : undefined;
            if (adj && adjOp) {
                await adj.interact(adjOp);
                if (await Execution.delayUntil(() => Bank.isOpen() || ChatDialog.canContinue(), 4000)) {
                    if (ChatDialog.canContinue() && await continueObjectBankDialog(log)) { return openedReady(log); }
                }
            }
        }
        return openedReady(log);
    },

    /**
     * @internal Open a bank that lives behind a conversation.
     * Why: Gundai chats, offers 2 options, and only runs `@openbank` once the right one is picked, so this drives the dialogue.
     */
    async openNpcAccess(access: BankNpcAccess, log?: (msg: string) => void): Promise<boolean> {
        for (let attempt = 0; attempt < 3 && !Bank.isOpen(); attempt++) {
            if (!ChatDialog.isOpen() && !ChatDialog.canContinue()) {
                const banker = Npcs.query().name(access.name).action(access.op).nearest();
                if (!banker) {
                    log?.(`no '${access.name}' in the scene to bank with`);
                    await Execution.delayTicks(1);
                    continue;
                }
                await banker.interact(access.op);
                if (!(await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue() || Bank.isOpen(), 6000))) {
                    log?.(`'${access.name}' never opened a dialogue`);
                    continue;
                }
            }
            for (let guard = 0; guard < 12 && !Bank.isOpen(); guard++) {
                const want = access.choose?.toLowerCase();
                if (want && ChatDialog.options().some(o => o.toLowerCase().includes(want))) {
                    await ChatDialog.chooseOption(access.choose);
                } else if (ChatDialog.canContinue()) {
                    await ChatDialog.continue();
                } else {
                    break;
                }
            }
            await Execution.delayUntil(() => Bank.isOpen(), 3000);
        }
        if (!Bank.isOpen()) {
            log?.(`could not get ${access.name} to open the bank`);
        }
        return openedReady(log);
    },

    async openNearestAccess(access: BankObjectAccess, log?: (msg: string) => void, onWalkInterrupted?: () => void): Promise<boolean> {
        if (Bank.isOpen()) {
            return openedReady(log);
        }

        if (access.openFirst && !locWithAction(access.name, access.op)) {
            const opener = access.openFirst;
            for (let attempt = 0; attempt < 3 && !Bank.isOpen(); attempt++) {
                const closed = locWithAction(opener.name, opener.op);
                if (!closed) {
                    log?.(`no '${opener.name}' with '${opener.op}' in the scene`);
                    await Execution.delayTicks(1);
                    continue;
                }

                log?.(`opening '${opener.name}' before banking`);
                if (!(await closed.interact(opener.op))) {
                    log?.(`could not '${opener.op}' '${opener.name}'`);
                    await Execution.delayTicks(1);
                    continue;
                }

                if (await Execution.delayUntil(() => Bank.isOpen() || locWithAction(access.name, access.op) !== null, 8000)) {
                    break;
                }
            }

            if (!Bank.isOpen() && !locWithAction(access.name, access.op)) {
                log?.(`'${access.name}' never became usable`);
                return false;
            }
        }

        return Bank.isOpen() ? openedReady(log) : Bank.openNearest(access.name, access.op, log, onWalkInterrupted);
    },

    closePending(): boolean {
        return pendingClose !== null && !Bank.isOpen();
    },

    /** Close the bank modal so inventory ops (Wield, Use, Bury, ...) hit the backpack again. */
    async close(timeoutMs = 3000): Promise<boolean> {
        if (Bank.isOpen()) {
            // Why: closeModal clears the bank synchronously, so a visible bank has reopened.
            pendingClose = null;
            const baseline = reader.modalCloseObservation?.();
            if (baseline === null || (baseline === undefined && reader.attached?.())) {
                return false;
            }
            const side = reader.modals().side;
            if (!actions.closeModal()) {
                return false;
            }
            if (baseline === undefined) {
                return Execution.delayUntil(
                    () => !Bank.isOpen() && (side === -1 || reader.modals().side !== side), timeoutMs
                );
            }
            pendingClose = { baseline, side };
        } else if (!pendingClose) {
            return true;
        }
        const pending = pendingClose;
        const closed = (): boolean => !Bank.isOpen() && (pending.side === -1 || reader.modals().side !== pending.side);
        const current = reader.modalCloseObservation?.();
        if (current?.session !== pending.baseline.session) {
            pendingClose = null;
            return false;
        }
        await Execution.delayUntil(() => {
            const observation = reader.modalCloseObservation?.();
            return observation?.session !== pending.baseline.session
                || (observation.generation > pending.baseline.generation && closed());
        }, timeoutMs);
        const observation = reader.modalCloseObservation?.();
        const sameSession = observation?.session === pending.baseline.session;
        const acknowledged = sameSession && observation.generation > pending.baseline.generation;
        if ((!sameSession || acknowledged) && pendingClose === pending) {
            pendingClose = null;
        }
        return acknowledged && closed();
    },

    async openNearest(boothName: string, op: string, log?: (msg: string) => void, onWalkInterrupted?: () => void): Promise<boolean> {
        const pick = (acts: string[]): string | undefined =>
            acts.find(a => a.toLowerCase() === op.toLowerCase()) ?? acts.find(a => /^use|^bank/i.test(a)) ?? acts[0];
        const booths = (filter?: (l: Loc) => boolean) => Locs.query().name(boothName)
            .where(l => l.actions().length > 0 && !lockedBankAt(l.tile()) && (!filter || filter(l)));
        const inReach = (l: Loc) => l.distance() <= 1 && Reachability.canReach(l.tile(), { adjacentOk: true, maxSteps: 0 });

        for (let attempt = 0; attempt < 6; attempt++) {
            if (Bank.isOpen() && await openedReady(log)) return true;

            const nearest = booths(inReach).nearest() ?? booths().nearest();
            if (!nearest) {
                log?.(`no usable '${boothName}' in the scene`);
                return false;
            }

            const booth = nearest.distance() <= 1 ? nearest : booths()
                .within(nearest.distance())
                .results()
                .find(l => Reachability.canReach(l.tile(), { adjacentOk: true })) ?? nearest;
            const chosen = pick(booth.actions());
            if (chosen) {
                log?.(`bank: '${chosen}' '${boothName}' at ${booth.tile()} (attempt ${attempt + 1}/6)`);
                if (await interactAndCheckBankOpen(booth, chosen, log)) {
                    continue;
                }
            }

            const tile = booth.tile();
            const current = booths(l => l.tile().equals(tile)).nearest();
            if (!current) {
                const replacement = booths().nearest();
                if (!replacement) return false;
                if (replacement.distance() <= 4) continue;
                const here = reader.worldTile();
                if (!here || boothName !== 'Bank booth') return false;
                const stand = nearestBank(here)?.tile;
                if (!stand || stand.distanceTo(here) > 4 || stand.distanceTo(replacement.tile()) > 4) return false;
                continue;
            }
            if (current.distance() > 1) {
                const stand = bankStand(tile);
                if (stand) {
                    log?.(`booth didn't open — stepping to the bank counter at (${stand.x}, ${stand.z})`);
                } else {
                    log?.(`no reachable tile beside '${boothName}' yet — closing in`);
                }
                const arrived = await Traversal.walkTo(stand ?? tile, { radius: 1, timeoutMs: 15000, log });
                if (!arrived && WalkExecutor.lastOutcome === 'interrupted' && onWalkInterrupted) {
                    onWalkInterrupted();
                    return false;
                }
            }

            const adjacent = booths(inReach).nearest() ?? booths(l => l.distance() <= 1 || l.tile().equals(tile)).nearest();
            if (!adjacent) return false;
            const adjOp = pick(adjacent.actions());
            if (adjOp) {
                await adjacent.interact(adjOp);
                if (await Execution.delayUntil(() => Bank.isOpen() || ChatDialog.canContinue(), 4000)) {
                    if (ChatDialog.canContinue()) await continueObjectBankDialog(log);
                }
            }
        }
        return openedReady(log);
    }
};

// Why: `isOpen()` is only the component existing, and callers read counts on the next line, so the open isn't done until the server has sent the contents.
async function openedReady(log?: (msg: string) => void): Promise<boolean> {
    if (!Bank.isOpen()) {
        return false;
    }
    await Bank.waitReady(4000, log);
    return Bank.isOpen();
}

function locWithAction(name: string, op: string) {
    const wanted = op.toLowerCase();
    return Locs.query()
        .name(name)
        .where(loc => loc.actions().some(action => action.toLowerCase() === wanted))
        .nearest();
}

function bankStand(booth: WorldTile): WorldTile | null {
    const me = reader.worldTile();
    const neighbours: WorldTile[] = [
        { x: booth.x + 1, z: booth.z, level: booth.level },
        { x: booth.x - 1, z: booth.z, level: booth.level },
        { x: booth.x, z: booth.z + 1, level: booth.level },
        { x: booth.x, z: booth.z - 1, level: booth.level }
    ];
    const reachable = neighbours.filter(t => Reachability.canReach(t));
    if (reachable.length === 0) {
        return null;
    }
    if (!me) {
        return reachable[0];
    }
    const cheb = (t: WorldTile) => Math.max(Math.abs(t.x - me.x), Math.abs(t.z - me.z));
    return reachable.sort((a, b) => cheb(a) - cheb(b))[0];
}

function clickInvButton(items: InvItemSnapshot[], name: string, opLabel: string): boolean | Promise<boolean> {
    const wanted = name.toLowerCase();
    return clickInvButtonMatching(items, i => i.name?.toLowerCase() === wanted, opLabel);
}

function clickInvButtonById(items: InvItemSnapshot[], id: number, opLabel: string): boolean | Promise<boolean> {
    return clickInvButtonMatching(items, i => i.id === id, opLabel);
}

function clickInvButtonMatching(
    items: InvItemSnapshot[],
    matches: (item: InvItemSnapshot) => boolean,
    opLabel: string
): boolean | Promise<boolean> {
    const item = items.find(matches);
    if (!item) {
        return false;
    }

    const norm = (s: string): string => s.toLowerCase().replace(/[\s-]+/g, ' ').trim();
    const opWanted = norm(opLabel);
    for (let i = 0; i < item.ops.length; i++) {
        const op = item.ops[i];
        if (op !== null && norm(op) === opWanted) {
            return Input.invButton(item.id, item.slot, item.comId, i + 1);
        }
    }

    return false;
}

function bestOpIndex(ops: (string | null)[]): number {
    for (let i = ops.length - 1; i >= 0; i--) {
        if (ops[i]) {
            return i + 1;
        }
    }

    return -1;
}

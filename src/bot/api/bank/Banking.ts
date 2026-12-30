import { SCENE_SIZE, type WorldTile } from '../../adapter/ClientAdapter.js';
import {
    bankDistance,
    bankTile,
    lockedBankAt,
    nearestBank,
    nearestBankReachable,
    type BankLocation,
    type BankNpcAccess,
    type BankObjectAccess
} from './BankLocations.js';
import { WalkExecutor } from '../../event/webwalk/WalkExecutor.js';
import { Navigator } from '../../event/webwalk/Navigator.js';
import { Reachability } from '../../event/webwalk/geometry/Reachability.js';
import { Execution } from '../execution/Execution.js';
import { Game } from '../game/Game.js';
import Tile from '../../geometry/Tile.js';
import { Traversal, type WalkResilientOptions } from '../walking/Traversal.js';
import { Bank } from './Bank.js';
import { Inventory } from '../inventory/Inventory.js';
import { Locs } from '../locs/Locs.js';
import { depositAllExcept, depositMatcher } from './bankRules.js';
import { walkOpening } from '../../event/webwalk/walkOpening.js';

/**
 * Snap radius for "I'm already at a bank", booth underfoot or local stand.
 * Why: wider than a single booth tile so starting next to Draynor still counts when the script's camp bank is Edgeville (Barb fly restock).
 */
export const NEARBY_BANK_RADIUS = 14;

export function seersCountersBlocked(here: WorldTile): boolean {
    if (bankTile('Seers').distanceTo(here) > 5 || !Reachability.probeable(here)) return false;
    const booths = Locs.query().name('Bank booth').action('Use-quickly').within(NEARBY_BANK_RADIUS).results();
    return booths.length > 0 && booths.every(booth => {
        const tile = booth.tile();
        return Reachability.probeable(tile) && !Reachability.canReach(tile, { adjacentOk: true, maxSteps: SCENE_SIZE ** 2 });
    });
}

export {
    COMMON_BANK_LOOT,
    PERIODIC_BANK_SETTINGS,
    RANDOM_EVENT_CASKET_ID,
    depositAllExcept,
    depositMatcher,
    isDisposableGatherJunk,
    matchesCommonBankLoot,
    parseBankStrategy,
    shouldBankNow,
    type BankStrategy,
    type BankTriggerState
} from './bankRules.js';

export interface BankDestination {
    name: string;
    tile: WorldTile;
    access?: BankObjectAccess;
    /** Set when the banker is an npc (Gundai). */
    npcAccess?: BankNpcAccess;
}

/** A bank behind a conversation opens differently from one behind a booth. */
export function openBankAccess(
    dest: { access?: BankObjectAccess; npcAccess?: BankNpcAccess } | null,
    fallback: BankObjectAccess,
    log?: (m: string) => void,
    onWalkInterrupted?: () => void
): boolean | Promise<boolean> {
    if (dest?.npcAccess) {
        return Bank.openNpcAccess(dest.npcAccess, log);
    }
    return Bank.openNearestAccess(dest?.access ?? fallback, log, onWalkInterrupted);
}

export async function openNearestBank(bot: { setStatus(status: string): void; log(message: string): void }, status?: string): Promise<BankLocation | null> {
    const here = Game.tile();
    const bank = here && nearestBank(here);
    if (!here || !bank) {
        bot.log('no reachable bank');
        return null;
    }

    bot.setStatus(status ?? `banking at ${bank.name}`);
    const log = (message: string) => bot.log(`  ${message}`);
    if (bank.tile.level !== here.level || bank.tile.distanceTo(here) > 4) {
        if (!(await Traversal.walkResilient(bank.tile, { radius: 3, attempts: 4, timeoutMs: 180_000, log }))) {
            bot.log('walk to the bank failed — retrying');
            return null;
        }
    }
    if (!(await openBankAccess(bank, { name: 'Bank booth', op: 'Use-quickly' }, log))) {
        bot.log('could not open the bank — retrying');
        return null;
    }
    return bank;
}

/**
 * Start-of-script pack cleanup (#170): deposit anything off the keep list so the bot can start with a junk pack.
 * Why: true when nothing needed banking or the purge finished; false when junk remains and the bank couldn't be opened or deposited.
 */
export async function purgePackAtBank(opts: {
    /** Exact display names to keep (case-insensitive), e.g. pickaxe / rod. */
    keep: Iterable<string>;
    stand?: WorldTile | null;
    /** Forced bank destination (Bank location setting) when no stand is given. */
    destination?: BankDestination;
    preferNearby?: boolean;
    boothName?: string;
    boothOp?: string;
    obstacles?: string[];
    log?: (msg: string) => void;
}): Promise<boolean> {
    const log = opts.log ?? (() => {});
    const deposit = depositAllExcept(opts.keep);
    const junk = Inventory.items().filter(i => deposit(i.name ?? ''));
    if (junk.length === 0) {
        return true;
    }
    log(
        `start purge: banking ${junk.length} stack(s) ` +
            `(keep: ${[...opts.keep].join(', ') || 'none'})`
    );
    if (
        !(await Banking.open({
            stand: opts.stand ?? null,
            destination: opts.destination,
            preferNearby: opts.preferNearby,
            boothName: opts.boothName,
            boothOp: opts.boothOp,
            obstacles: opts.obstacles,
            log
        }))
    ) {
        log('start purge: could not open bank — leaving pack as-is');
        return false;
    }
    await Bank.depositAllMatching((name) => deposit(name));
    await Bank.close().catch(() => undefined);
    const left = Inventory.items().filter(i => deposit(i.name ?? ''));
    if (left.length > 0) {
        log(`start purge: still holding ${left.length} junk stack(s) after deposit`);
        return false;
    }
    log('start purge: pack cleared');
    return true;
}

function realBooth(boothName: string, log: (message: string) => void) {
    const skipped = new Set<string>();
    return Locs.query()
        .name(boothName)
        .where(l => {
            if (l.actions().length === 0) return false;
            const locked = lockedBankAt(l.tile());
            if (!locked) return true;
            if (!skipped.has(locked.name)) {
                log(`bank: skipping ${locked.name}; access requirements not met`);
                skipped.add(locked.name);
            }
            return false;
        })
        .nearest();
}

export interface OpenBankOpts {
    onWalkInterrupted?: () => void;
    onUnreachableBank?: (destination: BankDestination) => void;
    avoidZones?: WalkResilientOptions['avoidZones'];
    /**
     * Preset bank stand (location table). Used when no bank is already nearby.
     * Nearby booth / local nearestBank always wins when {@link preferNearby} is on.
     */
    stand?: WorldTile | null;
    boothName?: string;
    boothOp?: string;
    /**
     * Openable obstacles on the way to a preset stand (doors/gates).
     * Empty = plain walkResilient to the stand.
     */
    obstacles?: string[];
    /** Optional forced destination when no booth is in scene and stand is unset. */
    destination?: BankDestination;
    /**
     * Prefer a bank already underfoot or in the local scene over a distant preset stand; default true.
     * Why: starting next to Draynor must not web-walk to Edgeville because the camp table says Edgeville.
     */
    preferNearby?: boolean;
    /** Chebyshev / booth distance for nearby snap. Default {@link NEARBY_BANK_RADIUS}. */
    nearbyRadius?: number;
    log?: (msg: string) => void;
}

export type BankOpenRoute = 'already-open' | 'scene-booth' | 'local-bank' | 'preset-stand' | 'nearest-fallback';

/**
 * Pure routing for {@link Banking.open}, unit-tested without the client.
 * Nearby scene booth or local known bank beats a distant camp/vendor stand.
 */
export function resolveBankOpenRoute(input: {
    bankOpen?: boolean;
    here: WorldTile | null;
    stand?: WorldTile | null;
    /** Distance to a usable booth in scene, or null if none within radius. */
    nearbyBoothDist: number | null;
    nearest: BankLocation | null;
    preferNearby?: boolean;
    nearbyRadius?: number;
}): BankOpenRoute {
    if (input.bankOpen) {
        return 'already-open';
    }
    const prefer = input.preferNearby !== false;
    const radius = input.nearbyRadius ?? NEARBY_BANK_RADIUS;
    if (prefer && input.nearbyBoothDist !== null && input.nearbyBoothDist <= radius) {
        return 'scene-booth';
    }
    const here = input.here;
    if (prefer && here && input.nearest) {
        const localD = bankDistance(here, input.nearest.tile);
        if (localD <= radius) {
            const stand = input.stand;
            // Already at/near a bank that isn't the preset, use it (Draynor vs Edgeville).
            if (!stand || bankDistance(here, stand) > radius) {
                return 'local-bank';
            }
            // Preset stand is also local (same bank area), still fine to walk the stand.
        }
    }
    if (input.stand) {
        return 'preset-stand';
    }
    return 'nearest-fallback';
}

function asTile(t: WorldTile): Tile {
    return t instanceof Tile ? t : new Tile(t.x, t.z, t.level);
}

export const Banking = {
    /**
     * Open a bank for script work (deposit, withdraw, restock).
     * Why: this neither deposits nor returns, callers own the bank session.
     */
    async open(opts: OpenBankOpts = {}): Promise<boolean> {
        const boothName = opts.boothName ?? 'Bank booth';
        const boothOp = opts.boothOp ?? 'Use-quickly';
        const log = opts.log ?? (() => {});
        const obstacles = (opts.obstacles ?? []).map(s => s.trim().toLowerCase()).filter(Boolean);
        const preferNearby = opts.preferNearby !== false;
        const nearbyRadius = opts.nearbyRadius ?? NEARBY_BANK_RADIUS;

        if (Bank.isOpen()) {
            return true;
        }

        let here = Game.tile();
        const sceneBooth = realBooth(boothName, log);
        const boothNear = preferNearby && sceneBooth && sceneBooth.distance() <= nearbyRadius ? sceneBooth : null;
        const nearest = here ? nearestBank(here) : null;
        const route = resolveBankOpenRoute({
            bankOpen: false,
            here,
            stand: opts.stand ?? null,
            nearbyBoothDist: boothNear ? boothNear.distance() : null,
            nearest,
            preferNearby,
            nearbyRadius
        });

        let interrupted = false;
        const onInterrupted = opts.onWalkInterrupted && (() => {
            interrupted = true;
            opts.onWalkInterrupted?.();
        });
        const openAccess = (bank: BankDestination | null) =>
            openBankAccess(bank, { name: boothName, op: boothOp }, log, onInterrupted);
        const boothExists = (tile: Tile) => Locs.query().name(boothName).where(l => l.tile().equals(tile)).exists();
        if (route === 'scene-booth') {
            log(`bank: booth within ${nearbyRadius} — opening here (skip long walk)`);
            if (await openAccess(null)) return true;
            const now = Game.tile();
            if (interrupted || !now || !boothNear) return false;
            const tile = boothNear.tile();
            if (tile.distanceTo(now) <= nearbyRadius) {
                if (boothName !== 'Bank booth' || boothExists(tile)) return false;
                log(`bank: booth at ${tile} disappeared, routing from the current tile`);
            } else {
                log('bank: left the nearby booth during opening, routing from the current tile');
            }
            return Banking.open({ ...opts, preferNearby: false });
        }

        const walk = async (tile: WorldTile, radius: number) => {
            const arrived = await Traversal.walkResilient(asTile(tile), {
                radius, timeoutMs: 120_000, avoidZones: opts.avoidZones, log,
                interruptDuringEventHandling: !!opts.onWalkInterrupted
            });
            if (!arrived && WalkExecutor.lastOutcome === 'interrupted') opts.onWalkInterrupted?.();
            return arrived;
        };

        if (route === 'local-bank' && nearest) {
            log(`bank: local ${nearest.name} bank — using it instead of distant preset`);
            if (!(await walk(nearest.tile, 4))) return false;
            return openAccess(nearest);
        }

        if (route === 'preset-stand' && opts.stand) {
            const stand = asTile(opts.stand);
            const locked = lockedBankAt(stand);
            if (locked) {
                log(`bank: cannot use ${locked.name}; access requirements not met`);
                return false;
            }
            if (obstacles.length > 0) {
                await walkOpening(stand, 2, obstacles, log);
            } else {
                if (!(await walk(stand, 2))) return false;
            }
            // Shantay / Duel Arena / Gundai: the known bank's access beats a generic booth name.
            const known = nearestBank(stand);
            if (
                known
                && (known.access || known.npcAccess)
                && bankDistance(stand, known.tile) <= nearbyRadius
            ) {
                log(`bank: ${known.name} uses ${known.npcAccess ? 'npc' : 'object'} access`);
                return openAccess(known);
            }
            return Bank.openBooth(stand, boothName, boothOp, log);
        }

        let destination: BankDestination | null = null;
        if (sceneBooth) {
            const tile = sceneBooth.tile();
            const distantBooth = boothName === 'Bank booth' && sceneBooth.distance() > nearbyRadius;
            const bank = distantBooth ? nearestBank(tile) : null;
            if (bank && bank.tile.distanceTo(tile) <= NEARBY_BANK_RADIUS) {
                destination = bank;
            } else if (!distantBooth || Reachability.canReach(tile, { adjacentOk: true, maxSteps: SCENE_SIZE ** 2 })) {
                log(`bank: opening visible '${boothName}' at ${tile}`);
                if (await openAccess(null)) return true;
                if (interrupted || !distantBooth) return false;
                if (boothExists(tile)) return false;
                here = Game.tile();
                if (!here) return false;
                log(`bank: booth at ${tile} disappeared, routing from the current tile`);
            } else {
                log(`bank: skipping distant '${boothName}' at ${tile} with no local route`);
            }
        }
        if (!destination) {
            // Why: nearestBank is air-ranked and in a dungeon every bank floats ~the same distance, so rank real routes instead; the air-nearest bank remains the no-route fallback.
            destination = opts.destination ?? (here ? await nearestBankReachable(here, Navigator) : nearest);
        }
        if (destination) {
            log(`bank: web-walking to the ${destination.name} bank at ${destination.tile}`);
            if (!(await walk(destination.tile, 4))) {
                log(`bank: could not reach ${destination.name}`);
                if (WalkExecutor.lastOutcome === 'unreachable') opts.onUnreachableBank?.(destination);
                return false;
            }
        }

        return openAccess(destination);
    },

    async bankNearest(opts: {
        deposit: (name: string) => boolean;
        onWalkInterrupted?: () => void;
        commonJunk?: boolean;
        destination?: BankDestination;
        returnTo?: WorldTile;
        boothName?: string;
        boothOp?: string;
        afterDeposit?: () => void | Promise<void>;
        log?: (msg: string) => void;
    }): Promise<boolean> {
        const log = opts.log ?? (() => {});
        if (
            !(await Banking.open({
                boothName: opts.boothName,
                boothOp: opts.boothOp,
                destination: opts.destination,
                onWalkInterrupted: opts.onWalkInterrupted,
                log
            }))
        ) {
            return false;
        }
        await Bank.depositAllMatching(depositMatcher(opts.deposit, opts.commonJunk ?? true));
        await opts.afterDeposit?.();
        if (opts.returnTo) {
            // Soft arrive, no need to stand on the exact return pin.
            await Traversal.walkResilient(asTile(opts.returnTo), { radius: 6, timeoutMs: 120_000, log });
        }
        return true;
    }
};

/**
 * Human-ish pause between bank UI actions (open, scan, withdraw, deposit).
 * Why: 1 to 2 ticks so open, scan and close can't land on the same tick and race the bank load.
 */
export function bankPaceTicks(rand: () => number = Math.random): number {
    return rand() < 0.35 ? 2 : 1;
}

/** Pause between bank UI actions so tool checks don't flash open/close. */
export async function bankPace(log?: (m: string) => void): Promise<void> {
    const ticks = bankPaceTicks();
    log?.(`bank: pause ${ticks}t`);
    await Execution.delayTicks(ticks);
}

/** Wait for the current bank contents, including a confirmed empty bank. */
export function waitBankReady(log?: (m: string) => void): Promise<boolean> {
    return Bank.waitReady(4200, log);
}

/**
 * Withdraw coins so inventory holds at least `need`. Bank must already be open.
 * Returns false when the bank has no coins or the withdraw fails.
 */
export async function withdrawCoins(
    need: number,
    opts: {
        invCoins: number;
        bankCoins: number;
        coinName?: string;
        log?: (m: string) => void;
    }
): Promise<boolean> {
    const log = opts.log ?? (() => {});
    const coin = opts.coinName ?? 'Coins';
    const take = Math.max(0, need - opts.invCoins);
    if (take <= 0) {
        return true;
    }
    if (!Bank.isOpen()) {
        return false;
    }
    if (opts.bankCoins <= 0) {
        log(`acquire: no coins in bank (need ${need}gp)`);
        return false;
    }
    const amt = Math.min(take, opts.bankCoins);
    log(`acquire: withdraw ${amt}gp`);
    if (!(await Bank.withdrawX(coin, amt))) {
        return false;
    }
    return Execution.delayUntilTicks(() => Inventory.count(coin) >= Math.min(need, opts.invCoins + amt), 7);
}

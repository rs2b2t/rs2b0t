import { Bank } from '../../api/bank/Bank.js';
import { Execution } from '../../api/execution/Execution.js';
import { Equipment } from '../../api/equipment/Equipment.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Locs, type Loc } from '../../api/locs/Locs.js';
import { Npcs } from '../../api/npcs/Npcs.js';
import { Game } from '../../api/game/Game.js';
import Tile from '../../geometry/Tile.js';
import { CANNON_FULL, CANNON_IDS, CANNON_PARTS, CANNONBALL, TARGET } from './data.js';

export function cannonOrigin(center: Tile): Tile {
    return new Tile(center.x - 1, center.z - 1, center.level);
}

/** The cannon loc at the configured centre, whatever build stage it is in. */
export function cannonAt(center: Tile): Loc | null {
    const origin = cannonOrigin(center);
    return Locs.query()
        .where(loc => CANNON_IDS.includes(loc.id) && loc.tile().distanceTo(origin) <= 1)
        .nearest();
}

/** The lost-cannon entry in Nulodion's post-quest menu; null when another menu is showing. */
export function lostCannonOption(options: readonly string[]): string | null {
    return options.find(option => /lost my cannon/i.test(option)) ?? null;
}

/** The nearest cannon of ours anywhere in the loaded scene, wherever a previous run left it. */
export function cannonNear(center: Tile, radius = 60): Loc | null {
    return Locs.query()
        .where(loc => CANNON_IDS.includes(loc.id) && loc.tile().distanceTo(center) <= radius)
        .nearest();
}

export function cannonStage(center: Tile): number {
    return cannonAt(center)?.id ?? 0;
}

export function cannonFull(center: Tile): boolean {
    return cannonStage(center) === CANNON_FULL;
}

export function present(name: string): boolean {
    return Equipment.contains(name) || Inventory.count(name) > 0 || Bank.count(name) > 0;
}

/** First name in the rank order that is equipped, carried or banked. */
export function bestAvailable(rank: readonly string[]): string | null {
    return rank.find(present) ?? null;
}

export function ammoCount(name: string): number {
    const equipped = Equipment.items().find(item => (item.name ?? '').toLowerCase() === name.toLowerCase())?.count ?? 0;
    return Inventory.count(name) + equipped;
}

/** How often the heartbeat re-sends Fire; the server answers "already firing" or "out of ammo". */
export const FIRE_RECHECK_MS = 15_000;

export function shouldPressFire(lastShotsAt: number, lastFireAt: number, now: number): boolean {
    return now - lastShotsAt >= FIRE_RECHECK_MS && now - lastFireAt >= FIRE_RECHECK_MS;
}

/** A cannon that stays loaded beside a living ogre without eating a ball for this long has lost its fire timer for good; only a rebuild clears that. */
export const STALL_RESCUE_MS = 45_000;

/** Why: Fire clicks are fire-and-forget, so a stall past the rescue window is proven by the shot count alone, and the rebuild resets the server's cannon state. */
export function shouldRebuildStalledCannon(lastShotsAt: number, targetAlive: boolean, now: number): boolean {
    return targetAlive && lastShotsAt > 0 && now - lastShotsAt >= STALL_RESCUE_MS;
}

/** Why: the ammo slot keeps a partial stack, so `Equipment.equip` short-circuits on "already worn" and the withdrawn pack stack is never merged; wielding it directly is the only way the quiver refills. */
export async function wieldAmmo(ammo: string): Promise<boolean> {
    if (ammo === '') {
        return true;
    }
    const before = Inventory.count(ammo);
    if (before === 0) {
        return true;
    }
    const item = Inventory.first(ammo);
    const op = item?.actions().find(action => /wield|wear|equip/i.test(action));
    if (!item || !op) {
        return false;
    }
    if (!(await item.interact(op))) {
        return false;
    }
    if (!(await Execution.delayUntil(() => Inventory.count(ammo) < before, 3000))) {
        return false;
    }
    // Why: the worn-items interface refreshes a tick after the pack transfer, so an immediate read reports an empty tab and the ammo floor check would fail.
    await Execution.delayUntil(
        () => Equipment.items().some(item => (item.name ?? '').toLowerCase() === ammo.toLowerCase() && item.count > 0),
        1500
    );
    return true;
}

export function cannonballCount(): number {
    return Inventory.count(CANNONBALL);
}

/** Missing cannon parts, whether carried or banked. */
export function missingParts(): string[] {
    return CANNON_PARTS.filter(part => Inventory.count(part) === 0 && Bank.count(part) === 0);
}

export function carriedParts(): string[] {
    return CANNON_PARTS.filter(part => Inventory.count(part) > 0);
}

export function freeSlots(): number {
    return Inventory.free();
}

export function at(tile: Tile, radius = 0): boolean {
    const here = Game.tile();
    return here !== null && Tile.from(here).distanceTo(tile) <= radius;
}

export function inCamp(): boolean {
    const here = Game.tile();
    return here !== null && here.level === 0 && here.x >= 2508 && here.x <= 2545 && here.z >= 3350 && here.z <= 3390;
}

export function needsBank(ctx: {
    cannonCenter: Tile;
    bow: string;
    ammo: string;
    cannonballTarget: number;
    ammoTarget: number;
}): boolean {
    const ballFloor = Math.min(100, Math.max(30, ctx.cannonballTarget));
    if (cannonballCount() < ballFloor) {
        return true;
    }
    const ammoFloor = Math.min(100, Math.max(50, ctx.ammoTarget));
    if (ammoCount(ctx.ammo) < ammoFloor) {
        return true;
    }
    // Why: cap the carried stack at the per-trip target so a death cannot lose everything.
    if (cannonballCount() > ctx.cannonballTarget || ammoCount(ctx.ammo) > ctx.ammoTarget) {
        return true;
    }
    if (cannonAt(ctx.cannonCenter) === null && CANNON_PARTS.some(part => Inventory.count(part) === 0)) {
        return true;
    }
    return ctx.bow === '' || ctx.ammo === '';
}

export function livingOgres(center: Tile, radius = 15) {
    return Npcs.query()
        .name(TARGET)
        .action('Attack')
        .where(npc => !npc.targetsAnotherPlayer()
            && !(npc.health === 0 && npc.totalHealth > 0)
            && npc.tile().distanceTo(center) <= radius)
        .results();
}

export function nearestOgre(center: Tile, radius = 15) {
    return livingOgres(center, radius).sort((a, b) => a.distance() - b.distance())[0] ?? null;
}

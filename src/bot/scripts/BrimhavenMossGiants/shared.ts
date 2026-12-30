import { eatForHealthOrSpace } from '../../api/combat/giants/moss.js';
import { shouldEatNow as shouldEatFood } from '../../api/combat/eating.js';
import { Game } from '../../api/game/Game.js';
import { GroundItems } from '../../api/grounditems/GroundItems.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Npcs, type Npc } from '../../api/npcs/Npcs.js';
import { Skills } from '../../api/skills/Skills.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { combatKeepNames } from '../../api/combat/keepList.js';
import { isEdibleFood } from '../../api/combat/food.js';
import Tile from '../../geometry/Tile.js';
import { cfg, FIELD_RADIUS, HUNT_RADIUS, TARGET } from './config.js';
import type BrimhavenMossGiants from './BrimhavenMossGiants.js';

// Health and food.

export function hpFrac(): number {
    return Skills.hpFraction();
}

export function cakeCount(): number {
    return cfg.cake ? Inventory.items().filter(i => (i.name ?? '').toLowerCase() === 'slice of cake').length : 0;
}

export function foodCount(): number {
    // Cake counts as food for "do we have anything to eat" / loot-space checks.
    return cfg.foodCount() + cakeCount();
}

export function hasFood(): boolean {
    return foodCount() > 0;
}

export function needEat(): boolean {
    return cfg.needEat() || shouldEatFood('slice of cake', cakeCount());
}

/** Full pack, food and loot on the ground: free a slot instead of banking early. */
export function needEatForLoot(): boolean {
    return Inventory.isFull() && hasFood() && findLoot() !== null;
}

export function shouldEatNow(): boolean {
    return needEat() || needEatForLoot();
}

export function eatOnce(bot: BrimhavenMossGiants, forLoot = false): Promise<boolean> {
    const primary = Inventory.items().find(i => isEdibleFood(i, cfg.foodName));
    const cake = cfg.cake ? Inventory.items().find(i => (i.name ?? '').toLowerCase() === 'slice of cake') : undefined;
    return eatForHealthOrSpace(bot, primary && cfg.needEat() ? primary : cake ?? primary, forLoot);
}

export function castsLeft(): number {
    return cfg.castsLeft();
}

export function rangeLoadout() {
    return cfg.ranged;
}

export function rangeProjectile(): string {
    return cfg.projectile;
}

export function equippedProjectileCount(): number {
    return cfg.equippedCount();
}

export function needStyleSupplies(): boolean {
    return cfg.needStyleSupplies();
}

// ── Field / target queries ──────────────────────────────────────────────────

/** Brimhaven is multicombat with the safespot disabled, so never stand on a tile. */
export function usesSafespot(): boolean {
    return false;
}

export function inField(tile: Tile): boolean {
    return cfg.fieldTile.distanceTo(tile) <= FIELD_RADIUS;
}

/** Within the larger roaming/hunt area (used so the bot will walk to distant giants). */
export function inHunt(tile: Tile): boolean {
    return cfg.fieldTile.distanceTo(tile) <= HUNT_RADIUS;
}

export function atField(): boolean {
    const here = Game.tile();
    return here !== null && cfg.fieldTile.distanceTo(new Tile(here.x, here.z, here.level)) <= FIELD_RADIUS;
}

/** Giants at the field (for "are we fighting at the spot" checks). */
export function fieldGiants(): Npc[] {
    return Npcs.query()
        .name(TARGET)
        .where(n => inField(n.tile()) && !n.targetsAnotherPlayer())
        .results();
}

/** All moss giants within the hunt radius, the ones the bot walks to and engages. */
export function huntGiants(): Npc[] {
    return Npcs.query()
        .name(TARGET)
        .where(n => inHunt(n.tile()) && !n.targetsAnotherPlayer())
        .results();
}

// ── Loot queries ────────────────────────────────────────────────────────────

export function findLoot() {
    return GroundItems.query()
        .where(g => {
            const name = (g.name ?? '').toLowerCase();
            // Arrows and bolts dropped by the target, only when the loot-ammo option is on.
            const lootAmmo = cfg.lootAmmo && cfg.style === 'range' && name === rangeProjectile().toLowerCase();
            // Cake is only ever grabbed while looting (its own phase), so no extra gate is needed here.
            // Why: common bank junk such as beer, kebab and gems is a banking concern rather than a loot one.
            return (
                cfg.lootSet.has(name) ||
                (cfg.cake && name === 'slice of cake' && cakeCount() < 2) ||
                lootAmmo
            );
        })
        .within(HUNT_RADIUS)
        .nearest();
}

export function keepNames(): string[] {
    const projectile = cfg.style === 'range' ? rangeProjectile() : cfg.ammo;
    const weapon = cfg.style === 'range' && rangeLoadout().thrown ? projectile : cfg.weapon;
    const extra = cfg.cake ? ['Coins', 'slice of cake'] : ['Coins'];
    return combatKeepNames({ food: cfg.foodName, style: cfg.style, spell: cfg.spell, ammo: cfg.lootAmmo ? projectile : '', weapon, extra });
}

// ── Travel ────────────────────────────────────────────────────────────────

/** Walk to the Brimhaven field (crosses the Ardougne↔Brimhaven boat as needed). */
export async function walkToField(bot: BrimhavenMossGiants): Promise<boolean> {
    bot.setStatus('walking to the Brimhaven moss giants');
    bot.log(`not at the field (${Game.tile()?.x ?? '?'},${Game.tile()?.z ?? '?'}) — walking to ${cfg.fieldTile}`);
    return Traversal.walkResilient(cfg.fieldTile, { radius: usesSafespot() ? 0 : 3, attempts: 6, timeoutMs: 300_000, log: m => bot.log(`  ${m}`) });
}

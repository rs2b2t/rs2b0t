import { Execution } from '../../api/execution/Execution.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Npcs } from '../../api/npcs/Npcs.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { Locs } from '../../api/locs/Locs.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { Game } from '../../api/game/Game.js';
import Tile from '../../geometry/Tile.js';
import { CANNON_BASE, CANNON_BARRELS, CANNON_FULL, CANNON_IDS, CANNON_PARTS, CANNON_STAND, CANNONBALL, CAMP_GATE, NULODION_NAME, NULODION_TILE } from './data.js';
import { FIRE_RECHECK_MS, cannonAt, cannonNear, cannonStage, freeSlots, inCamp, lostCannonOption, shouldPressFire } from './logic.js';
import type { CannonContext } from './types.js';

type Bot = CannonContext & { log(message: string): void };

const PICKUP_SLOTS: Record<number, number> = {
    [CANNON_BASE]: 1,
    [CANNON_STAND]: 2,
    [CANNON_BARRELS]: 3,
    [CANNON_FULL]: 4
};

/** Pick up the player's cannon, including a partially built one. */
export async function pickUpCannon(bot: Bot, cannon = cannonAt(bot.cannonCenter)): Promise<boolean> {
    if (!cannon) {
        bot.placedAt = 0;
        return true;
    }
    const needed = PICKUP_SLOTS[cannon.id] ?? 4;
    if (freeSlots() < needed) {
        bot.log(`cannon: need ${needed} free inventory slots to pick it up (have ${freeSlots()})`);
        return false;
    }
    const op = cannon.actions().find(action => /pick.?up/i.test(action));
    if (!op) {
        bot.log('cannon: no Pick-up op');
        return false;
    }
    const tile = cannon.tile();
    const before = new Map(CANNON_PARTS.map(part => [part, Inventory.count(part)]));
    const recovered = (): number => CANNON_PARTS.reduce(
        (sum, part) => sum + Math.max(0, Inventory.count(part) - (before.get(part) ?? 0)),
        0
    );
    if (!(await cannon.interact(op))) {
        bot.log('cannon: the Pick-up op did not send');
        return false;
    }
    // Why: a recovery pickup happens away from the configured centre, where cannonAt(center) is already null.
    // Verify the cannon at the clicked tile vanished and the matching parts landed before clearing placedAt.
    const stillThere = (): boolean => Locs.query()
        .where(loc => CANNON_IDS.includes(loc.id) && loc.tile().equals(tile))
        .first() !== null;
    const settled = await Execution.delayUntil(() => !stillThere() && recovered() >= needed, 5000);
    if (settled) {
        bot.placedAt = 0;
        // Why: picking up clears the server's ownership, so a refusal from before the pickup must not send the next placement to Nulodion.
        bot.staleCannon = false;
        bot.cannonUnrecoverable = false;
        bot.log('cannon: picked up');
    } else if (stillThere()) {
        bot.log('cannon: still there after Pick-up');
    } else {
        bot.log(`cannon: picked up ${recovered()}/${needed} parts — still waiting for the inventory`);
    }
    return settled;
}

/** Top the cannon up from the pack and return how many balls it took; a full cannon only takes what it fired since the last top-up. */
export async function loadCannon(bot: Bot): Promise<number> {
    const cannon = cannonAt(bot.cannonCenter);
    if (!cannon || cannon.id !== CANNON_FULL) {
        return 0;
    }
    const balls = Inventory.first(CANNONBALL);
    if (!balls) {
        return 0;
    }
    const before = Inventory.count(CANNONBALL);
    if (!(await balls.useOn(cannon))) {
        return 0;
    }
    if (!(await Execution.delayUntil(() => Inventory.count(CANNONBALL) < before, 2500))) {
        return 0;
    }
    return before - Inventory.count(CANNONBALL);
}

/** Start or restart the cannon's firing cycle. */
export async function fireCannon(bot: Bot): Promise<boolean> {
    const cannon = cannonAt(bot.cannonCenter);
    if (!cannon || cannon.id !== CANNON_FULL) {
        return false;
    }
    const op = cannon.actions().find(action => /^fire$/i.test(action));
    if (!op) {
        return false;
    }
    return cannon.interact(op);
}

/** Why: a topped-up cannon only drains while it is firing, so a ball count that has not moved for {@link FIRE_RECHECK_MS} means the rotation timer is gone; that is when the Fire op is re-sent, instead of clicking a healthy cannon every few seconds. */
export async function ensureFiring(bot: Bot): Promise<boolean> {
    const cannon = cannonAt(bot.cannonCenter);
    if (!cannon || cannon.id !== CANNON_FULL) {
        return false;
    }
    if (!shouldPressFire(bot.lastShotsAt, bot.lastFireAt, Date.now())) {
        return true;
    }
    bot.lastFireAt = Date.now();
    const fired = await fireCannon(bot);
    if (fired) {
        bot.log(`cannon: no shots for ${Math.round(FIRE_RECHECK_MS / 1000)}s — re-sent Fire`);
    }
    return fired;
}

/** Why: Nulodion re-issues the parts when `ownedmcannon` is set but no cannon is on the ground, which is exactly the decayed-cannon state; only the lost-cannon dialogue branch does it. */
async function askNulodionForReplacement(bot: Bot): Promise<boolean> {
    bot.log(`cannon: walking to Nulodion at ${NULODION_TILE.x},${NULODION_TILE.z}`);
    if (!(await Traversal.walkResilient(NULODION_TILE, {
        radius: 2,
        attempts: 3,
        // Why: the hut is roughly 500 tiles from the camp, so the leg needs the long timeout rather than the local one.
        timeoutMs: 600_000,
        log: message => bot.log(`  ${message}`)
    }))) {
        bot.log('cannon: could not reach Nulodion');
        return false;
    }
    const npc = Npcs.query().name(NULODION_NAME).within(8).nearest();
    if (!npc) {
        bot.log('cannon: Nulodion is not in view');
        return false;
    }
    if (!(await npc.interact('Talk-to'))) {
        bot.log('cannon: could not start the Nulodion dialogue');
        return false;
    }
    if (!(await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue(), 5000))) {
        return false;
    }
    // Why: the lost-cannon branch is the only one that hands out parts, so take it whenever it is offered and back out of every other menu.
    for (let step = 0; step < 60; step++) {
        const options = ChatDialog.options();
        if (options.length > 0) {
            const exit = options.find(option => /take care|no thanks|too much|sorry/i.test(option)) ?? options[options.length - 1];
            await ChatDialog.chooseOption(lostCannonOption(options) ?? exit);
            continue;
        }
        if (ChatDialog.canContinue()) {
            await ChatDialog.continue();
            continue;
        }
        if (!ChatDialog.isOpen()) {
            break;
        }
        await Execution.delayTicks(1);
    }
    const missing = CANNON_PARTS.filter(part => Inventory.count(part) === 0);
    if (missing.length > 0) {
        bot.log(`cannon: Nulodion did not replace the set (missing ${missing.join(', ')})`);
        return false;
    }
    return true;
}

/** Why: the server tracks `ownedmcannon` independently of the scene, so a setup can be refused while an old cannon is still on the ground; recover that one instead of buying a new set. */
export async function recoverStaleCannon(bot: Bot): Promise<boolean> {
    bot.staleCannon = false;
    const other = cannonNear(bot.stand);
    if (!other) {
        bot.log('cannon: no cannon on the ground — asking Nulodion for a replacement');
        if (!(await askNulodionForReplacement(bot))) {
            bot.cannonUnrecoverable = true;
            bot.requestFinish('cannon: could not replace the lost cannon — visit the Dwarf Cannon engineer');
            return false;
        }
        return true;
    }
    bot.log(`cannon: a cannon is already placed at ${other.tile().x},${other.tile().z} — picking it up to rebuild here`);
    if (!(await Traversal.walkResilient(other.tile(), {
        radius: 2,
        attempts: 2,
        timeoutMs: 60_000,
        log: message => bot.log(`  ${message}`)
    }))) {
        bot.log('cannon: could not reach the old cannon');
        return false;
    }
    return pickUpCannon(bot, other);
}

/** Walk to the cannon centre, build the 3 stages, load and fire. */
export async function placeCannon(bot: Bot): Promise<boolean> {
    if (cannonStage(bot.cannonCenter) === CANNON_FULL) {
        bot.placedAt = Date.now();
        await loadCannon(bot);
        return fireCannon(bot);
    }

    const stage = cannonStage(bot.cannonCenter);
    if (stage === 0) {
        if (!(await Traversal.walkResilient(bot.cannonCenter, {
            radius: 0,
            attempts: 3,
            // Why: a recovery trip starts at Nulodion, so the return leg is as long as the outbound one.
            timeoutMs: 600_000,
            log: message => bot.log(`  ${message}`)
        }))) {
            bot.log('cannon: could not reach the placement tile');
            return false;
        }
        const base = Inventory.first('Cannon base');
        const op = base?.actions().find(action => /set.?up/i.test(action));
        if (!base || !op) {
            bot.log('cannon: no Cannon base Set-up op');
            return false;
        }
        if (!(await base.interact(op))) {
            bot.log('cannon: the Set-up op did not send');
            return false;
        }
        if (!(await Execution.delayUntil(() => cannonStage(bot.cannonCenter) === CANNON_BASE, 4000))) {
            // Why: only a setup that was refused earns a recovery trip; a lingering flag from an earlier attempt must not send the bot to Nulodion after a normal pickup.
            if (bot.staleCannon) {
                bot.log('cannon: the setup was refused: recovering the cannon we already own');
                await recoverStaleCannon(bot);
                return false;
            }
            bot.log('cannon: the base did not appear (not enough space?)');
            return false;
        }
        bot.staleCannon = false;
        bot.log('cannon: base placed');
    }

    const build: readonly [string, number, number][] = [
        ['Cannon stand', CANNON_BASE, CANNON_STAND],
        ['Cannon barrels', CANNON_STAND, CANNON_BARRELS],
        ['Cannon furnace', CANNON_BARRELS, CANNON_FULL]
    ];
    for (const [part, from, to] of build) {
        if (cannonStage(bot.cannonCenter) !== from) {
            continue;
        }
        const loc = cannonAt(bot.cannonCenter);
        const item = Inventory.first(part);
        if (!loc || !item) {
            bot.log(`cannon: missing ${part} or the ${from === CANNON_BASE ? 'base' : 'cannon'} loc`);
            return false;
        }
        if (!(await item.useOn(loc))) {
            bot.log(`cannon: could not use ${part}`);
            return false;
        }
        if (!(await Execution.delayUntil(() => cannonStage(bot.cannonCenter) === to, 4000))) {
            bot.log(`cannon: ${part} did not attach`);
            return false;
        }
        bot.log(`cannon: ${part} attached`);
    }

    if (cannonStage(bot.cannonCenter) !== CANNON_FULL) {
        bot.log('cannon: not complete after the build steps');
        return false;
    }
    bot.staleCannon = false;
    bot.placedAt = Date.now();
    bot.lastReloadAt = Date.now();
    bot.lastShotsAt = Date.now();
    const loaded = await loadCannon(bot);
    await fireCannon(bot);
    bot.lastFireAt = Date.now();
    bot.log(loaded > 0 ? 'cannon: placed, loaded and firing' : 'cannon: placed and firing (load pending)');
    return true;
}

/** Walk to the safe spot; falls back to opening the camp gate from outside. */
export async function goToStand(bot: Bot): Promise<boolean> {
    if (!inCamp()) {
        const atGate = await Traversal.walkResilient(CAMP_GATE, {
            radius: 1,
            attempts: 2,
            timeoutMs: 120_000,
            log: message => bot.log(`  ${message}`)
        });
        if (!atGate) {
            bot.log('camp: could not reach the gate');
            return false;
        }
        const gate = Locs.query()
            .name('Gate')
            .within(5)
            .where(loc => loc.actions().some(action => /^open$/i.test(action)))
            .nearest();
        const op = gate?.actions().find(action => /^open$/i.test(action));
        if (gate && op) {
            await gate.interact(op);
            await Execution.delayTicks(2);
        }
    }
    return Traversal.walkResilient(bot.stand, {
        radius: 0,
        attempts: 3,
        timeoutMs: 120_000,
        log: message => bot.log(`  ${message}`)
    });
}

export function atStand(bot: CannonContext): boolean {
    const here = Game.tile();
    return here !== null && Tile.from(here).distanceTo(bot.stand) <= 1;
}


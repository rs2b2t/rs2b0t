import { withdrawTo } from '../../api/bank/withdrawTo.js';
import { Bank } from '../../api/bank/Bank.js';
import { Execution } from '../../api/execution/Execution.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { gearKey } from '../../api/equipment/Equipment.js';
import { Game } from '../../api/game/Game.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Skills } from '../../api/skills/Skills.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { Navigator } from '../../event/webwalk/Navigator.js';
import type { DangerZoneRect } from '../../event/webwalk/data/dangerZones.js';
import { isEdibleFood, foodForms } from '../../api/combat/food.js';
import { BOAT_FARE, cfg, PIER_TILE } from './config.js';
import { depositLoot, topUpFood as topUp, withdrawFoodTo, withdrawStyleSupplies as restock } from '../../api/combat/giants/bank.js';
import { foodCount, hpFrac, keepNames, walkToField } from './shared.js';
import { Phase, getPhase } from './phase.js';
import type { Task } from '../../api/bot/Bot.js';
import type BrimhavenMossGiants from './BrimhavenMossGiants.js';

export { withdrawTo };

export function withdrawStyleSupplies(bot: BrimhavenMossGiants): Promise<void> {
    return restock(bot, cfg, { equip: 'now', weaponKey: gearKey });
}

export function topUpFood(bot: BrimhavenMossGiants): Promise<void> {
    return topUp(bot, cfg);
}

/** Food we can eat at the bank; mirrors the API foodForms but also accepts partial cake/pizza/pie forms so healing never stalls mid-cake. */
function edibleAtBank(name: string | null | undefined): boolean {
    const n = (name ?? '').toLowerCase();
    if (foodForms(cfg.foodName).includes(n)) {
        return true;
    }
    return /\b\d\/\d (cake|pizza|pie)\b/.test(n) || n === 'slice of cake' || n === 'chocolate slice';
}

/** Eat food at the bank (safe) to recover HP so we return to the field healthy. */
export async function healAtBank(bot: BrimhavenMossGiants): Promise<void> {
    const maxHp = Skills.level('hitpoints');
    bot.log(`[healAtBank] start — hp=${Skills.effective('hitpoints')}/${maxHp}, foodName='${cfg.foodName}', invUsed=${Inventory.used()}, free=${Inventory.free()}`);
    // Spam-eat until full, out of food, or the 1-minute budget is up. We don't check
    // per-bite progress, since eating is reliable and the delay covers the eat cooldown.
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
        const hp = Skills.effective('hitpoints');
        if (hp >= maxHp) {
            bot.log(`[healAtBank] at full hp (${hp}/${maxHp}) — stopping`);
            break;
        }
        if (Inventory.isFull()) {
            bot.log('[healAtBank] inventory full — stopping');
            break;
        }
        // Prefer the configured food, then fall back to any edible item.
        const food =
            Inventory.items().find(i => isEdibleFood(i, cfg.foodName)) ??
            Inventory.items().find(i => edibleAtBank(i.name));
        if (!food) {
            bot.log(`[healAtBank] no edible food found (inv=${Inventory.items().map(i => i.name).join(', ')}) — stopping`);
            break;
        }
        const foodName = food.name ?? '?';
        bot.setStatus(`healing at bank (${Math.round(hpFrac() * 100)}% hp)`);
        bot.log(`[healAtBank] eating '${foodName}' (hp ${hp}/${maxHp})`);
        await food.interact('Eat');
        // Wait out the eat cooldown (~3 ticks) before the next bite so clicks aren't dropped.
        await Execution.delayTicks(3);
    }
    bot.log(`[healAtBank] done — hp=${Skills.effective('hitpoints')}/${maxHp}`);
}

/** Walk to the bank, deposit loot, restock, grab boat coins, then sail back. */
export async function bankRoutine(bot: BrimhavenMossGiants, withdrawFood: boolean): Promise<void> {
    if (!(await depositLoot(bot, cfg.bankTile, keepNames))) return;
    // The bank's item list fills a beat after it opens, so withdrawals before that read 0.
    if (!(await Bank.waitReady(5000))) {
        bot.log('bank item list never loaded — will retry next bank trip');
        return;
    }

    if (withdrawFood) {
        // 1) grab a stack we can eat from + carry.
        await topUpFood(bot);
        // 2) the bank must be closed to eat, so close, heal up (so we don't arrive low and burn
        //    the stack in one sitting), then reopen to top off again.
        if (Skills.effective('hitpoints') < Skills.level('hitpoints') && (await Bank.close())) {
            await healAtBank(bot);
            if (!(await Bank.openNearest('Bank booth', 'Use-quickly', m => bot.log(`  ${m}`)))) {
                bot.log('could not reopen the bank to top off food — carrying what we have');
            }
        }
        await withdrawFoodTo(bot, cfg);
    }

    await withdrawStyleSupplies(bot);

    // Brimhaven always needs coins for the Ardougne<->Brimhaven boat (outbound + return).
    const fareTarget = BOAT_FARE * 2;
    if (Inventory.count('Coins') < fareTarget) {
        bot.setStatus('withdrawing coins for the boat');
        const got = await withdrawTo('Coins', fareTarget);
        bot.log(`withdrew ${got} coins (${Inventory.count('Coins')}) for the Ardougne↔Brimhaven boat`);
        if (Inventory.count('Coins') < BOAT_FARE) {
            bot.log('WARNING: not enough coins for the boat — deposit more coins to reach Brimhaven.');
        }
    }

    bot.countBankTrip();
    bot.setStatus('restocked — sailing back to Brimhaven');
    await sailToField(bot);
}

/** Corridor (x>=2780, west of Captain Barnaby) to avoid so walkResilient repaths can never drift to the Port Sarim / Musa / Thresnor boat. */
const WRONG_BOAT_ZONE: DangerZoneRect = { minX: 2780, maxX: 3040, minZ: 3130, maxZ: 3330 };

function routeUsesWrongBoat(hops: readonly { locName?: string }[]): boolean {
    return hops.some(h => {
        const n = (h.locName ?? '').toLowerCase();
        return n.includes('thresnor') || n.includes('musa') || n.includes('port sarim');
    });
}

function routeUsesBarnaby(hops: readonly { locName?: string }[]): boolean {
    return hops.some(h => (h.locName ?? '').toLowerCase().includes('barnaby'));
}

/** Sail back to the field via Captain Barnaby, rejecting any route that uses the wrong boat (Thresnor / Musa / Port Sarim) instead. */
export async function sailToField(bot: BrimhavenMossGiants): Promise<void> {
    const to = { x: cfg.fieldTile.x, z: cfg.fieldTile.z, level: cfg.fieldTile.level };
    for (let attempt = 0; attempt < 4; attempt++) {
        const me = Game.tile();
        if (!me) {
            await Execution.delayTicks(2);
            continue;
        }
        const from = { x: me.x, z: me.z, level: me.level };
        const res = await Navigator.findPath(from, to, {
            timeoutMs: 8000,
            avoidZones: attempt > 0 ? [WRONG_BOAT_ZONE] : undefined
        });
        const hops = res.ok ? (res.hops ?? []) : [];
        const wrong = routeUsesWrongBoat(hops);
        const barnaby = routeUsesBarnaby(hops);
        if (!res.ok || wrong || !barnaby) {
            bot.log(`planned route rejected (ok=${res.ok}, barnaby=${barnaby}, wrongBoat=${wrong}) — replanning (attempt ${attempt + 1})`);
            continue;
        }
        bot.log('planned route uses Captain Barnaby — sailing to Brimhaven');
        // Anchor at the pier so the boat hop fires from a stationary, in-range spot.
        if (!(await Traversal.walkResilient(PIER_TILE, { radius: 2, attempts: 4, timeoutMs: 120_000, log: m => bot.log(`  ${m}`) }))) {
            bot.log('walk to the pier failed — sailing straight to the field');
        }
        if (await Traversal.walkResilient(cfg.fieldTile, { radius: 3, attempts: 6, timeoutMs: 300_000, log: m => bot.log(`  ${m}`) })) {
            return;
        }
        bot.log('sail to field failed — retrying');
    }
    // Last resort: walk without validation so we never stall (may still pick the wrong boat).
    bot.log('route validation exhausted — walking to the field without validation');
    if (!(await Traversal.walkResilient(PIER_TILE, { radius: 2, attempts: 4, timeoutMs: 120_000, log: m => bot.log(`  ${m}`) }))) {
        bot.log('walk to the pier failed — sailing straight to the field');
    }
    await walkToField(bot);
}

/** The BANK phase: walk to the bank, restock, then sail back to the field. */
export class Banking implements Task {
    constructor(private bot: BrimhavenMossGiants) {}
    validate(): boolean {
        return getPhase() === Phase.Bank && !EventSignal.pending();
    }
    async execute(): Promise<void> {
        if (EventSignal.pending()) {
            return;
        }
        this.bot.setStatus('banking — restocking');
        this.bot.log(
            `banking (food ${foodCount()}${cfg.style === 'mage' ? `, casts ${cfg.castsLeft()}` : ''}${cfg.style === 'range' ? `, projectiles ${cfg.ammoLeft()}` : ''})`
        );
        await bankRoutine(this.bot, true);
    }
}

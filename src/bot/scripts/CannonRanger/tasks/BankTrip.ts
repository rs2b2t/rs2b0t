import type { Task, TaskBot } from '../../../api/bot/Bot.js';
import { Bank } from '../../../api/bank/Bank.js';
import { Execution } from '../../../api/execution/Execution.js';
import { Equipment } from '../../../api/equipment/Equipment.js';
import { Inventory } from '../../../api/inventory/Inventory.js';
import { Traversal } from '../../../api/walking/Traversal.js';
import {
    ARROW_RANK,
    BOW_RANK,
    CANNON_PARTS,
    CANNONBALL
} from '../data.js';
import { ammoCount, bestAvailable, cannonAt, cannonballCount, freeSlots, needsBank, wieldAmmo } from '../logic.js';
import { pickUpCannon } from '../cannon.js';
import type { CannonContext } from '../types.js';

/** Bank at Ardougne West: cannon parts, balls and the best bow/arrows. */
export class BankTrip implements Task {
    readonly label = 'Bank run';
    constructor(private readonly bot: TaskBot & CannonContext) {}

    validate(): boolean {
        return !this.bot.bankTripActive && this.needsBank();
    }

    private needsBank(): boolean {
        return needsBank(this.bot);
    }

    async execute(): Promise<void> {
        const ctx = this.bot;
        ctx.bankTripActive = true;
        ctx.setStatus('banking');
        try {
            if (cannonAt(ctx.cannonCenter) !== null) {
                if (!(await pickUpCannon(ctx))) {
                    ctx.requestFinish('cannon: need 4 free inventory slots to pick it up before banking');
                    return;
                }
            }
            if (!(await Traversal.walkResilient(ctx.bankTile, {
                radius: 3,
                attempts: 3,
                timeoutMs: 180_000,
                log: message => ctx.log(`  ${message}`)
            }))) {
                ctx.log('bank: could not reach Ardougne West');
                return;
            }
            if (!(await Bank.openNearest('Bank booth', 'Use-quickly', message => ctx.log(`  ${message}`)))) {
                ctx.log('bank: could not open the booth');
                return;
            }
            if (!(await Bank.waitReady())) {
                ctx.log('bank: booth opened but items never arrived');
                return;
            }

            this.chooseGear();
            if (ctx.bow === '' || ctx.ammo === '') {
                ctx.requestFinish('no bow or arrows found in the bank, pack or equipment');
                return;
            }
            const keep = (name: string): boolean => {
                const wanted = name.toLowerCase();
                return wanted === 'coins'
                    || CANNON_PARTS.some(part => part.toLowerCase() === wanted)
                    || wanted === ctx.bow.toLowerCase();
            };
            await Bank.depositAllMatching(name => !keep(name), message => ctx.log(`  ${message}`));

            // Why: arrows in the ammo slot cannot be deposited, so an over-target stack would leave needsBank() true forever; pull it into the pack (the deposit above freed a slot) and bank it with the rest.
            if (ctx.ammo !== '' && Equipment.contains(ctx.ammo) && ammoCount(ctx.ammo) > ctx.ammoTarget) {
                if (!(await Equipment.unequip(ctx.ammo))) {
                    ctx.log(`bank: could not unequip ${ctx.ammo} to bank the excess — retrying`);
                    return;
                }
                await Bank.depositAllMatching(name => !keep(name), message => ctx.log(`  ${message}`));
            }

            for (const part of CANNON_PARTS) {
                if (Inventory.count(part) > 0) {
                    continue;
                }
                if (Bank.count(part) === 0) {
                    ctx.requestFinish(`missing ${part}; buy a Dwarf multicannon set first`);
                    return;
                }
                await Bank.withdraw(part, 'Withdraw-1');
                await Execution.delayUntil(() => Inventory.count(part) > 0, 2500);
            }

            if (ctx.bow !== '' && !Equipment.contains(ctx.bow) && Inventory.count(ctx.bow) === 0) {
                await Bank.withdraw(ctx.bow, 'Withdraw-1');
                await Execution.delayUntil(() => Inventory.count(ctx.bow) > 0, 2500);
            }
            const arrowNeed = ctx.ammoTarget - ammoCount(ctx.ammo);
            if (ctx.ammo !== '' && arrowNeed > 0 && Bank.count(ctx.ammo) > 0) {
                await Bank.withdrawX(ctx.ammo, arrowNeed);
            }
            const ballNeed = ctx.cannonballTarget - cannonballCount();
            if (ballNeed > 0 && Bank.count(CANNONBALL) > 0) {
                await Bank.withdrawX(CANNONBALL, ballNeed);
            }
            await Bank.close().catch(() => false);
            if (ctx.bow !== '') {
                await Equipment.equip(ctx.bow);
            }
            if (ctx.ammo !== '') {
                await wieldAmmo(ctx.ammo);
            }
            const ballFloor = Math.min(100, Math.max(30, ctx.cannonballTarget));
            const ammoFloor = Math.min(100, Math.max(50, ctx.ammoTarget));
            if (cannonballCount() < ballFloor) {
                ctx.requestFinish(`bank: only ${cannonballCount()} cannonballs, need ${ballFloor}`);
                return;
            }
            if (ammoCount(ctx.ammo) < ammoFloor) {
                ctx.requestFinish(`bank: only ${ammoCount(ctx.ammo)} ${ctx.ammo}, need ${ammoFloor}`);
                return;
            }
            ctx.setStatus('banked');
            ctx.log(`bank done: ${cannonballCount()} balls, ${ammoCount(ctx.ammo)} arrows, ${freeSlots()} free slots`);
        } finally {
            ctx.bankTripActive = false;
        }
    }

    /** Resolve "Best available" against the open bank, equipment and pack. */
    private chooseGear(): void {
        const ctx = this.bot;
        const bowSetting = ctx.settings.str('bow', 'Best available');
        const ammoSetting = ctx.settings.str('ammo', 'Best available');
        if (bowSetting === 'Best available') {
            ctx.bow = bestAvailable(BOW_RANK) ?? '';
        } else {
            ctx.bow = bowSetting;
        }
        if (ammoSetting === 'Best available') {
            ctx.ammo = bestAvailable(ARROW_RANK) ?? '';
        } else {
            ctx.ammo = ammoSetting;
        }
        if (ctx.bow === '') {
            ctx.log('bank: no bow found in bank, pack or equipment');
        }
        if (ctx.ammo === '') {
            ctx.log('bank: no arrows found in bank, pack or equipment');
        }
    }
}

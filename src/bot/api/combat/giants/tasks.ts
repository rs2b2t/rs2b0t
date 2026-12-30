import type { Task } from '../../bot/Bot.js';
import { Equipment } from '../../equipment/Equipment.js';
import { Execution } from '../../execution/Execution.js';
import { EventSignal } from '../../execution/EventSignal.js';
import { Game } from '../../game/Game.js';
import { Inventory } from '../../inventory/Inventory.js';
import { Skills } from '../../skills/Skills.js';
import { ArmAutocast as AutocastTask } from '../../tasks/ArmAutocast.js';
import type { GiantKit } from './GiantKit.js';
import type { GiantHost } from './GiantBot.js';

const ASSERT_BATCH = 5;
const ASSERT_RETRY_MS = 60_000;

export class GearEquip implements Task {
    private fails = 0;

    constructor(private bot: GiantHost, private kit: GiantKit, private mode: 'merge' | 'refill') {}

    private needWeapon(): boolean {
        return this.kit.needsWeapon() && Inventory.first(this.kit.weapon) !== null;
    }

    validate(): boolean {
        if (this.kit.style === 'melee' || this.fails >= 5) return false;
        return this.needWeapon() || (this.kit.style === 'range' && Inventory.count(this.kit.projectile) > 0
            && (this.mode === 'merge' || this.kit.equippedCount() === 0));
    }

    async execute(): Promise<void> {
        const wield = this.needWeapon();
        const item = wield ? this.kit.weapon : this.kit.projectile;
        this.bot.setStatus(`${wield ? 'wielding' : 'equipping'} ${item}`);
        const equipped = wield ? await Equipment.equip(item) : await this.kit.equipProjectiles(this.mode);
        if (!equipped) {
            this.fails++;
            return;
        }
        this.fails = 0;
        this.bot.log(`${wield ? 'wielded' : 'equipped'} ${item}`);
        if (wield && this.mode === 'merge' && !this.kit.needStyleSupplies()) this.bot.noteSupplyEmpty(false);
    }
}

export class SetAttackStyle implements Task {
    private fails = 0;
    private retryAt = 0;
    constructor(private bot: GiantHost, private kit: GiantKit) {}
    private selected(): boolean {
        return this.kit.style === 'range' ? Game.combatMode() === this.kit.rangeMode : Game.hasCombatStyle(this.kit.meleeStyle);
    }
    validate(): boolean {
        return this.kit.style !== 'mage' && !this.selected() && Date.now() >= this.retryAt;
    }
    async execute(): Promise<void> {
        this.bot.setStatus('setting combat style');
        if (this.kit.style === 'range') {
            Game.setCombatMode(this.kit.rangeMode);
        } else {
            Game.setCombatStyle(this.kit.meleeStyle);
        }
        if (await Execution.delayUntil(() => this.selected(), 3000)) {
            this.fails = 0;
        } else if (++this.fails >= ASSERT_BATCH) {
            this.fails = 0;
            this.retryAt = Date.now() + ASSERT_RETRY_MS;
            this.bot.log(`could not set the ${this.kit.style} attack style (combat tab not ready?) — retrying in ${ASSERT_RETRY_MS / 1000}s`);
        }
    }
}

export class ArmAutocast extends AutocastTask {
    constructor(bot: GiantHost, kit: GiantKit) {
        super(bot, {
            enabled: () => kit.style === 'mage',
            castsLeft: () => kit.castsLeft(),
            spell: () => kit.spell,
            staff: () => kit.weapon,
            warning: () => `WARNING: could not arm autocast for '${kit.spell}' — retrying in ${ASSERT_RETRY_MS / 1000}s (check spell/level/staff).`
        });
    }
}

export class PanicBank<T extends GiantHost> implements Task {
    constructor(private bot: T, private kit: GiantKit, private bank: (bot: T) => Promise<void>) {}
    validate(): boolean {
        return Skills.hpFraction() < this.kit.panicHp && !this.kit.hasFood();
    }
    async execute(): Promise<void> {
        if (EventSignal.pending()) {
            return;
        }
        this.bot.setStatus('panic — retreating to the bank');
        this.bot.log(`panic at ${Math.round(Skills.hpFraction() * 100)}% hp — banking for food`);
        await this.bank(this.bot);
    }
}

export class BuryBones implements Task {
    constructor(private bot: GiantHost, private kit: GiantKit) {}
    validate(): boolean {
        return this.kit.buryBones && Inventory.contains('Big bones');
    }
    async execute(): Promise<void> {
        const bones = Inventory.first('Big bones');
        if (!bones) {
            return;
        }
        this.bot.setStatus('burying big bones');
        const before = Inventory.used();
        if (!(await bones.interact('Bury'))) {
            this.bot.log(`no Bury op on big bones? ops=[${bones.actions().join(', ')}]`);
            await Execution.delayTicks(2);
            return;
        }
        if (await Execution.delayUntil(() => Inventory.used() < before, 3000)) {
            this.bot.countBurial();
        }
    }
}

import { Bank } from '../../bank/Bank.js';
import type { Task } from '../../bot/Bot.js';
import { EventSignal } from '../../execution/EventSignal.js';
import { Inventory } from '../../inventory/Inventory.js';
import type { CombatHost } from './combat.js';
import { keyStatus } from './logic.js';
import type { DragonSite } from './sites.js';
import { acquireKey, inCell, leaveCell, type KeyState } from './supply.js';

export class Eat implements Task {
    constructor(private readonly bot: CombatHost) {}

    validate(): boolean {
        return this.bot.needEat();
    }

    async execute(): Promise<void> {
        await this.bot.eatOnce();
    }
}

interface HuntHost extends CombatHost {
    parked: boolean;
    bankKnownEmpty(): boolean;
    keyState: KeyState;
    vlog(msg: string): void;
    solveClue?: { ownsEquipment(): boolean };
}

export class PanicBank<T extends HuntHost> implements Task {
    constructor(private readonly bot: T, private readonly bankTrip: (bot: T) => Promise<void>) {}

    validate(): boolean {
        return !this.bot.solveClue?.ownsEquipment() && !this.bot.parked && !this.bot.bankKnownEmpty()
            && this.bot.hpFraction() < this.bot.panicHp() && !this.bot.hasFood();
    }

    async execute(): Promise<void> {
        if (EventSignal.pending()) return;
        this.bot.setStatus('panicking, retreating to the bank');
        this.bot.log(`panic at ${Math.round(this.bot.hpFraction() * 100)}% hp with no food. Banking.`);
        await this.bankTrip(this.bot);
    }
}

export function siteKeyState(site: DragonSite): KeyState {
    const item = site.keyItem;
    return item === null ? 'held' : keyStatus(Inventory.countById(item.id), Bank.countById(item.id));
}

export class AcquireKey implements Task {
    constructor(private readonly bot: HuntHost, private readonly site: DragonSite) {}

    validate(): boolean {
        return this.site.keyItem !== null && !this.bot.parked && (inCell() || siteKeyState(this.site) !== 'held');
    }

    async execute(): Promise<void> {
        if (inCell()) {
            this.bot.setStatus('leaving the jail cell');
            if (!(await leaveCell(this.bot))) {
                this.bot.log('the cell door would not open from the inside. Retrying.');
                return;
            }
            this.bot.log('out of the cell');
        }
        this.bot.keyState = await acquireKey(this.bot, this.site);
        this.bot.vlog(`key state: ${this.bot.keyState}`);
    }
}

import { TaskBot, type Task } from '../../api/bot/Bot.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game } from '../../api/game/Game.js';
import { Inventory, type InvItem } from '../../api/inventory/Inventory.js';
import { Bank, selectNoteMode, withdrawOp } from '../../api/bank/Bank.js';
import { openNearestBank } from '../../api/bank/Banking.js';
import { Skills } from '../../api/skills/Skills.js';
import { Paint } from '../../paint/Paint.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import type { SettingsSchema } from '../../runtime/Settings.js';
import { fmtDuration } from '../../paint/paintLogic.js';
import {
    CHISEL_ID,
    CRUSHED_GEMSTONE_ID,
    gemByCutId,
    GEM_OPTIONS,
    eligibleGems,
    gemByUncutId,
    type GemDef
} from './GemCutterLogic.js';


export const GEM_CUTTER_SETTINGS: SettingsSchema = {
    gems: {
        type: 'string[]',
        default: [],
        options: GEM_OPTIONS,
        label: 'Gems to cut',
        help: 'check specific gems to restrict the run; leave all unchecked to cut every gem your Crafting level allows — the bot deposits everything from your pack into the bank each cycle, including non-gems, so start with nothing valuable carried'
    }
};

export default class GemCutter extends TaskBot {
    override loopDelay = 100;

    private eligible: GemDef[] = [];
    private deniedKeys = new Set<string>();
    private confirmedEmpty = new Set<string>(); // gems confirmed empty in bank
    private plannedLevel = -1;
    private trips = 0;
    private status = 'starting';
    private startedAt = Date.now();
    private xpAtStart = 0;
    private refused = false;

    override async onStart(): Promise<void> {
        await Execution.delayUntil(
            () => Game.ingame() && Game.tile() !== null && Skills.level('crafting') > 0,
            8000
        );
        this.refreshEligible();

        if (this.eligible.length === 0) {
            this.log(`No gems to cut — Crafting ${Skills.level('crafting')} with no selectable gem at or above level. Stopping.`);
            this.requestFinish('no selectable gems at the player\'s Crafting level');
            return;
        }

        this.startedAt = Date.now();
        this.xpAtStart = Skills.xp('crafting');

        this.on('chat.message', e => {
            if (e.text.includes('You need a Crafting level of') && e.text.includes('to cut')) {
                this.refused = true;
            }
        });

        this.log(`GemCutter — cut ${this.eligible.map(g => g.name).join(', ')} (Crafting ${Skills.level('crafting')})`);
        this.add(
            new Cut(this),
            new BankTrip(this)
        );
    }

    override async loop(): Promise<number | void> {
        const level = Skills.level('crafting');
        if (level !== this.plannedLevel) {
            this.plannedLevel = level;
            this.refreshEligible();
        }
        // Stop after the bank confirms every eligible gem is empty.
        const remaining = this.eligible.filter(g => !this.confirmedEmpty.has(g.key));
        if (remaining.length === 0) {
            this.log('All selected gems confirmed empty in bank — stopping');
            this.requestFinish('all gems confirmed empty in bank');
            return;
        }
        return super.loop();
    }

    private refreshEligible(): void {
        this.eligible = eligibleGems(
            Skills.level('crafting'),
            this.settings.list('gems', [])
        ).filter(g => !this.deniedKeys.has(g.key));
    }

    setStatus(s: string): void {
        this.status = s;
    }
    targets(): GemDef[] {
        return this.eligible.filter(g => !this.confirmedEmpty.has(g.key));
    }
    countTrip(): void {
        this.trips++;
    }
    deny(gem: GemDef): void {
        this.deniedKeys.add(gem.key);
        this.eligible = this.eligible.filter(g => g.key !== gem.key);
        this.log(`Crafting ${gem.level} required for ${gem.name} — skipping it`);
        if (this.eligible.length === 0) {
            this.log('no cuttable gems remain — stopping');
            this.requestFinish('no cuttable gems remain');
        }
    }
    takeRefusal(): boolean {
        const r = this.refused;
        this.refused = false;
        return r;
    }
    markEmpty(gem: GemDef): void {
        this.confirmedEmpty.add(gem.key);
        this.log(`${gem.name} confirmed empty in bank — skipping on future trips`);
    }
    /** The first eligible uncut gem in the pack, lowest level first. */
    peekCuttable(): { item: InvItem; gem: GemDef } | null {
        for (const gem of this.eligible) {
            for (const item of Inventory.items()) {
                if (item.id === gem.uncutId) {
                    return { item, gem };
                }
            }
        }
        return null;
    }
    /** How many eligible uncut gems sit in the pack. */
    countEligibleUncuts(): number {
        return Inventory.items().filter(i => gemByUncutId(i.id) !== null && this.eligible.some(g => g.uncutId === i.id)).length;
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const p = Paint.begin(ctx, { dock: 'chatbox', accent: '#8a6de9' });
        p.title(`GemCutter — ${this.status}`);
        const mins = (Date.now() - this.startedAt) / 60_000;
        const xpGained = Skills.xp('crafting') - this.xpAtStart;
        p.row(`Runtime: ${fmtDuration(mins)}`, `XP gained: ${xpGained.toLocaleString()}`, `Trips: ${this.trips}`);
        p.row(`Crafting: ${Skills.level('crafting')}`, `Pack: ${Inventory.used()}`, `XP/hr: ${this.xpPerHour()}`);
        p.bar('Pack', Inventory.used() / 28);
        p.gap();
        ScriptRunner.paintControls(p);
        p.end();
    }

    private xpPerHour(): string {
        const mins = (Date.now() - this.startedAt) / 60_000;
        if (mins < 0.5) {
            return '—';
        }
        const xp = Skills.xp('crafting') - this.xpAtStart;
        return `${((xp / mins) * 60 / 1000).toFixed(1)}k`;
    }
}

class Cut implements Task {
    constructor(private bot: GemCutter) {}

    validate(): boolean {
        if (Bank.isOpen()) {
            return false;
        }
        return Inventory.countById(CHISEL_ID) > 0 && this.bot.peekCuttable() !== null;
    }

    async execute(): Promise<void> {
        const chisel = Inventory.items().find(i => i.id === CHISEL_ID);
        if (!chisel) {
            return;
        }

        // Use the highest slot so the game processes backward through the stack.
        let targetItem: InvItem | null = null;
        let targetGem: GemDef | null = null;
        for (const gem of this.bot.targets()) {
            const items = Inventory.items().filter(i => i.id === gem.uncutId);
            if (items.length > 0) {
                targetItem = items[items.length - 1]; // highest slot
                targetGem = gem;
                break;
            }
        }

        if (!targetItem || !targetGem) {
            return;
        }

        this.bot.setStatus(`cutting ${targetGem.name}s`);

        // Queue chisel actions against the highest uncut slot.
        const startXp = Skills.xp('crafting');
        const maxSpam = 60; // packet-burst cap

        for (let i = 0; i < maxSpam; i++) {
            if (Inventory.countById(targetGem.uncutId) === 0) break;
            if (Inventory.countById(CHISEL_ID) === 0) break; // chisel broke
            chisel.useOn(targetItem); // queue without waiting
        }

        await Execution.delayUntil(
            () => Skills.xp('crafting') > startXp || Inventory.countById(targetGem.uncutId) === 0,
            3000
        );

        if (this.bot.takeRefusal()) {
            this.bot.deny(targetGem);
        }
        if (this.bot.countEligibleUncuts()) await Execution.delayTicks(1);
    }
}

class BankTrip implements Task {
    private confirmNext = false;

    constructor(private bot: GemCutter) {}

    validate(): boolean {
        return Bank.isOpen() || !Inventory.countById(CHISEL_ID) || !this.bot.countEligibleUncuts();
    }

    private async exchangeLoad(): Promise<boolean> {
        const pack = Inventory.items();
        const finished = pack.find(item => item.id !== CHISEL_ID);
        if (!finished || !gemByCutId(finished.id) && finished.id !== CRUSHED_GEMSTONE_ID) return false;
        if (pack.some(item => item.id !== CHISEL_ID && item.id !== finished.id)) return false;
        const deposit = finished.actions().find(op => /^deposit[ -]*all$/i.test(op));
        const next = this.bot.targets().find(gem => Bank.countById(gem.uncutId) > 0);
        const row = next && Bank.items().find(item => item.id === next.uncutId);
        const withdraw = row && withdrawOp(row.ops, 'all');
        if (!deposit || !row || !withdraw || row.count < 27 || !await selectNoteMode(false)) return false;

        // Why: the bank processes the deposit before Withdraw All, so both clicks can share the close acknowledgement.
        if (!await finished.interact(deposit)) return false;
        const sent = await Bank.withdrawById(row.id, withdraw);
        const closed = await Bank.close();
        this.confirmNext = !sent || !closed || !await Execution.delayUntil(
            () => Inventory.countById(row.id) === 27 && Inventory.countById(CHISEL_ID) === 1, 2000
        );
        if (this.confirmNext) this.bot.log('Gem exchange unconfirmed, checking the next trip one step at a time');
        else this.bot.countTrip();
        return true;
    }

    async execute(): Promise<void> {
        const bank = await openNearestBank(this.bot);
        if (!bank || !(await Bank.waitReady()) || !(await Bank.backpackReady())) return;
        const chisels = Inventory.countById(CHISEL_ID);
        if (chisels && this.bot.countEligibleUncuts()) {
            await Bank.close();
            return;
        }
        if (chisels === 1 && !this.confirmNext && await this.exchangeLoad()) return;
        this.confirmNext = false;
        const occupied = Inventory.used();
        await Bank.depositAllMatching((_name, id) => id !== CHISEL_ID, undefined, 5);
        const deposited = occupied - Inventory.used();

        if (Inventory.countById(CHISEL_ID) === 0) {
            this.bot.log('withdrawing chisel');
            if (Bank.countById(CHISEL_ID) === 0) {
                this.bot.requestFinish('no chisel in bank');
                return;
            }
            if (!(await Bank.withdrawXById(CHISEL_ID, 1))) return;
            this.bot.log('got chisel');
        }

        let withdrew = 0;
        for (const gem of this.bot.targets()) {
            if (!Bank.ready() || Inventory.free() <= 0) break;
            if (Bank.countById(gem.uncutId) === 0) {
                this.bot.markEmpty(gem);
                continue;
            }
            const want = Inventory.free();
            const before = Inventory.countById(gem.uncutId);
            this.bot.log(`trying to withdraw ${want} ${gem.name} (have ${before})`);
            if (!(await Bank.withdrawLoad(gem.uncutId))) {
                this.bot.log(`withdraw ${gem.name} did not complete, retrying next trip`);
                break;
            }
            const got = Inventory.countById(gem.uncutId) - before;
            withdrew += got;
            this.bot.log(`withdrew ${got} ${gem.name}`);
        }

        if (!(await Bank.close())) {
            this.bot.log('bank would not close — retrying the trip');
            return;
        }

        if (withdrew > 0 || deposited > 0) {
            this.bot.countTrip();
            this.bot.log(`banked @ ${bank.name}: gave ${deposited} items, took ${withdrew} uncut gems`);
        } else if (this.bot.targets().length === 0) {
            this.bot.log('nothing to deposit and the bank has no eligible gems — stopping');
            this.bot.requestFinish('bank has no eligible gems');
        }
    }
}

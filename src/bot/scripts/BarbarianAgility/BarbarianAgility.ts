import { reader } from '../../adapter/ClientAdapter.js';
import { BARCRAWL_CARD, BARCRAWL_GP, COINS } from '../../api/ai/quests/barcrawl/BarcrawlLogic.js';
import { ensureBarcrawl, gateKnownOpen } from '../../api/ai/quests/barcrawl/RunBarcrawl.js';
import { Bank } from '../../api/bank/Bank.js';
import { Banking } from '../../api/bank/Banking.js';
import { AgilityCourseBot, COURSE_OUT_OF_FOOD } from '../../api/bot/AgilityCourseBot.js';
import type { Task } from '../../api/bot/Bot.js';
import { FOOD_OPTIONS, foodCount, isEdibleFood, shouldEatFood } from '../../api/combat/food.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game, waitForPlayerTile } from '../../api/game/Game.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { scriptFood } from '../../api/loadout/loadoutPlan.js';
import { LOADOUT_SETTING } from '../../api/loadout/loadoutSetting.js';
import { Locs } from '../../api/locs/Locs.js';
import { Skills } from '../../api/skills/Skills.js';
import { ContinueDialog } from '../../api/tasks/ContinueDialog.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { DirectNavigator } from '../../event/webwalk/DirectNavigator.js';
import { Reachability } from '../../event/webwalk/geometry/Reachability.js';
import type Tile from '../../geometry/Tile.js';
import { Paint } from '../../paint/Paint.js';
import { fmtDuration } from '../../paint/paintLogic.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import type { SettingsSchema } from '../../runtime/Settings.js';
import { LAP, OUTPOST_MIN_AGILITY, SEERS_BANK, reachableStep } from './BarbarianAgilityLogic.js';

/** Ticks without a step or an animation before an obstacle counts as over. */
const STILL_TICKS = 3;

/** Ticks before an obstacle counts as stuck, moving or not. */
const LONGEST_TICKS = 40;

// Why: a fall gives no xp either, and at level 35 one log crossing in five ends in one, so a few misses in a row are bad luck.
/** Misses in a row before the script gives the course up. */
const MISS_LIMIT = 8;

/** Tiles the reach search may visit; the course's ground floor has 266. */
const COURSE_TILES = 400;

/** Tries at a bank trip, the gate or the walk in before the script gives up. */
const TRIES = 3;

/** Share of hitpoints under which a lap without food is not started. */
const HURT = 0.5;

export const BARBARIAN_AGILITY_SETTINGS: SettingsSchema = {
    loadout: LOADOUT_SETTING,
    food: {
        type: 'string',
        default: '',
        options: FOOD_OPTIONS,
        label: 'Food (overrides loadout)',
        help: "exact food to eat and withdraw; blank uses the loadout's food, or 'Lobster' if the loadout names none"
    },
    foodWithdraw: {
        type: 'number',
        default: 20,
        min: 1,
        // Why: a bank trip before the barcrawl also carries its coins and its card.
        max: 26,
        label: 'Food to withdraw',
        help: "how many to withdraw on a bank trip. The course costs 5 to 10 lobsters an hour at level 35, so 20 is about two hours' worth"
    }
};

/** Laps of the Barbarian Outpost agility course, after the barcrawl that opens its gate. */
export default class BarbarianAgility extends AgilityCourseBot {
    override loopDelay = 0;

    foodName = '';
    died = false;
    private misses = 0;
    private missesTotal = 0;
    private status = 'starting';
    private startedAt = Date.now();
    private xpAtStart = 0;

    override async onStart(): Promise<void> {
        await waitForPlayerTile();
        const agility = Skills.level('agility');
        if (agility < OUTPOST_MIN_AGILITY) {
            throw new Error(`BarbarianAgility: Agility ${OUTPOST_MIN_AGILITY} required (have ${agility})`);
        }
        this.foodName = this.settings.str('food', '').trim() || scriptFood(this.settings, 'Lobster');
        this.course = LAP.map(obstacle => obstacle.step);
        this.startedAt = Date.now();
        this.xpAtStart = Skills.xp('agility');
        this.on('chat.message', e => {
            if (/oh dear.*you are dead/i.test(e.text)) {
                this.died = true;
            }
        });

        // Why: a character already on the course has been let through the gate, so only one outside it needs the guard.
        if (this.nextStep() === -1) {
            if (!this.delegated && (this.foodHeld() === 0 || !gateKnownOpen() && Inventory.count(COINS) < BARCRAWL_GP)) {
                await this.restock();
            }
            if (!gateKnownOpen()) {
                this.setStatus('getting past the outpost gate');
                await this.retry('get past the outpost gate', () => ensureBarcrawl(m => this.log(`  ${m}`)));
            }
        }
        this.log(`BarbarianAgility starting, food '${this.foodName}' x${this.foodHeld()}`);
        this.add(new ContinueDialog(), new EatFood(this), new Restock(this), new RunLap(this));
    }

    override recoveryAnchor(): Tile {
        return LAP[0].start;
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const p = Paint.begin(ctx, { dock: 'chatbox', accent: '#d08a4e' });
        p.title(`BarbarianAgility — ${this.status}`);

        const mins = (Date.now() - this.startedAt) / 60_000;
        const xph = mins > 0.5 ? `${(((Skills.xp('agility') - this.xpAtStart) / mins) * 60 / 1000).toFixed(1)}k` : '—';
        p.row(`Runtime: ${fmtDuration(mins)}`, `Laps: ${this.laps}`, `XP/hr: ${xph}`);
        p.row(`Next: ${this.currentName() ?? '—'}`, `Misses: ${this.missesTotal}`, `Food: ${this.foodHeld()}`);
        p.bar('HP', Skills.hpFraction());

        p.gap();
        ScriptRunner.paintControls(p);
        p.end();
    }

    setStatus(s: string): void {
        this.status = s;
    }

    protected override logResync(change: string): void {
        this.log(`course re-sync: ${change}`);
    }

    foodHeld(): number {
        return foodCount(Inventory.items(), this.foodName);
    }

    needsFood(): boolean {
        return shouldEatFood(this.foodName, { hp: Skills.effective('hitpoints'), maxHp: Skills.level('hitpoints'), foodCount: this.foodHeld() });
    }

    /** Whether a dialogue, a random event or a death needs the loop. */
    mustYield(): boolean {
        return this.died || ChatDialog.canContinue() || EventSignal.pending();
    }

    /** Runs the obstacle due from here; true once it is behind the character. */
    async clearNext(): Promise<boolean> {
        const index = this.nextStep();
        if (index === -1) {
            this.setStatus('walking to the course');
            await this.retry('reach the course', () => Traversal.walkResilient(LAP[0].start, {
                radius: 1,
                attempts: 3,
                timeoutMs: 240_000,
                log: m => this.log(`  ${m}`)
            }));
            return false;
        }
        const { step, loc: name, op, tile, start, clickFrom } = LAP[index];
        if (step !== this.currentName()) {
            this.resyncTo(step);
        }
        this.setStatus(step);

        const onSide = (): boolean => {
            const here = reader.serverTile();
            return here !== null && (!clickFrom || clickFrom(here));
        };
        if (!onSide() && !(await DirectNavigator.walk(start) && await this.waitFor(onSide))) {
            return this.missed(step);
        }

        const find = () => Locs.query().name(name).action(op).withinOf(tile, 1).nearest();
        let loc = find();
        if (!loc) {
            // Why: the scene is empty for about a tick after the net and the ladder change the floor.
            await Execution.delayUntil(() => (loc = find()) !== null, 3000);
        }
        const xp = Skills.xp('agility');
        const cleared = (): boolean => step === 'ladder' ? reader.serverTile()?.level === 0 : Skills.xp('agility') > xp;
        if (!loc || !(await loc.interact(op)) || !(await this.waitFor(cleared))) {
            return this.missed(step);
        }
        this.misses = 0;
        this.advance();
        return true;
    }

    /** Fetches food, and what the barcrawl takes while the gate is not known to be open. */
    async restock(): Promise<void> {
        this.setStatus('banking');
        await this.retry('restock at the bank', async () => {
            if (!(await Banking.open({ stand: SEERS_BANK, log: m => this.log(`  ${m}`) })) || !(await Bank.waitReady())) {
                return false;
            }
            await Bank.depositInventory();
            if (!gateKnownOpen()) {
                await Bank.withdrawX(COINS, BARCRAWL_GP * 2);
                await Bank.withdrawX(BARCRAWL_CARD, 1);
            }
            if (Bank.count(this.foodName) === 0) {
                this.requestFinish(`no ${this.foodName} left in the bank`);
                return true;
            }
            return await Bank.withdrawX(this.foodName, this.settings.num('foodWithdraw', 20)) && await Bank.close();
        });
        this.died = false;
    }

    /** The obstacle due from where the character stands, or -1 off the course. */
    private nextStep(): number {
        const here = reader.serverTile();
        return here ? reachableStep(this.course.indexOf(this.currentName()), Reachability.routeProbe(here, COURSE_TILES)) : -1;
    }

    private async waitFor(done: () => boolean): Promise<boolean> {
        let last = reader.serverTile();
        let still = 0;
        for (let ticks = 0; ticks < LONGEST_TICKS && still < STILL_TICKS; ticks++) {
            const tick = Game.tick();
            await Execution.delayUntil(() => done() || this.mustYield() || Game.tick() > tick, 3000);
            if (done()) {
                return true;
            }
            if (this.mustYield()) {
                return false;
            }
            const here = reader.serverTile();
            const moved = here?.x !== last?.x || here?.z !== last?.z || here?.level !== last?.level;
            still = moved || Game.animating() ? 0 : still + 1;
            last = here;
        }
        return false;
    }

    private missed(step: string): false {
        if (this.mustYield()) {
            return false;
        }
        this.missesTotal++;
        if (++this.misses >= MISS_LIMIT) {
            throw new Error(`BarbarianAgility: no xp in ${MISS_LIMIT} tries, the last at the ${step}`);
        }
        this.log(`no xp from the ${step}, trying again (${this.misses}/${MISS_LIMIT})`);
        return false;
    }

    private async retry(what: string, attempt: () => Promise<boolean>): Promise<void> {
        for (let tries = 1; tries <= TRIES; tries++) {
            // Why: a random event cuts a walk or a talk short, and the next try would fail at once while it is still on.
            await Execution.delayUntil(() => !EventSignal.pending(), 180_000);
            if (await attempt()) {
                return;
            }
            this.log(`could not ${what} (${tries}/${TRIES})`);
        }
        throw new Error(`BarbarianAgility: could not ${what}`);
    }
}

class EatFood implements Task {
    readonly label = 'Eat';

    constructor(private bot: BarbarianAgility) {}

    validate(): boolean {
        return !this.bot.mustYield() && this.bot.needsFood();
    }

    async execute(): Promise<void> {
        const food = Inventory.items().find(i => isEdibleFood(i, this.bot.foodName));
        const before = Skills.effective('hitpoints');
        if (food && await food.interact('Eat')) {
            await Execution.delayUntil(() => Skills.effective('hitpoints') > before, 3000);
        }
    }
}

class Restock implements Task {
    readonly label = 'Restock';

    constructor(private bot: BarbarianAgility) {}

    validate(): boolean {
        return this.bot.died || this.bot.betweenLaps() && this.bot.foodHeld() === 0 && Skills.hpFraction() < HURT;
    }

    async execute(): Promise<void> {
        if (this.bot.delegated) {
            this.bot.requestFinish(COURSE_OUT_OF_FOOD);
            return;
        }
        await this.bot.restock();
    }
}

class RunLap implements Task {
    readonly label = 'Run a lap';

    constructor(private bot: BarbarianAgility) {}

    validate(): boolean {
        return !this.bot.mustYield();
    }

    // Why: AIOQuester runs its activity once a tick, so going back to it after each obstacle would cost an eighth of the xp.
    async execute(): Promise<void> {
        while (await this.bot.clearNext()) {
            if (this.bot.betweenLaps() || this.bot.needsFood() || this.bot.mustYield()) {
                return;
            }
        }
    }
}

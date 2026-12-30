import { TaskBot } from '../../api/bot/Bot.js';
import { Bank } from '../../api/bank/Bank.js';
import { RandomEvents } from '../../runtime/randomevents/RandomEvents.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game } from '../../api/game/Game.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Skills } from '../../api/skills/Skills.js';
import { Prayer } from '../../api/prayer/Prayer.js';
import { Paint } from '../../paint/Paint.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import { ContinueDialog } from '../../api/tasks/ContinueDialog.js';
import { PrayerFlicker, type FlickMode } from './PrayerFlicker.js';
import type { StyleChoice } from './types.js';
import type { PotionPlan } from '../../api/combat/boostPotions.js';
import Tile from '../../geometry/Tile.js';
import { DEFAULT_CAMP, DEFAULT_ROAM, DEFAULT_SPOT, DEFAULT_TARGET, FLICK_PRAYERS, LOCKPICK, PROTECT_PRAYERS } from './data.js';
import { MAGIC_AXE_HUT_SETTINGS } from './settings.js';
import { foodCount, heldDoses, inHutArea, potionPlans, prayerDose, prayerLow, resolveFood, resolveGear, resolveSpot, resolveTarget, supplySlotProblem, supplyTargets, swarmNear, targetProblem } from './logic.js';
import type { AxeHutContext } from './types.js';
import { SetStyle } from './tasks/SetStyle.js';
import { EquipGear } from './tasks/EquipGear.js';
import { SipBoost } from './tasks/SipBoost.js';
import { SipPrayer } from './tasks/SipPrayer.js';
import { EatFood } from './tasks/EatFood.js';
import { BankTrip } from './tasks/BankTrip.js';
import { FleeSwarm } from './tasks/FleeSwarm.js';
import { ReturnToSpot } from './tasks/ReturnToSpot.js';
import { AttackAxes } from './tasks/AttackAxes.js';

export { MAGIC_AXE_HUT_SETTINGS };

const XP_SKILLS = ['attack', 'strength', 'defence', 'hitpoints'] as const;

/**
 * Narrow east-Yanille magic axe fighter for maximum melee XP/hr.
 * The tasks are intentionally small; this class only builds the context and wires them.
 */
export default class MagicAxeHut extends TaskBot implements AxeHutContext {
    override loopDelay = 600;

    spot = DEFAULT_SPOT;
    camp = DEFAULT_CAMP;
    target: string = DEFAULT_TARGET;
    leash = 12;
    roam = DEFAULT_ROAM;
    style: StyleChoice = 'minimum';
    gear: string[] = [];
    flicker = new PrayerFlicker({ mode: 'off' });
    potions: PotionPlan[] = [];
    usePotions = true;
    useSpecial = false;
    died = false;
    fleeing = false;
    bankMode = 'Auto';
    bankLocation = 'Nearest';
    bankEveryMinutes = 0;
    lastBankAt = Date.now();
    foodName = 'Off';
    foodQuantity = 6;
    eatAtHp = 50;
    superQuantity = 1;
    prayerQuantity = 1;
    provisioned = false;
    bankTripActive = false;

    private status = 'starting';
    private readonly startXp: Record<string, number> = {};
    private retaliateWasOn = false;
    private startedAt = Date.now();
    private kills = 0;

    override async onStart(): Promise<void> {
        await Execution.delayUntil(() => Game.ingame() && Game.tile() !== null, 0);
        const here = Game.tile();
        this.camp = this.settings.str('spot', DEFAULT_CAMP);
        this.retaliateWasOn = Game.autoRetaliateOn();
        if (this.retaliateWasOn) {
            Game.setAutoRetaliate(false);
            await Execution.delayUntil(() => !Game.autoRetaliateOn(), 3000);
        }
        this.spot = resolveSpot(this.settings, here ? Tile.from(here) : null);
        this.target = resolveTarget(this.settings);
        this.leash = this.settings.num('leashRadius', 12);
        this.roam = this.settings.num('roamRadius', DEFAULT_ROAM);
        this.style = this.settings.str('meleeStyle', 'minimum') as StyleChoice;
        this.gear = resolveGear(this.settings);
        this.usePotions = this.settings.bool('usePotions', true);
        this.useSpecial = this.settings.bool('useSpecial', false);
        this.potions = this.usePotions ? potionPlans(this.settings) : [];
        this.bankMode = this.settings.str('banking', 'Auto');
        this.provisioned = false;
        this.bankLocation = this.settings.str('bankLocation', 'Nearest');
        this.bankEveryMinutes = this.settings.num('bankEveryMinutes', 0);
        this.lastBankAt = Date.now();
        this.foodName = resolveFood(this.settings);
        this.foodQuantity = this.settings.num('foodQuantity', 6);
        this.eatAtHp = this.settings.num('eatAtHp', 50);
        this.superQuantity = this.settings.num('superQuantity', 1);
        this.prayerQuantity = this.settings.num('prayerQuantity', 1);

        const mode = this.settings.str('prayerFlick', 'Protect');
        let flick: FlickMode = mode === 'Always'
            ? 'always'
            : mode === 'Protect'
                ? 'protect'
                : mode === 'Same tick'
                    ? 'reset'
                    : mode === 'Two-tick'
                        ? 'two-tick'
                        : 'off';
        const protectedMode = flick === 'protect' || flick === 'always';
        let prayers = protectedMode ? PROTECT_PRAYERS : FLICK_PRAYERS;
        const needed = protectedMode ? 43 : 34;
        if (flick !== 'off' && Prayer.max() < needed) {
            if (protectedMode && Prayer.max() >= 34) {
                this.log(`protected prayer needs 43 Prayer; this character has ${Prayer.max()} — using the two-prayer reset`);
                flick = 'reset';
                prayers = FLICK_PRAYERS;
            } else {
                this.log(`prayer mode needs ${needed} Prayer; this character has ${Prayer.max()} — prayers off`);
                flick = 'off';
            }
        }
        this.flicker = new PrayerFlicker({
            mode: flick,
            prayers,
            keepOn: flick === 'protect' || flick === 'always' ? 'Protect from Melee' : undefined,
            log: message => this.log(message)
        });
        this.flicker.setDebug(this.settings.bool('diagnostics', false));
        for (const skill of XP_SKILLS) {
            this.startXp[skill] = Skills.xp(skill);
        }
        this.startedAt = Date.now();
        this.on('chat.message', event => {
            if (/oh dear.*you are dead/i.test(event.text)) {
                this.died = true;
                this.requestFinish('died');
            }
            if (/already under attack/i.test(event.text) || this.settings.bool('diagnostics', false)) {
                this.log(`chat: ${event.text}`);
            }
        });
        this.log(
            `MagicAxeHut: ${this.spot.x},${this.spot.z} target=${this.target} r${this.leash} style=${this.style} ` +
            `flick=${flick} potions=${this.usePotions ? 'on' : 'off'} bank=${this.bankMode}/${this.bankLocation} food=${this.foodName} gear=${this.gear.join('+')}`
        );

        this.add(
            new ContinueDialog(),
            new FleeSwarm(this),
            new BankTrip(this),
            new ReturnToSpot(this),
            new SetStyle(this),
            new EquipGear(this),
            new SipBoost(this),
            new SipPrayer(this),
            new EatFood(this),
            new AttackAxes(this)
        );
    }

    override onPause(): void {
        this.flicker.pause();
    }

    override onResume(): void {
        this.flicker.resume();
    }

    override onStop(): void {
        this.flicker.stop();
        if (this.retaliateWasOn && Game.ingame()) {
            Game.setAutoRetaliate(true);
        }
    }

    // Why: the hut's custom evade owns Swarm; leaving it to the damage-gated guard can miss it under Protect from Melee.
    override ignoredRandoms(): string[] {
        return this.camp === 'Magic axe hut' && (inHutArea() || this.fleeing) ? ['swarm'] : [];
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const p = Paint.begin(ctx, { dock: 'chatbox', accent: '#7fd07f' });
        p.title(`MagicAxeHut — ${this.status}`);
        const mins = (Date.now() - this.startedAt) / 60_000;
        const rates = XP_SKILLS.map(skill => {
            const gained = Skills.xp(skill) - (this.startXp[skill] ?? 0);
            return mins > 0 ? Math.round(gained / (mins / 60)) : 0;
        });
        const total = rates.reduce((n, rate) => n + rate, 0);
        const elapsed = Math.max(0, Math.floor((Date.now() - this.startedAt) / 1000));
        const clock = [
            Math.floor(elapsed / 3600),
            Math.floor((elapsed % 3600) / 60),
            elapsed % 60
        ].map(n => String(n).padStart(2, '0')).join(':');
        p.row(`XP/hr: ${total}`, `Kills: ${this.kills}`, `Prayer: ${Prayer.points()}/${Prayer.max()}`);
        p.row(`Atk/hr: ${rates[0]}`, `Str/hr: ${rates[1]}`, `Def/hr: ${rates[2]}`);
        p.row(`HP/hr: ${rates[3]}`, `Runtime: ${clock}`, `Prayer: ${this.settings.str('prayerFlick', 'Protect')}`);
        p.gap();
        ScriptRunner.paintControls(p);
        p.end();
    }

    setStatus(message: string): void {
        this.status = message;
    }

    countKill(): void {
        this.kills++;
    }

    /** Why a bank trip is due, or null. Never leaves mid-fight, and latches off when the bank is dry. */
    bankReason(): string | null {
        if (this.bankMode === 'Off' || this.bankTripActive) {
            return null;
        }
        if (!this.provisioned) {
            const bankingOn = this.bankMode !== 'Off';
            const off = supplyTargets(this).some(target =>
                bankingOn ? target.inv !== target.target : target.inv < target.target);
            // Why: restarting at the hut must not trigger a rebank while supplies are still usable.
            const atHut = this.camp === 'Magic axe hut' && inHutArea();
            if (off && (!atHut || this.supplyEmpty())) {
                return 'provisioning target inventory';
            }
        }
        if (this.usePotions && this.potions.some(plan => heldDoses(plan) === 0)) {
            return 'out of super potions';
        }
        if (this.prayerQuantity > 0 && prayerDose() === null
            && (this.flicker.modeNow() === 'always' || prayerLow())) {
            return 'out of prayer potions';
        }
        if (this.foodName !== 'Off' && this.foodQuantity > 0
            && foodCount(this.foodName) <= Math.max(1, Math.floor(this.foodQuantity / 4))) {
            return 'food down to the reserve';
        }
        if (this.bankEveryMinutes > 0 && Date.now() - this.lastBankAt >= this.bankEveryMinutes * 60_000) {
            return `timed bank (${this.bankEveryMinutes}m)`;
        }
        return null;
    }

    noteBankDone(): void {
        this.lastBankAt = Date.now();
        this.provisioned = true;
    }

    override async loop(): Promise<void> {
        if (this.died) {
            this.requestFinish('died');
            return;
        }
        if (RandomEvents.busy()) {
            this.setStatus('random event — pausing');
            this.flicker.idle();
            return;
        }
        const slotIssue = supplySlotProblem(this);
        if (slotIssue !== null) {
            this.requestFinish(slotIssue);
            return;
        }
        if (this.camp === 'Magic axe hut' && inHutArea() && swarmNear()) {
            // Why: fall through to the task list so FleeSwarm runs; returning here would starve it.
            this.setStatus('swarm — leaving the hut');
            this.flicker.idle();
        }
        if (!this.provisioned) {
            const bankingOn = this.bankMode !== 'Off';
            const targets = supplyTargets(this);
            // Why: a closed bank reads zero, so only judge the bank+pack total once the bank trip has opened it.
            if (!bankingOn) {
                const problem = targetProblem(targets, false);
                if (problem !== null) {
                    this.requestFinish(problem);
                    return;
                }
            } else if (Bank.isOpen()) {
                const problem = targetProblem(targets, true);
                if (problem !== null) {
                    this.requestFinish(problem);
                    return;
                }
            }
            const satisfied = bankingOn
                ? targets.every(target => target.inv === target.target)
                : targets.every(target => target.inv >= target.target);
            // Why: accept the current pack at the hut unless a supply is exhausted.
            const atHut = this.camp === 'Magic axe hut' && inHutArea();
            if (satisfied || (bankingOn && atHut && !this.supplyEmpty())) {
                this.provisioned = true;
            }
        }
        const exhausted = this.supplyExhausted();
        if (this.bankMode === 'Off' && this.provisioned && exhausted !== null) {
            this.requestFinish(exhausted);
            return;
        }
        await super.loop();
    }

    /** A configured supply has run out entirely; this is the only reason to bank when already at the hut. */
    private supplyEmpty(): boolean {
        if (this.usePotions && this.potions.some(plan => heldDoses(plan) === 0)) {
            return true;
        }
        if (this.prayerQuantity > 0 && prayerDose() === null) {
            return true;
        }
        if (this.foodName !== 'Off' && this.foodQuantity > 0 && foodCount(this.foodName) === 0) {
            return true;
        }
        return this.camp === 'Magic axe hut' && Inventory.count(LOCKPICK) === 0;
    }

    /** No bank trip will fix this when banking is off; stop instead of fighting without the configured supplies. */
    private supplyExhausted(): string | null {
        if (this.usePotions && this.potions.some(plan => heldDoses(plan) === 0)) {
            return 'out of super potions';
        }
        if (this.prayerQuantity > 0 && prayerDose() === null
            && (this.flicker.modeNow() === 'always' || prayerLow())) {
            return 'out of prayer potions';
        }
        if (this.foodName !== 'Off' && this.foodQuantity > 0
            && foodCount(this.foodName) <= Math.max(1, Math.floor(this.foodQuantity / 4))) {
            return 'food down to the reserve';
        }
        if (this.camp === 'Magic axe hut' && Inventory.count(LOCKPICK) === 0) {
            return 'missing lockpick';
        }
        return null;
    }

    debug(): Record<string, unknown> {
        return {
            status: this.status,
            spot: { x: this.spot.x, z: this.spot.z },
            target: this.target,
            leash: this.leash,
            style: this.style,
            kills: this.kills,
            runtimeSeconds: Math.max(0, Math.floor((Date.now() - this.startedAt) / 1000)),
            prayer: Prayer.points(),
            prayers: this.flicker.prayerNames().map(name => Prayer.active(name))
        };
    }
}

import { TaskBot } from '../../api/bot/Bot.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game } from '../../api/game/Game.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Paint } from '../../paint/Paint.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import { ContinueDialog } from '../../api/tasks/ContinueDialog.js';
import { Quests } from '../../api/ui/questlog/Quests.js';
import { Skills } from '../../api/skills/Skills.js';
import { fmtDuration } from '../../paint/paintLogic.js';
import { CANNON_RANGER_SETTINGS } from './settings.js';
import { ARROW_RANK, BIOHAZARD_QUEST, BOW_RANK, DEFAULT_BANK, DEFAULT_CANNON, DEFAULT_STAND, DWARF_CANNON_QUEST, STALE_CANNON_CHAT } from './data.js';
import { ammoCount, bestAvailable } from './logic.js';
import type { CannonContext } from './types.js';
import { BankTrip } from './tasks/BankTrip.js';
import { RebuildCannon } from './tasks/RebuildCannon.js';
import { GoToCamp } from './tasks/GoToCamp.js';
import { SetRangeStyle } from './tasks/SetRangeStyle.js';
import { EquipGear } from './tasks/EquipGear.js';
import { PlaceCannon } from './tasks/PlaceCannon.js';
import { Fight } from './tasks/Fight.js';

export { CANNON_RANGER_SETTINGS };

const RANGED_99_XP = 13_034_431;

export default class CannonRanger extends TaskBot implements CannonContext {
    override loopDelay = 600;

    cannonCenter = DEFAULT_CANNON;
    stand = DEFAULT_STAND;
    bankTile = DEFAULT_BANK;
    bow = '';
    ammo = '';
    ammoTarget = 1000;
    cannonballTarget = 1000;
    rebuildMs = 18 * 60_000;
    bankTripActive = false;
    placedAt = 0;
    lastReloadAt = 0;
    lastFireAt = 0;
    lastShotsAt = 0;
    cannonFiring = false;
    needsFire = false;
    staleCannon = false;
    cannonUnrecoverable = false;
    died = false;
    cannonballsUsed = 0;
    arrowsUsed = 0;

    private lastBalls = -1;
    private lastAmmo = -1;
    private status = 'starting';
    private startedAt = Date.now();
    private xpAtStart = 0;

    override async onStart(): Promise<void> {
        await Execution.delayUntil(() => Game.ingame() && Game.tile() !== null, 0);
        this.cannonCenter = this.settings.tile('cannonTile', DEFAULT_CANNON);
        this.stand = this.settings.tile('standTile', DEFAULT_STAND);
        this.bankTile = this.settings.tile('bankTile', DEFAULT_BANK);
        this.ammoTarget = this.settings.num('ammoQuantity', 1000);
        this.cannonballTarget = this.settings.num('cannonballs', 1000);
        this.rebuildMs = this.settings.num('rebuildMinutes', 18) * 60_000;

        const bowSetting = this.settings.str('bow', 'Best available');
        const ammoSetting = this.settings.str('ammo', 'Best available');
        this.bow = bowSetting === 'Best available' ? bestAvailable(BOW_RANK) ?? '' : bowSetting;
        this.ammo = ammoSetting === 'Best available' ? bestAvailable(ARROW_RANK) ?? '' : ammoSetting;

        await Execution.delayUntil(() => Quests.status(DWARF_CANNON_QUEST) !== 'unknown', 5000);
        if (Quests.status(DWARF_CANNON_QUEST) !== 'complete') {
            this.requestFinish('Dwarf Cannon must be complete to use the cannon');
            return;
        }
        await Execution.delayUntil(() => Quests.status(BIOHAZARD_QUEST) !== 'unknown', 5000);
        if (Quests.status(BIOHAZARD_QUEST) !== 'complete') {
            this.requestFinish('Biohazard must be complete to enter the Combat Training Camp');
            return;
        }

        this.xpAtStart = Skills.xp('ranged');
        this.lastBalls = Inventory.count('Cannonball');
        this.lastAmmo = this.ammo === '' ? 0 : ammoCount(this.ammo);
        this.startedAt = Date.now();
        this.on('chat.message', event => {
            if (/oh dear.*you are dead/i.test(event.text)) {
                this.died = true;
                this.requestFinish('died');
            }
            if (/cannon is out of ammo/i.test(event.text)) {
                // Why: the fire timer clears the moment the cannon empties, so force the next pass to reload and fire instead of waiting out the heartbeat.
                this.cannonFiring = false;
                this.needsFire = true;
                this.lastReloadAt = 0;
                this.lastFireAt = 0;
                this.log(`cannon chat: ${event.text}`);
            } else if (/already firing/i.test(event.text)) {
                this.cannonFiring = true;
                this.lastFireAt = Date.now();
                this.lastShotsAt = Date.now();
                this.log(`cannon chat: ${event.text} — firing confirmed`);
            } else if (STALE_CANNON_CHAT.test(event.text)) {
                // Why: the refusal means an older cannon is still owned, so the next placement pass has to recover it before building here.
                this.staleCannon = true;
                this.log(`cannon chat: ${event.text}`);
            } else if (/cannon has decayed/i.test(event.text)) {
                // Why: decay leaves ownedmcannon set with no loc, so the next placement must recover from Nulodion.
                this.staleCannon = true;
                this.log(`cannon chat: ${event.text}`);
            } else if (/(?:not|isn't) your cannon|not enough space/i.test(event.text)) {
                this.log(`cannon chat: ${event.text}`);
            }
        });
        this.log(
            `CannonRanger: cannon ${this.cannonCenter.x},${this.cannonCenter.z} stand ${this.stand.x},${this.stand.z} `
            + `bow=${this.bow || 'bank'} ammo=${this.ammo || 'bank'} balls=${this.cannonballTarget}`
        );

        this.add(
            new ContinueDialog(),
            new BankTrip(this),
            new RebuildCannon(this),
            new GoToCamp(this),
            new SetRangeStyle(this),
            new EquipGear(this),
            new PlaceCannon(this),
            new Fight(this)
        );
    }

    override async loop(): Promise<void> {
        if (this.died) {
            this.requestFinish('died');
            return;
        }
        this.noteConsumption();
        await super.loop();
    }

    /** Count withdrawals as increases, so only real cannonball/arrow use is added to the rates. */
    noteConsumption(): void {
        const balls = Inventory.count('Cannonball');
        const arrows = this.ammo === '' ? 0 : ammoCount(this.ammo);
        if (this.lastBalls >= 0 && balls < this.lastBalls) {
            this.cannonballsUsed += this.lastBalls - balls;
        }
        if (this.lastAmmo >= 0 && arrows < this.lastAmmo) {
            this.arrowsUsed += this.lastAmmo - arrows;
        }
        this.lastBalls = balls;
        this.lastAmmo = arrows;
    }

    override grindTargets(): string[] {
        return ['Ogre'];
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const p = Paint.begin(ctx, { dock: 'chatbox', accent: '#d8b45a' });
        p.title(`CannonRanger — ${this.status}`);
        const mins = Math.max(0, (Date.now() - this.startedAt) / 60_000);
        const hours = mins / 60;
        const gained = Skills.xp('ranged') - this.xpAtStart;
        const xpRate = hours > 0 ? Math.round(gained / hours) : 0;
        const ballsRate = hours > 0 ? Math.round(this.cannonballsUsed / hours) : 0;
        const arrowsRate = hours > 0 ? Math.round(this.arrowsUsed / hours) : 0;
        const remaining = Math.max(0, RANGED_99_XP - Skills.xp('ranged'));
        const hoursTo99 = xpRate > 0 ? remaining / xpRate : Infinity;
        const eta = Number.isFinite(hoursTo99) ? fmtDuration(hoursTo99 * 60) : '--';
        const ballsNeeded = Number.isFinite(hoursTo99) ? Math.ceil(ballsRate * hoursTo99) : null;
        const arrowsNeeded = Number.isFinite(hoursTo99) ? Math.ceil(arrowsRate * hoursTo99) : null;
        const num = (value: number | null): string => value === null ? '--' : value.toLocaleString('en-US');
        const clock = fmtDuration(mins);
        p.row(`XP/hr: ${xpRate.toLocaleString('en-US')}`, `Gained: ${gained.toLocaleString('en-US')}`, `To 99: ${eta}`);
        p.row(`Balls/hr: ${ballsRate.toLocaleString('en-US')}`, `Arrows/hr: ${arrowsRate.toLocaleString('en-US')}`, `Runtime: ${clock}`);
        p.row(`Balls/99: ${num(ballsNeeded)}`, `Arrows/99: ${num(arrowsNeeded)}`, `HP: ${Math.round(Skills.hpFraction() * 100)}%`);
        const cannonState = this.placedAt > 0 ? (this.cannonFiring ? 'placed, firing' : 'placed') : 'rebuilding';
        p.row(`Cannon: ${cannonState}`, `Used: ${this.cannonballsUsed.toLocaleString('en-US')} balls`, `${this.arrowsUsed.toLocaleString('en-US')} arrows`);
        p.gap();
        ScriptRunner.paintControls(p);
        p.end();
    }

    setStatus(message: string): void {
        this.status = message;
    }
}

import { TaskBot } from '../../api/bot/Bot.js';
import { Game, waitForPlayerTile } from '../../api/game/Game.js';
import Tile from '../../geometry/Tile.js';
import { describeStyle, mossRecovery } from '../../api/combat/giants/moss.js';
import { ContinueDialog } from '../../api/tasks/ContinueDialog.js';
import { Skills } from '../../api/skills/Skills.js';
import { cfg, FIELD_TILE, BANK_TILE, TARGET } from './config.js';
import { DEFAULT_LOOT } from './settings.js';
import { Fight } from './attack.js';
import { Eat, LootCorpse, BuryBones } from './loot.js';
import { GearEquip, SetAttackStyle, ArmAutocast } from './combat.js';
import { Banking } from './bank.js';
import { TravelToField } from './travel.js';
import { PhaseDirector } from './phase.js';
import { paintBrimhaven } from './paint.js';
export { SETTINGS } from './settings.js';

const XP_SKILLS = ['attack', 'strength', 'defence', 'hitpoints', 'ranged', 'magic', 'prayer'];

export default class BrimhavenMossGiants extends TaskBot {
    override loopDelay = 600;

    private status = 'starting';
    private killsTotal = 0;
    private looted = 0;
    private buriedTotal = 0;
    private bankTripsCount = 0;
    private startedAt = Date.now();
    private xpAtStartVal = 0;
    private lootCountsMap = new Map<string, number>();
    private supplyEmpty = false;
    private bankEmpty = false;

    died = false;

    override async onStart(): Promise<void> {
        await waitForPlayerTile();
        Game.setAutoRetaliate(true); // Why: this script drives combat through auto-retaliate.

        cfg.configure(this.settings, DEFAULT_LOOT, this.settings.str('food', 'Lobster'));
        cfg.cake = this.settings.bool('lootCake', false);
        cfg.lootAmmo = this.settings.bool('lootAmmo', true);
        cfg.fieldTile = this.settings.tile('fieldTile', FIELD_TILE);
        cfg.bankTile = this.settings.tile('bankTile', BANK_TILE);

        this.startedAt = Date.now();
        this.xpAtStartVal = XP_SKILLS.reduce((n, sk) => n + Skills.xp(sk), 0);

        this.log(
            `BrimhavenMossGiants — style ${describeStyle(cfg)}, food '${cfg.foodName}' (smart-eat, panic<${Math.round(cfg.panicHp * 100)}%), field ${cfg.fieldTile}, bank ${cfg.bankTile} (Ardougne↔Brimhaven boat)${cfg.buryBones ? ', burying big bones' : ''}`
        );

        this.add(
            new PhaseDirector(this),
            new ContinueDialog(),
            mossRecovery(this, cfg.fieldTile),
            new Eat(this),
            new GearEquip(this),
            new SetAttackStyle(this),
            new ArmAutocast(this),
            new BuryBones(this),
            new Banking(this),
            new LootCorpse(this),
            new TravelToField(this),
            new Fight(this)
        );
    }

    override recoveryAnchor(): Tile | null {
        return cfg.fieldTile;
    }
    override grindTargets(): string[] {
        return [TARGET.toLowerCase()];
    }

    // Shared task and paint state.

    setStatus(s: string): void {
        this.status = s;
    }
    statusText(): string {
        return this.status;
    }
    countKill(): void {
        this.killsTotal++;
    }
    kills(): number {
        return this.killsTotal;
    }
    countLoot(name?: string | null): void {
        this.looted++;
        if (name) {
            this.lootCountsMap.set(name, (this.lootCountsMap.get(name) ?? 0) + 1);
        }
    }
    lootedCount(): number {
        return this.looted;
    }
    countBurial(): void {
        this.buriedTotal++;
    }
    buriedCount(): number {
        return this.buriedTotal;
    }
    countBankTrip(): void {
        this.bankTripsCount++;
    }
    bankTrips(): number {
        return this.bankTripsCount;
    }
    lootCounts(): Map<string, number> {
        return this.lootCountsMap;
    }
    noteSupplyEmpty(v: boolean): void {
        this.supplyEmpty = v;
    }
    supplyKnownEmpty(): boolean {
        return this.supplyEmpty;
    }
    noteBankEmpty(v: boolean): void {
        this.bankEmpty = v;
    }
    bankKnownEmpty(): boolean {
        return this.bankEmpty;
    }
    startedAtMs(): number {
        return this.startedAt;
    }
    xpAtStart(): number {
        return this.xpAtStartVal;
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        paintBrimhaven(ctx, this);
    }
}

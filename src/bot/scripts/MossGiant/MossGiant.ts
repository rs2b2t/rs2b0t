import { GiantBot } from '../../api/combat/giants/GiantBot.js';
import { GiantKit } from '../../api/combat/giants/GiantKit.js';
import { depositLoot, withdrawFoodTo, withdrawStyleSupplies } from '../../api/combat/giants/bank.js';
import { HEALING_SETTINGS, LOOT_SETTINGS, RANGED_SETTINGS, STYLE_SETTINGS } from '../../api/combat/giants/settings.js';
import { ArmAutocast, BuryBones, GearEquip, PanicBank, SetAttackStyle } from '../../api/combat/giants/tasks.js';
import type { Task } from '../../api/bot/Bot.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Execution } from '../../api/execution/Execution.js';
import { buryOneInFight } from '../../api/combat/fightUpkeep.js';
import { Game, waitForPlayerTile } from '../../api/game/Game.js';
import Tile from '../../geometry/Tile.js';
import { describeStyle, mossRecovery, eatForHealthOrSpace, takeLoot } from '../../api/combat/giants/moss.js';
import { ContinueDialog } from '../../api/tasks/ContinueDialog.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Skills } from '../../api/skills/Skills.js';
import { DROP_DB } from '../../data/dropdb.js';
import { isEdibleFood } from '../../api/combat/food.js';
import { combatKeepNames } from '../../api/combat/keepList.js';
import { matchesCommonBankLoot } from '../../api/bank/Banking.js';
import { GroundItems } from '../../api/grounditems/GroundItems.js';
import { Npcs, type Npc } from '../../api/npcs/Npcs.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { DirectNavigator } from '../../event/webwalk/DirectNavigator.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import type { SettingsSchema } from '../../runtime/Settings.js';

const TARGET = 'Moss giant';
const DEFAULT_SAFESPOT = new Tile(2553, 3406, 0);
const DEFAULT_BANK = new Tile(2615, 3332, 0);
const FIELD_RADIUS = 10;

const DROPS: string[] = DROP_DB[TARGET] ?? [];
const DEFAULT_LOOT = DROPS.filter(n => !/\barrow\b|^coal$|spinach roll/i.test(n));

export const SETTINGS: SettingsSchema = {
    ...STYLE_SETTINGS,
    ...RANGED_SETTINGS,
    ammo: { ...RANGED_SETTINGS.ammo, label: 'Bow ammo', help: 'used by bows; ignored when the ranged weapon is a dart' },
    ...HEALING_SETTINGS,
    loot: { type: 'string[]', default: DEFAULT_LOOT, options: DROPS, label: 'Loot to pick up (drop table)', group: 'Banking & loot', help: 'the moss giant drop table; ticked drops get grabbed. Everything picked up is banked — the bank keeps only food/runes/ammo/weapon.' },
    ...LOOT_SETTINGS,
    safespotTile: { type: 'tile', default: DEFAULT_SAFESPOT, label: 'Safespot / field tile', group: 'Location' },
    bankTile: { type: 'tile', default: DEFAULT_BANK, label: 'Bank stand tile (Ardougne N)', group: 'Location' }
};

const kit = new GiantKit();
let SAFESPOT = DEFAULT_SAFESPOT;
let BANK_TILE = DEFAULT_BANK;

/** Full pack + food + loot on the ground, free a slot instead of banking early. */
function needEatForLoot(): boolean {
    return Inventory.isFull() && kit.hasFood() && findLoot() !== null;
}

function shouldEatForHealthOrLoot(): boolean {
    return kit.needEat() || needEatForLoot();
}

function inField(tile: Tile): boolean {
    return SAFESPOT.distanceTo(tile) <= FIELD_RADIUS;
}
function atSafespot(): boolean {
    const here = Game.tile();
    return here !== null && SAFESPOT.equals(here);
}
function usesSafespot(): boolean {
    return kit.style === 'mage' || kit.style === 'range';
}

function fieldGiants(): Npc[] {
    return Npcs.query()
        .name(TARGET)
        .where(n => inField(n.tile()) && !n.targetsAnotherPlayer())
        .results();
}

function findLoot() {
    return GroundItems.query()
        .where(g => {
            const name = (g.name ?? '').toLowerCase();
            return kit.lootSet.has(name) || (kit.bankCommon && matchesCommonBankLoot(g.name ?? '', g.id));
        })
        .within(FIELD_RADIUS)
        .nearest();
}

function keepNames(): string[] {
    const projectile = kit.projectile;
    const weapon = kit.style === 'range' && kit.ranged.thrown ? projectile : kit.weapon;
    return combatKeepNames({ food: kit.foodName, style: kit.style, spell: kit.spell, ammo: projectile, weapon, extra: ['Coins'] });
}

async function eatOnce(bot: MossGiant, forLoot = false): Promise<boolean> {
    const food = Inventory.items().find(i => isEdibleFood(i, kit.foodName));
    return eatForHealthOrSpace(bot, food, forLoot);
}

async function quickReturnToSafespot(bot: MossGiant): Promise<boolean> {
    bot.setStatus('returning to the safespot');
    for (let i = 0; i < 3 && !atSafespot() && !EventSignal.pending(); i++) {
        DirectNavigator.walk(SAFESPOT);
        if (await Execution.delayUntil(() => atSafespot(), 4000)) {
            break;
        }
    }
    return atSafespot();
}

class Eat implements Task {
    constructor(private bot: MossGiant) {}
    validate(): boolean {
        return shouldEatForHealthOrLoot();
    }
    async execute(): Promise<void> {
        await eatOnce(this.bot, needEatForLoot() && !kit.needEat());
    }
}

async function bankRoutine(bot: MossGiant): Promise<void> {
    if (!(await depositLoot(bot, BANK_TILE, keepNames))) return;
    await withdrawFoodTo(bot, kit);
    await withdrawStyleSupplies(bot, kit, { equip: 'now' });

    bot.countBankTrip();
    bot.setStatus('restocked — walking back to the safespot');
    await Traversal.walkResilient(SAFESPOT, { radius: usesSafespot() ? 0 : 3, attempts: 6, timeoutMs: 240_000, log: m => bot.log(`  ${m}`) });
}

class BankRun implements Task {
    constructor(private bot: MossGiant) {}
    validate(): boolean {
        if (kit.needStyleSupplies() && !this.bot.supplyKnownEmpty()) {
            return true;
        }
        if (!kit.hasFood() && !this.bot.bankKnownEmpty()) {
            return true;
        }
        return Inventory.isFull() && !needEatForLoot();
    }
    async execute(): Promise<void> {
        if (EventSignal.pending()) {
            return;
        }
        this.bot.setStatus('banking — restocking');
        this.bot.log(
            `banking (food ${kit.foodCount()}${kit.style === 'mage' ? `, casts ${kit.castsLeft()}` : ''}${kit.style === 'range' ? `, projectiles ${kit.ammoLeft()}` : ''})`
        );
        await bankRoutine(this.bot);
    }
}

class LootCorpse implements Task {
    constructor(private bot: MossGiant) {}
    validate(): boolean {
        return !Inventory.isFull() && findLoot() !== null;
    }
    async execute(): Promise<void> {
        await takeLoot(this.bot, findLoot());
    }
}

class ReturnToSafespot implements Task {
    constructor(private bot: MossGiant) {}
    validate(): boolean {
        return usesSafespot() && !atSafespot() && Skills.hpFraction() >= kit.panicHp;
    }
    async execute(): Promise<void> {
        this.bot.setStatus('returning to the safespot');
        await Traversal.walkResilient(SAFESPOT, { radius: 0, attempts: 4, timeoutMs: 60_000, log: m => this.bot.log(`  ${m}`) });
    }
}

class Fight implements Task {
    private targetIdx: number | null = null;
    private skip = new Map<number, number>();
    constructor(private bot: MossGiant) {}
    validate(): boolean {
        if (Skills.hpFraction() < kit.panicHp) {
            return false;
        }
        if (usesSafespot() && !atSafespot()) {
            return false;
        }
        return fieldGiants().length > 0;
    }
    async execute(): Promise<void> {
        this.bot.setStatus('fighting moss giants');
        const deadline = performance.now() + 120_000;
        while (performance.now() < deadline) {
            if (EventSignal.pending() || this.bot.died || ChatDialog.canContinue()) {
                return;
            }
            if (shouldEatForHealthOrLoot()) {
                await eatOnce(this.bot, needEatForLoot() && !kit.needEat());
                continue;
            }
            if (Skills.hpFraction() < kit.panicHp) {
                return;
            }

            const giants = fieldGiants();
            if (this.targetIdx !== null && !giants.some(g => g.index === this.targetIdx)) {
                this.bot.countKill();
                this.bot.log(`moss giant down — ${this.bot.kills()} kills`);
                this.targetIdx = null;
            }

            if (!Inventory.isFull() && findLoot() !== null) {
                await takeLoot(this.bot, findLoot());
                continue;
            }
            if (usesSafespot() && !atSafespot()) {
                if (!(await quickReturnToSafespot(this.bot))) {
                    return;
                }
                continue;
            }

            // Why: this loop owns the bot for the fight, so a sibling BuryBones task only runs in whatever gaps the loop leaves.
            // Why: the burial skips the swing tick, so it costs no attack.
            if (kit.buryBones && (await buryOneInFight('Big bones'))) {
                this.bot.countBurial();
            }
            if (Game.inCombat()) {
                await Execution.delayTicks(1);
                continue;
            }

            const now = performance.now();
            const target = giants
                .filter(g => !usesSafespot() || (this.skip.get(g.index) ?? 0) < now)
                .sort((a, b) => a.distance() - b.distance())[0];
            if (!target) return;

            await target.interact('Attack');
            this.targetIdx = target.index;
            await Execution.delayUntil(() => Game.inCombat() || (usesSafespot() && !atSafespot()) || fieldGiants().length === 0, 3000);
            if (usesSafespot() && !atSafespot()) {
                this.skip.set(target.index, now + 8000);
                this.targetIdx = null;
                continue;
            }
        }
    }
}

export default class MossGiant extends GiantBot {
    override async onStart(): Promise<void> {
        await waitForPlayerTile();

        kit.configure(this.settings, DEFAULT_LOOT);
        SAFESPOT = this.settings.tile('safespotTile', DEFAULT_SAFESPOT);
        BANK_TILE = this.settings.tile('bankTile', DEFAULT_BANK);

        this.beginHunt();

        this.log(
            `MossGiant — style ${describeStyle(kit)}, food '${kit.foodName}' (smart-eat, panic<${Math.round(kit.panicHp * 100)}%), safespot ${SAFESPOT}, bank ${BANK_TILE}${kit.buryBones ? ', burying big bones' : ''}`
        );

        this.add(
            new ContinueDialog(),
            mossRecovery(this, SAFESPOT),
            new Eat(this),
            new GearEquip(this, kit, 'refill'),
            new SetAttackStyle(this, kit),
            new ArmAutocast(this, kit),
            new PanicBank(this, kit, bankRoutine),
            new BuryBones(this, kit),
            new BankRun(this),
            new LootCorpse(this),
            new ReturnToSafespot(this),
            new Fight(this)
        );
    }

    override recoveryAnchor(): Tile | null {
        return SAFESPOT;
    }
    override grindTargets(): string[] {
        return [TARGET.toLowerCase()];
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const p = this.paintGiant(ctx, kit, {
            name: 'MossGiant', tabId: 'mg', accent: '#7ec8a0', ammoLabel: kit.ranged.thrown ? 'Darts' : 'Quiver'
        });
        ScriptRunner.paintControls(p);
        p.end();
    }
}

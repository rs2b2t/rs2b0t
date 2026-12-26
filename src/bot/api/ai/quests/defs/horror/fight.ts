import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Reach } from '../../../../walking/Reach.js';
import { ITEM_BONUS_DB } from '../../../../../data/itembonusdb.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Skills } from '../../../../skills/Skills.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { driveDialog } from '../../exec/primitives.js';
import { settleScene } from '../../exec/prompts.js';
import { holdProtection, QuestPrayerState } from '../../prayer.js';
import { atCover, castFromCover, disarmAutocast, runToCover } from '../../strikeCombat.js';
import { HD_ID, HD_TILE } from './areas.js';
import { PRAYER_DOSES, shouldDrink, shouldTopUpEat, TIERS } from './prayer.js';
import { leaveForSupplies } from './dungeon.js';
import { BOSS_FOOD } from './food.js';
import { canHurtMother, juniorSpell, motherSpell, RUNE_ID, type Caster, type Element } from './runes.js';

const MAGIC_TAB = 6;

/** The attackable junior. jr1..jr3 are the 3 ticks of its spawn animation. */
const DAGANNOTH_JR = 1347;

// Why: `pvm_magic_damage` zeroes every hit the current form isn't weak to, so the form's npc id from `npc_changetype` picks the spell.

// The mother's 6 forms.
export const FORM_ELEMENT: Record<number, Element> = {
    1348: 'Wind',
    1349: 'Wind',
    1350: 'Wind',
    1351: 'Wind',
    1352: 'Water',
    1353: 'Fire',
    1354: 'Earth'
};

// Why: no spell touches `horror_dagganoth_ranged` (1355) or `horror_dagganoth_melee` (1356), named in `npc.dat` for the style they're weak to; a wielded melee weapon turns 1356's 30 ticks into a fight.
export const RANGED_FORM = 1355;
export const MELEE_FORM = 1356;

/** Nothing in this loadout carries a bow, so the ranged form is always immune. */
export const IMMUNE_FORMS = new Set([RANGED_FORM, MELEE_FORM]);

export const MOTHER_IDS = [1348, 1349, 1350, 1351, 1352, 1353, 1354, 1355, 1356];

// Why: `[queue,spawn_dagmother]` holds the player from the junior's death until she stands as 1351, and a prayer click or a dose the server reads while it does changes nothing.

/** Her entrance: the 3 forms she walks in as. */
const ENTRANCE_IDS = new Set([1348, 1349, 1350]);
/** The entrance takes 7 ticks; past this the prayer is tried whatever she looks like. */
const ENTRANCE_TICKS = 12;
const HANDOVER_CLICKS = 3;

/** Best tier the account can cast. */
export function spellTier(magic: number): string | null {
    return TIERS.find(t => magic >= t.level)?.suffix ?? null;
}

const byIds = (ids: readonly number[]): Npc | null =>
    Npcs.query().where(n => ids.includes(n.id) && !n.targetsAnotherPlayer()).nearest();

const mother = (): Npc | null => byIds(MOTHER_IDS);
const junior = (): Npc | null => byIds([DAGANNOTH_JR]);

export const cavernBossPresent = (): boolean => mother() !== null || junior() !== null;

function castingGearReady(): boolean {
    const gear = Equipment.items();
    return gear.some(item => /staff/i.test(item.name ?? ''))
        && gear.every(item => (ITEM_BONUS_DB[item.id]?.magicAttack ?? 0) >= 0);
}

function bestFood() {
    const pack = Inventory.items();
    for (const food of BOSS_FOOD) {
        const item = pack.find(entry => entry.id === food.id && !entry.noted);
        if (item) return item;
    }
    return null;
}

const doseItem = () => Inventory.items().find(item => PRAYER_DOSES.some(p => p.id === item.id));

async function drinkDose(): Promise<boolean> {
    const before = Prayer.points();
    const dose = doseItem();
    return !!dose && await dose.interact('Drink') && await Execution.delayUntilTicks(() => Prayer.points() > before, 3);
}

async function fillPrayer(): Promise<boolean> {
    while (!Prayer.full()) {
        if (!(await drinkDose())) return false;
    }
    return true;
}

async function readyToSummon(): Promise<boolean> {
    while (shouldTopUpEat(Skills.effective('hitpoints'), Skills.level('hitpoints'))) {
        const before = Skills.effective('hitpoints');
        const food = bestFood();
        if (!food || !(await food.interact('Eat'))
            || !(await Execution.delayUntilTicks(() => Skills.effective('hitpoints') > before, 3))) return false;
    }
    return castingGearReady() && bestFood() !== null && await fillPrayer();
}

// Why: at stage 4 this queues the junior and at stage 5 the mother; neither respawns on its own, so it's how a death resumes.

/** Talk to Jossik to queue the next dagannoth. */
async function pokeJossik(protection: Protection, log: (m: string) => void): Promise<boolean> {
    if (!(await Traversal.walkResilient(HD_TILE.JOSSIK, { radius: 3, attempts: 4, timeoutMs: 120_000, log }))) {
        return false;
    }
    await settleScene();
    if (!(await readyToSummon())) {
        log('need casting gear, boss food and full prayer before talking to Jossik');
        return false;
    }
    holdProtection(protection.kind);
    await protection.hold();
    if (!protection.up()) return false;
    const status = await Reach.entityOp({
        find: () => Npcs.query().name('Jossik').nearest(),
        op: 'Talk-to',
        expect: () => ChatDialog.isOpen() || ChatDialog.canContinue(),
        what: 'Jossik',
        log
    });
    if (status !== 'done') {
        return false;
    }
    await driveDialog([], log);
    return true;
}

// Why: `horror_dagannoth_jr4` has no `ai_*player2`, so it runs the default melee AI at `damagetype=stab_style`; Protect from Melee zeroes it and Protect from Missiles does nothing.
// Why: the mother melees in `opplayer2` and ranges in `applayer2`, and `ai_applayer2` puts her back on melee once missiles are protected, so missiles forces her onto the single-figure style.
// Why: alternating prayers only wins if the flip lands every tick, and eating spends the tick's one action, so hold one prayer.
const PROTECT = {
    melee: { name: 'protect from melee', level: 43 },
    missiles: { name: 'protect from missiles', level: 40 }
} as const;

type ProtectKind = keyof typeof PROTECT;

// Why: the shared upkeep (`Sustain` when the loop eats, and the engine between steps) raises the module's declared prayer, which under the mother is the wrong one and drops Missiles.

/** Point the shared prayer upkeep at the protection this fight holds. */
export function pointUpkeepAt(kind: ProtectKind): void {
    const current = QuestPrayerState.current;
    if (current && current.protect !== kind) {
        QuestPrayerState.current = { ...current, protect: kind };
    }
}

class Protection {
    readonly usable: boolean;
    private readonly prayer: string;
    arms = 0;

    constructor(readonly kind: ProtectKind) {
        this.prayer = PROTECT[kind].name;
        this.usable = Skills.level('prayer') >= PROTECT[kind].level;
    }

    up(): boolean {
        return Prayer.active(this.prayer);
    }

    /** Cheap when already up: `Prayer.set` reads the varp and returns. */
    async hold(): Promise<void> {
        if (!this.usable || Prayer.points() <= 0 || this.up()) {
            return;
        }
        if (await Prayer.set(this.prayer, true)) {
            this.arms++;
        }
    }

    active(): string {
        return this.up() ? this.kind : 'none';
    }

    async clear(): Promise<void> {
        await Prayer.set(this.prayer, false);
    }
}

/** One spell per 5 ticks; anything faster is dropped. */
const CAST_TICKS = 5;

// Why: eat at a tuna's worth of damage; waiting for a shark's worth spends the margin a bad 30 ticks eats through.
const EAT_AT_MISSING = 12;

function hungry(): boolean {
    const max = Skills.level('hitpoints');
    return max > 0 && Skills.effective('hitpoints') <= Math.max(max * 0.6, max - EAT_AT_MISSING);
}

const caster = (): Caster => ({
    magic: Skills.level('magic'),
    worn: Equipment.items().flatMap(item => item.name ? [item.name] : []),
    held: rune => Inventory.countById(RUNE_ID[rune] ?? -1)
});

/** The runes every spell takes one of, so their number falls by one with each spell that goes off. */
const castsLeft = (): number =>
    [HD_ID.DEATH_RUNE, HD_ID.CHAOS_RUNE, HD_ID.MIND_RUNE].reduce((sum, id) => sum + Inventory.countById(id), 0);

/** Ticks a spell is wanted on the safe tile and none goes off before the fight is taken into the open. */
const STALL_TICKS = 40;

// Why: the server keeps the style's number when the weapon changes, and the third one is defensive on a staff.
// Why: a spell that hits in a defensive style pays Defence experience, which ruins a 1 Defence account for good.

/** Leave a style that would be defensive while casting. True once no spell can train Defence. */
async function offensiveStyle(): Promise<boolean> {
    if (Game.combatMode() <= 1) return true;
    return Game.setCombatMode(0) && Execution.delayUntilTicks(() => Game.combatMode() <= 1, 5);
}

interface FightPlan {
    what: string;
    /** The thing to hit, or null when it has to be summoned again. */
    target: () => Npc | null;
    /** The spell its current form takes damage from, or null while immune. */
    spell: (npc: Npc) => string | null;
    /** False once the runes this fight may use are spent. */
    supplied: () => boolean;
    // Why: melee keeps swinging on its own, so it's issued once per form and re-issued only when combat drops; re-clicking spends the tick's one action.

    /** True while this form should be hit with the wielded weapon instead of a spell. */
    melee?: (npc: Npc) => boolean;
    won: () => boolean;
    /** Ticks to wait after re-summoning before looking again. */
    summonDelay: number;
    /** Protection prayer matching this dagannoth's attack style. */
    protect: ProtectKind;
    // Why: `spawn_dagmother` puts the mother straight into `applayer2`, and re-arming in the next step costs a quest-engine round trip she spends ranging for up to 24 a hit.

    /** Prayer to leave standing when this fight is won. */
    handover?: ProtectKind;
    guard: number;
}

// Why: the server runs one op per tick and drops the rest, so it's one action per tick in the order pray, eat, cast.
// Why: eating first spends every damaged tick on food and the prayer never re-arms; prayer is a no-op once the varp says it's up, so it goes first.
// Why: the mother never gets beside `HD_TILE.SAFESPOT`, and Protect from Missiles makes her give up her ranged attack to walk at the player; the junior does only when he is put down on Jossik, which is why his fight keeps Protect from Melee. A cast without sight or a melee swing would walk off the tile.

/** Run one fight to its win condition. */
async function fightLoop(plan: FightPlan, log: (m: string) => void): Promise<boolean> {
    const prayers = new Protection(plan.protect);
    if (!prayers.usable) {
        log(`need Prayer ${PROTECT[plan.protect].level} for the ${plan.what}`);
        return false;
    }
    pointUpkeepAt(plan.protect);
    let casts = 0;
    let refused = 0;
    let lastTick = -1;
    let lastCast = -CAST_TICKS;
    let reported = -1;
    let next: Protection | null = null;
    let handedOver = false;
    let swings = 0;
    let meleeing = -1;
    let starting = true;
    let safe = true;
    let taken = false;
    let idle = 0;
    let runes = Infinity;
    const takeOpen = (why: string): void => {
        safe = false;
        log(`${plan.what}: ${why}, fighting on in the open`);
    };
    try {
        if (plan.target()) {
            holdProtection(plan.protect);
            await prayers.hold();
        }
        // Why: an armed autocast follows each cast with its own spell, out of the runes kept for the mother.
        if (!(await disarmAutocast())) {
            log('could not turn autocast off, so not casting');
            return false;
        }
        await Game.openSideTab(MAGIC_TAB);
        Game.setAutoRetaliate(false);
        for (let i = 0; i < plan.guard; i++) {
            if (plan.won()) {
                log(`the ${plan.what} is dead (${casts} casts, ${swings} melee attacks, ${prayers.arms} prayer re-arms)`);
                if (plan.handover) {
                    pointUpkeepAt(plan.handover);
                    next = new Protection(plan.handover);
                    holdProtection(plan.handover);
                    await Execution.delayUntilTicks(() => !ENTRANCE_IDS.has(mother()?.id ?? 0), ENTRANCE_TICKS);
                    for (let click = 0; click < HANDOVER_CLICKS && !next.up(); click++) await next.hold();
                    if (!next.up() || !(await fillPrayer())) {
                        return await leaveForSupplies(log);
                    }
                    handedOver = true;
                }
                return true;
            }
            const now = Game.tick();
            if (now === lastTick) {
                await Execution.delayTicks(1);
                continue;
            }
            lastTick = now;
            const target = plan.target();
            if (!target) {
                if (!(await pokeJossik(prayers, log))) {
                    return false;
                }
                starting = false;
                await Execution.delayUntilTicks(() => plan.target() !== null || plan.won(), plan.summonDelay);
                continue;
            }
            holdProtection(plan.protect);
            if (now - reported >= 40) {
                reported = now;
                log(`${plan.what}: form ${target.id} hp=${Skills.effective('hitpoints')}/${Skills.level('hitpoints')}`
                    + ` prayer=${prayers.active()} (${Prayer.points()}) casts=${casts} swings=${swings}`);
            }
            if (!prayers.up()) {
                if (Prayer.points() <= 0 && !(await drinkDose())) return await leaveForSupplies(log);
                await prayers.hold();
                if (!prayers.up()) return await leaveForSupplies(log);
                await Execution.delayTicks(1);
                continue;
            }
            if (safe && !atCover(HD_TILE.SAFESPOT) && !hungry()) {
                if (!(await runToCover(HD_TILE.SAFESPOT))) {
                    takeOpen('cannot reach the safe tile');
                } else if (!taken) {
                    taken = true;
                    log(`${plan.what}: casting from the safe tile (${HD_TILE.SAFESPOT.x},${HD_TILE.SAFESPOT.z})`);
                }
                continue;
            }
            if (starting) {
                starting = false;
                if (!bestFood() || !castingGearReady() || !(await fillPrayer())) return await leaveForSupplies(log);
            } else if (shouldDrink(Prayer.points(), Prayer.max()) && doseItem()) {
                if (!(await drinkDose())) return await leaveForSupplies(log);
                continue;
            }
            if (hungry()) {
                const food = bestFood();
                if (!food || !(await food.interact('Eat'))) return await leaveForSupplies(log);
                await Execution.delayTicks(1);
                continue;
            }
            // Why: the last spell may still be in the air, so the runes are only judged when the next one is due.
            if (now - lastCast >= CAST_TICKS && !plan.supplied()) {
                log(`too few runes left for the ${plan.what}`);
                return await leaveForSupplies(log);
            }
            if (!(await offensiveStyle())) {
                if (++refused >= 5) {
                    log('could not leave the defensive style, so not casting');
                    return false;
                }
                await Execution.delayTicks(1);
                continue;
            }
            if (!safe && plan.melee?.(target)) {
                // Already swinging at this form: the op stands, so don't re-target.
                if (target.index === meleeing && Game.inCombat()) {
                    await Execution.delayTicks(1);
                    continue;
                }
                if (await target.interact('Attack')) {
                    meleeing = target.index;
                    swings++;
                } else if (++refused >= 5) {
                    log(`could not attack form ${target.id} — the weapon is not wielded`);
                    return false;
                }
                await Execution.delayTicks(1);
                continue;
            }
            meleeing = -1;
            const spell = plan.spell(target);
            if (safe && spell) {
                const left = castsLeft();
                idle = left < runes ? 0 : idle + 1;
                runes = left;
                if (idle >= STALL_TICKS) takeOpen(`no spell has gone off for ${STALL_TICKS} ticks`);
            }
            if (spell && now - lastCast >= CAST_TICKS && (!safe || castFromCover(HD_TILE.SAFESPOT, target))) {
                if (await Game.castOnNpc(spell, target)) {
                    lastCast = now;
                    casts++;
                    refused = 0;
                } else if (++refused >= 5) {
                    // A cast that never selects is silent: no message, no animation.
                    log(`could not select ${spell} — magic level or runes short`);
                    return false;
                }
            }
            await Execution.delayTicks(1);
        }
        return plan.won();
    } finally {
        holdProtection(null);
        // Why: once handed over the mother is there, and hitting back would walk the player off the safe tile.
        if (!handedOver) {
            // Why: hitting back in a defensive style pays Defence experience.
            if (Game.combatMode() <= 1 && !cavernBossPresent()) Game.setAutoRetaliate(true);
            if (next) await next.clear();
            await prayers.clear();
        }
    }
}

/** Kill the junior. It only becomes attackable on the 4th tick of its spawn. */
export async function fightJunior(log: (m: string) => void): Promise<boolean> {
    const magic = Skills.level('magic');
    if (!spellTier(magic)) {
        log(`magic ${magic} cannot cast any combat spell`);
        return false;
    }
    return fightLoop({
        what: 'dagannoth junior',
        target: junior,
        spell: () => juniorSpell(caster()),
        supplied: () => juniorSpell(caster()) !== null,
        won: () => mother() !== null,
        summonDelay: 6,
        protect: 'melee',
        // She is added on the junior's death tick and set ranging 3 ticks later, so the swap happens here.
        handover: 'missiles',
        guard: 3000
    }, log);
}

// Why: 2 of her 6 forms take no damage from a magic loadout, so the loop prays through those 30 ticks; the 4 elemental windows clear 120 hp in a cycle and a half.

/** Kill the Dagannoth mother. */
export async function fightMother(log: (m: string) => void): Promise<boolean> {
    const magic = Skills.level('magic');
    if (!spellTier(magic)) {
        log(`magic ${magic} cannot cast any combat spell`);
        return false;
    }
    const staff = Equipment.items().some(item => /staff/i.test(item.name ?? ''));
    return fightLoop({
        what: 'Dagannoth mother',
        target: mother,
        melee: npc => staff && npc.id === MELEE_FORM,
        spell: npc => {
            const form = FORM_ELEMENT[npc.id];
            if (!form && !IMMUNE_FORMS.has(npc.id)) {
                log(`unexpected dagannoth form ${npc.id}`);
            }
            return form ? motherSpell(caster(), form) : null;
        },
        supplied: () => canHurtMother(caster()),
        // Why: the casket lands in the pack and the completion teleport leaves the cavern, so either proves the win; a full pack only gets the teleport.
        won: () => Inventory.countById(HD_ID.CASKET) > 0 || (Game.tile()?.z ?? 0) >= 9984,
        summonDelay: 8,
        protect: 'missiles',
        guard: 6000
    }, log);
}

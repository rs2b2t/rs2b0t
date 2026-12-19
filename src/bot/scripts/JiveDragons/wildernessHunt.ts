import { configuredLootNames } from '../../api/bank/bankRules.js';
import { DS_ID } from '../../api/ai/quests/defs/dragonslayer/areas.js';
import { dragonShieldWorn, replaceMissingDragonShield } from '../../api/acquisition/DragonShield.js';
import { reader } from '../../adapter/ClientAdapter.js';
import { BotHost } from '../../runtime/BotHost.js';
import { TaskBot, type Task } from '../../api/bot/Bot.js';
import { Sustain } from '../../api/sustain/Sustain.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Execution } from '../../api/execution/Execution.js';
import { Game, waitForPlayerTile } from '../../api/game/Game.js';
import Tile from '../../geometry/Tile.js';
import { DeathRecovery } from '../../api/tasks/DeathRecovery.js';
import { ContinueDialog } from '../../api/tasks/ContinueDialog.js';
import { withdrawTo } from '../../api/bank/withdrawTo.js';
import { Bank } from '../../api/bank/Bank.js';
import { BankTeleport } from '../../api/bank/BankTeleport.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { attackRangeFor, bodyOrigin, gapTo, PROTECT_FROM_MELEE } from '../../api/combat/hunting/logic.js';
import { Prayer } from '../../api/prayer/Prayer.js';
import { Input } from '../../input/Input.js';
import { Equipment } from '../../api/equipment/Equipment.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Skills } from '../../api/skills/Skills.js';
import { Paint } from '../../paint/Paint.js';
import { fmtDuration, fmtXpHr, paintSkillShort } from '../../paint/paintLogic.js';
import { etaHours, levelProgress } from '../../paint/levelProgress.js';
import { COMBAT_STYLE_OPTIONS, parseCombatStyle, type MeleeCombatStyle } from '../../api/combat/CombatStyle.js';
import { ArmAutocast } from '../../api/tasks/ArmAutocast.js';
import { castsAvailable, runeWithdrawList } from '../../api/combat/CombatStyleLogic.js';
import { dragonMeleeStyle } from '../../api/combat/dragonStyle.js';
import { SPELL_DB } from '../../data/spelldb.js';
import { DROP_DB } from '../../data/dropdb.js';
import { MELEE_WEAPONS, STAFFS } from '../../api/combat/equipment.js';
import { SA_MAX_ENERGY, Special } from '../../api/combat/Special.js';
import { AttackClock, URGENT_HP_FRACTION, shouldHoldEat } from '../../api/combat/eatTiming.js';
import { buryOneInFight, swingStartedThisTick } from '../../api/combat/fightUpkeep.js';
import { EMPTY_VIAL, plannedPotions, potionToSip, type PotionPlan } from '../../api/combat/boostPotions.js';
import { isEdibleFood, isFoodItem, foodCount as foodCountIn } from '../../api/combat/food.js';
import { eatSelectedFood, shouldEatNow } from '../../api/combat/eating.js';
import { combatKeepNames } from '../../api/combat/keepList.js';
import { depositAllExcept } from '../../api/bank/Banking.js';
import { GroundItems } from '../../api/grounditems/GroundItems.js';
import { Npcs, type Npc } from '../../api/npcs/Npcs.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { SolveClue } from '../../api/ai/clues/SolveClue.js';
import { paintClueProgress } from '../../api/ai/clues/cluePaint.js';
import { AT_BANK_RADIUS, RETURN_HOLD_MS, escapeNeeded, gearCandidates, gearToKeep, isGrindForeign, packForcesBank, slotFreeingAction, underPlayerAttack, wantsGroundItem, type SlotAction } from './wildernessLogic.js';
import { RedCannon, cannonAmmo, cannonParts } from './redCannon.js';
import { Quests } from '../../api/ui/questlog/Quests.js';
import { resolveWorldNumber } from '../../../client/config/worlds.js';
import { liveReds, redRetreatTile, redTarget, safeRedWalk } from './redDragons.js';
import type { RedArmourGroup } from './redArmour.js';
import { huntArmourChoices, prepareHuntArmour, wearingHuntArmour } from './huntArmour.js';
import { redHuntSupplies, shopRedArmour, shopHuntSupply, type HuntSupply } from './redArmourShop.js';
import { ScriptAborted } from '../../runtime/ScriptContext.js';
import { desktopStorage } from '../../runtime/desktopStorage.js';
import { dragonArmourTrip } from '../../runtime/WorldSwitch.js';
import { isSlashWeaponName, WEB_SLASH_KNIFE_NAME } from '../../event/webwalk/slashTool.js';
import { FIELD_ARRIVAL_RADIUS, RED_DRAGON_ROUTE, walkToDragonField } from './fieldRoute.js';
import { SPELL_MAX_WILDERNESS, wildernessLevelAt } from '../../event/webwalk/wilderness.js';
import { isArrived } from '../../event/webwalk/geometry/arrival.js';
import { Reachability } from '../../event/webwalk/geometry/Reachability.js';
import { DirectNavigator } from '../../event/webwalk/DirectNavigator.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import type { SettingsSchema } from '../../runtime/Settings.js';
import { BEST_FOOD, HUNT_FOOD_SETTING, huntFood, pickBankFood, withdrawHuntFood } from '../../api/combat/hunting/food.js';
import { suppliesOf } from '../../api/loadout/loadoutPlan.js';
import { LOADOUT_SETTING, selectedLoadout } from '../../api/loadout/loadoutSetting.js';

let TARGET = 'Green dragon';
const RED_ANCHOR = new Tile(3216, 3820, 0);
const DEFAULT_ANCHOR = new Tile(3096, 3814, 0);
const DEFAULT_BANK = new Tile(3094, 3493, 0);
const FIELD_RADIUS = 22;
const ASSERT_BATCH = 5;
const ASSERT_RETRY_MS = 60_000;

const TELE_SAFE_Z = 3665;
const VARROCK_TELE_RUNES: { rune: string; count: number }[] = [
    { rune: 'Law rune', count: 1 }, { rune: 'Air rune', count: 3 }, { rune: 'Fire rune', count: 1 }
];
const TELE_STOCK = 2;

const SHOW_MAGE = { key: 'combatStyle', anyOf: ['mage'] };
const SHOW_MELEE = { key: 'combatStyle', anyOf: ['melee'] };

const DROPS = [...new Set([...DROP_DB['Green dragon'], ...DROP_DB['Red dragon']])];
const DEFAULT_LOOT = DROPS.filter(n => n.toLowerCase() !== 'bass');
const BONE_NAME = 'Dragon bones';
const SHIELD = 'Dragonfire shield';

export const SETTINGS: SettingsSchema = {
    combatStyle: { type: 'string', default: 'melee', options: ['melee', 'mage'], label: 'Combat style', help: 'range is unavailable — a bow blocks the anti-dragon shield slot' },
    meleeStyle: { type: 'string', default: 'strength', options: COMBAT_STYLE_OPTIONS, label: 'Melee style', group: 'Combat', showIf: SHOW_MELEE },
    useSpecial: { type: 'boolean', default: true, label: 'Use special attacks', group: 'Combat', showIf: SHOW_MELEE, help: 'arms the spec bar whenever energy allows and the wielded weapon has one (dragon dagger, dragon longsword, …); does nothing with a weapon that has no special' },
    weapon: { type: 'string', default: 'Rune scimitar', options: MELEE_WEAPONS, label: 'Weapon', group: 'Combat', showIf: SHOW_MELEE, help: '1-handed (keeps the shield slot free), withdrawn from bank when missing' },
    staff: { type: 'string', default: 'Staff of fire', options: STAFFS, label: 'Staff', group: 'Combat', showIf: SHOW_MAGE },
    spell: { type: 'string', default: 'Fire Strike', options: Object.keys(SPELL_DB), label: 'Autocast spell', group: 'Combat', showIf: SHOW_MAGE },
    runesWithdraw: { type: 'number', default: 150, min: 1, max: 1000, label: 'Casts of runes per bank trip', group: 'Combat', showIf: SHOW_MAGE },
    shield: { type: 'string', default: SHIELD, options: [SHIELD], label: 'Anti-dragon shield', group: 'Combat', help: 'worn to absorb the dragonfire — required' },
    usePotions: { type: 'boolean', default: true, label: 'Drink super attack / strength', group: 'Combat', showIf: SHOW_MELEE, help: 'sips a dose mid-fight once the boost decays to within a tenth of the base level; the loadout\'s carry list sets the dose form and how many flasks per trip, otherwise one Super attack(3) and one Super strength(3). Red dragon hunts try World 1 Seers Market for 50 flasks when a potion runs out' },

    loadout: { ...LOADOUT_SETTING, group: 'Food & healing' },
    food: HUNT_FOOD_SETTING,
    foodWithdraw: { type: 'number', default: 20, min: 1, max: 27, label: 'Food to withdraw per bank run', group: 'Food & healing' },

    panicHp: { type: 'number', default: 30, min: 1, max: 98, label: 'Escape below HP%', group: 'Food & healing', help: 'when out of food and this low, escape to the bank' },
    foodReserve: { type: 'number', default: 4, min: 0, max: 27, label: 'Food kept back from slot-freeing', group: 'Food & healing', help: 'a full pack spends food to make room for loot instead of banking — never below this many' },

    solveClues: { type: 'boolean', default: true, label: 'Solve clue drops', group: 'Clues', help: 'dragons drop hard clues — the trail runs out of the wilderness and back' },

    escape: { type: 'string', default: 'Flee to bank', options: ['Flee to bank', 'Teleport to Varrock'], label: 'Escape mode', group: 'Wilderness', help: 'Teleport brings Varrock runes and runs south to level 20 to cast (teleports are blocked above level 20 wilderness)' },
    loot: { type: 'string[]', default: DEFAULT_LOOT, options: DROPS, label: 'Loot to pick up (drop table)', group: 'Banking & loot', help: 'Pick drops to bank from the selected dragon.' },
    buryBones: { type: 'boolean', default: false, label: 'Bury dragon bones', group: 'Banking & loot', help: `bury ${BONE_NAME} for Prayer xp instead of banking them (always looted when on) — they are the most valuable drop, so this trades gold for xp` },
    bankCommonJunk: { type: 'boolean', default: true, label: 'Also grab shared gems/junk', group: 'Banking & loot' },
    target: { type: 'string', default: 'Green dragon', options: ['Green dragon', 'Red dragon'], label: 'Wilderness dragon', group: 'Location' },
    useCannon: { type: 'boolean', default: false, label: 'Use dwarf multicannon', group: 'Location', showIf: { key: 'target', anyOf: ['Red dragon'] }, help: 'Fight grouped reds. The cannon stays deployed during trips and escapes. Reclaim decayed parts from Nulodion.' },
    cannonballs: { type: 'number', default: 200, min: 1, max: 10000, label: 'Cannonballs per trip', group: 'Location', showIf: { key: 'target', anyOf: ['Red dragon'] } },
    anchorTile: { type: 'tile', default: DEFAULT_ANCHOR, label: 'Green dragon field tile', group: 'Location', showIf: { key: 'target', anyOf: ['Green dragon'] } },
    bankTile: { type: 'tile', default: DEFAULT_BANK, label: 'Bank stand tile (Edgeville)', group: 'Location' },
    logDetail: { type: 'string', default: 'Normal', options: ['Normal', 'Verbose'], label: 'Log detail', group: 'Diagnostics', help: 'Verbose adds task-switch and decision traces (pack census, loot skips, slot freeing, escape reasons)' }
};

let cannon: RedCannon | null = null;
let ballTarget = 200;
let STYLE: 'melee' | 'mage' = 'melee';
let MELEE_STYLE: MeleeCombatStyle = 'strength';
let USE_SPECIAL = true;

// Why: each skill costs a bar plus a rate row (~32px) and the panel has ~112px under the title and tabs, so three per tab fits.
// Why: seven skills in one tab push prayer off the bottom with no warning.

/** Skills a dragon grind moves, split across two tabs. */
const MELEE_SKILLS = ['attack', 'strength', 'defence'];
const SUPPORT_SKILLS = ['hitpoints', 'ranged', 'magic', 'prayer'];
const GRIND_SKILLS = [...MELEE_SKILLS, ...SUPPORT_SKILLS];
let WEAPON = '';
let SPELL = 'Fire Strike';
let FOOD_NAME = 'Lobster';

let PANIC_HP = 0.3;
let RUNES_WITHDRAW = 150;
let FOOD_WITHDRAW = 20;
let LOOT_SET = new Set<string>();
/** DROP_DB names it plainly 'Dragonhide'. The headline drop for the rate line. */
const HIDE_NAME = 'Dragonhide';
let BANK_COMMON = true;
let TELE_ESCAPE = false;
let ANCHOR = DEFAULT_ANCHOR;
let BANK_TILE = DEFAULT_BANK;
let FOOD_RESERVE = 4;
let BURY_BONES = false;
let SOLVE_CLUES = true;
let VERBOSE = false;
/** Empty when potions are off, in mage mode, or the loadout and fallback both resolve to nothing. */
let POTIONS: PotionPlan[] = [];
let TRACKED_GEAR: string[] = [];

function wieldedNames(): string[] {
    return Equipment.items().map(i => i.name ?? '');
}
function hpFrac(): number {
    return Skills.hpFraction();
}
function foodCount(): number {
    return foodCountIn(Inventory.items(), FOOD_NAME);
}
function hasFood(): boolean {
    return foodCount() > 0;
}

function needEat(): boolean {
    return shouldEatNow(FOOD_NAME, foodCount());
}

/** Flasks of one potion held, counting every dose form. */
function potionsHeld(plan: PotionPlan): number {
    return plan.potion.doses.reduce((n, dose) => n + Inventory.count(dose), 0);
}

/** Every dose form the run carries, so the deposit keeps part-used flasks. */
function potionDoseNames(): string[] {
    return POTIONS.flatMap(plan => [...plan.potion.doses]);
}

function castsLeft(): number {
    return castsAvailable(SPELL, wieldedNames(), rune => Inventory.count(rune));
}
function needStyleSupplies(): boolean {
    return STYLE === 'mage' && castsLeft() < 1;
}
function inField(tile: Tile): boolean {
    return ANCHOR.distanceTo(tile) <= FIELD_RADIUS;
}
function fieldDragons(reds?: Npc[]): Npc[] {
    if (TARGET === 'Red dragon') {
        const here = Game.tile();
        if (!here || !inField(Tile.from(here))) return [];
        const candidates = (reds ?? liveReds()).filter(n => inField(n.networkTile()));
        if (!candidates.length) return [];
        const reachable = Reachability.routeProbe(here, 1200);
        return candidates.filter(n => {
            const tile = n.networkTile();
            if (reachable(tile)) return true;
            return STYLE === 'mage' && gapTo(here, tile, n.size) <= attackRangeFor('mage')
                && Reachability.lineOfSight(here, { ...bodyOrigin(tile, n.size), level: tile.level }, n.size);
        });
    }
    return Npcs.query().name(TARGET).where(n => inField(n.tile()) && !n.targetsAnotherPlayer()).results();
}
// Why: players standing nearby are almost all bots, so proximity alone is no signal.
// Why: auto-retaliate surfaces an attacker by pointing our own face target at them.

/** True when a player is attacking us. */
function underAttack(): boolean {
    return underPlayerAttack(Game.tile()?.z ?? null, Game.attackedByPlayer()) && (TARGET !== 'Red dragon' || Game.inCombat());
}

/** No retaliate, no signal. The bot would never notice a PKer. */
async function assertAutoRetaliate(bot: WildernessDragonHunt): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
        if (Game.autoRetaliateOn()) {
            return;
        }
        Game.setAutoRetaliate(true);
        if (await Execution.delayUntil(() => Game.autoRetaliateOn(), 2000)) {
            bot.log('auto-retaliate enabled');
            return;
        }
    }
    bot.log('WARNING: auto-retaliate is OFF and would not enable — the bot cannot detect a player attacking it.');
}
function hasVarrockRunes(): boolean {
    return VARROCK_TELE_RUNES.every(r => Inventory.count(r.rune) >= r.count);
}
function cannonKitReady(): boolean {
    return !!cannon && !cannon.needsBank() && dragonShieldWorn() && hpFrac() > PANIC_HP && hasFood();
}

function groupedReds(): boolean {
    return !!cannon?.groupCombat() && cannonKitReady();
}

function findLoot() {
    const reds = TARGET === 'Red dragon' ? liveReds() : null;
    const here = reds ? Game.tile() : null;
    const grouped = reds && groupedReds();
    const reachable = here && Reachability.routeProbe(here, 1200);
    const drops = GroundItems.query()
        .where(g => wantsGroundItem({ id: g.id, name: g.name ?? null }, lootFilter()))
        .within(FIELD_RADIUS)
        .where(g => !reds || (!!here && !!reachable && reachable(g.tile()) && (grouped === true || safeRedWalk(here, g.tile(), reds))))
        .results()
        .sort((a, b) => a.distance() - b.distance());
    return drops.find(drop => drop.name === BONE_NAME || drop.name === HIDE_NAME) ?? drops[0] ?? null;
}

/** Loot merging into a stack already held needs no slot. */
function lootStacksIntoPack(name: string | null): boolean {
    if (name === null || name.length === 0) {
        return false;
    }
    const held = Inventory.first(name);
    return held !== null && held.count > 1;
}

function lootFilter() {
    return { lootSet: LOOT_SET, bankCommon: BANK_COMMON, solveClues: SOLVE_CLUES, buryBones: BURY_BONES, boneName: BONE_NAME };
}

/**
 * Trail leftovers (spade, sextant, watch, chart, god page, stray runes) that a
 * finished clue leaves behind. Going back to the dragons with them wastes slots.
 */
function foreignKit(): string[] {
    const keep = new Set(keepNames().map(s => s.toLowerCase()));
    const filter = lootFilter();
    return Inventory.items()
        .filter(i => isGrindForeign({ id: i.id, name: i.name ?? null }, { keep, loot: filter }))
        .map(i => i.name ?? '?');
}

/** Out of the consumables the grind runs on, only the bank fixes this. */
function needsResupply(bot: WildernessDragonHunt): boolean {
    if (!bot.huntGearReady()) return true;
    if (cannon && (cannon.needsBank() || !hasFood())) return true;
    return (!hasFood() && !bot.bankKnownEmpty()) || (needStyleSupplies() && !bot.supplyKnownEmpty());
}

function slotDecision(): { action: SlotAction; drop: ReturnType<typeof findLoot> } {
    const drop = findLoot();
    const action = slotFreeingAction({
        packFull: Inventory.isFull(),
        lootPresent: drop !== null,
        foodCount: foodCount(),
        foodReserve: FOOD_RESERVE,
        hpFraction: hpFrac(),
        lootStacksIntoPack: lootStacksIntoPack(drop?.name ?? null)
    });
    return { action, drop };
}
function keepNames(): string[] {
    const extra = gearToKeep(gearCandidates(WEAPON, SHIELD, TRACKED_GEAR), n => Equipment.contains(n));
    if (TELE_ESCAPE) {
        extra.push(...VARROCK_TELE_RUNES.map(r => r.rune));
    }
    if (TARGET === 'Red dragon') extra.push(WEB_SLASH_KNIFE_NAME);
    extra.push(...potionDoseNames());
    if (cannon) extra.push(cannonAmmo, ...cannonParts);
    return combatKeepNames({ food: FOOD_NAME, style: STYLE, spell: SPELL, extra });
}

/** Shared by the Eat task and slot-freeing so both respect the swing. */
const attackClock = new AttackClock();

function eatOnce(bot: WildernessDragonHunt, confirm: 'heal' | 'bite' = 'heal'): Promise<boolean> {
    const food = Inventory.items().find(i => isEdibleFood(i, FOOD_NAME));
    return eatSelectedFood(bot, food, confirm);
}

async function walkBackToField(bot: WildernessDragonHunt): Promise<void> {
    const previous = Sustain.hook;
    const eatWhileWalking = async () => {
        if (!EventSignal.pending() && !Bank.isOpen() && needEat()) await eatOnce(bot, 'bite');
    };
    Sustain.set(eatWhileWalking);
    try {
        await walkToDragonField(ANCHOR, TARGET, m => bot.log(`  ${m}`));
    } finally {
        if (Sustain.hook === eatWhileWalking) Sustain.set(previous);
    }
}

/**
 * Trade a food slot for a loot slot rather than walking to Edgeville. Eat while
 * the heal still counts, drop at full hp. Returns true when a slot came free.
 */
async function freeSlotForLoot(bot: WildernessDragonHunt): Promise<boolean> {
    const { action, drop } = slotDecision();
    const want = drop?.name ?? 'loot';
    bot.vlogChange('slot', `slot check: pack ${Inventory.used()} used / ${Inventory.free()} free, ${FOOD_NAME} x${foodCount()} (reserve ${FOOD_RESERVE}), hp ${Math.round(hpFrac() * 100)}%, ground '${want}' -> ${action}`);
    if (action === 'none') {
        return false;
    }

    if (action === 'eat') {
        bot.log(`pack full — eating ${FOOD_NAME} to make room for ${want}`);
        if (!(await eatOnce(bot))) {
            return false;
        }
        bot.countSlotFreed();
        return true;
    }

    const food = Inventory.items().find(i => isEdibleFood(i, FOOD_NAME));
    if (!food) {
        return false;
    }
    bot.setStatus(`dropping ${food.name} for pack space`);
    bot.log(`pack full at full hp — dropping ${food.name} to make room for ${want}`);
    const before = Inventory.used();
    await food.interact('Drop');
    if (await Execution.delayUntil(() => Inventory.used() < before, 3000)) {
        bot.countSlotFreed();
        return true;
    }
    bot.log(`dropping ${food.name} did not free a slot`);
    return false;
}

async function dropVial(bot: WildernessDragonHunt): Promise<boolean> {
    const vial = Inventory.first(EMPTY_VIAL);
    if (!vial) {
        return false;
    }
    bot.setStatus(`dropping an empty ${EMPTY_VIAL}`);
    const before = Inventory.used();
    if (!(await vial.interact('Drop'))) {
        return false;
    }
    return Execution.delayUntilTicks(() => Inventory.used() < before, 3);
}

// Why: the sip is gated on the fight loop rather than on standing in the field, because a dose drunk on the walk from Edgeville has half decayed before the first dragon is engaged.
// Why: one op lands per tick, so the vial and the dose take turns and true means the tick was spent.

/** Drop a drained vial, or drink the one dose that is due, from inside a fight. */
async function sipUpkeep(bot: WildernessDragonHunt): Promise<boolean> {
    if (POTIONS.length === 0 || swingStartedThisTick()) {
        return false;
    }
    if (await dropVial(bot)) {
        return true;
    }
    const plan = potionToSip({
        plans: POTIONS,
        held: potionsHeld,
        levels: skill => ({ base: Skills.level(skill), effective: Skills.effective(skill) })
    });
    if (plan === null) {
        return false;
    }
    const dose = plan.potion.doses.map(name => Inventory.first(name)).find(item => item !== null);
    if (!dose) {
        return false;
    }
    const skill = plan.potion.skill;
    const name = dose.name ?? plan.flask;
    const before = Skills.effective(skill);
    bot.setStatus(`drinking ${name}`);
    if (!(await dose.interact('Drink'))) {
        return false;
    }
    if (!(await Execution.delayUntilTicks(() => Skills.effective(skill) > before, 3))) {
        bot.vlog(`${name} did not take — ${skill} stayed at ${before}`);
        return false;
    }
    bot.countSip();
    bot.log(`drank ${name} — ${skill} ${before} -> ${Skills.effective(skill)}`);
    return true;
}

async function lootOnce(bot: WildernessDragonHunt): Promise<boolean> {
    const drop = findLoot();
    if (!drop) {
        return false;
    }
    bot.setStatus(`looting ${drop.name}`);
    const before = Inventory.used();
    await drop.interact('Take');
    if (await Execution.delayUntil(() => Inventory.used() > before, 4000)) {
        bot.countLoot(drop.name ?? undefined);
        bot.log(`looted ${drop.name}`);
        return true;
    }
    return false;
}

async function castVarrockTele(_bot: WildernessDragonHunt): Promise<boolean> {
    const before = Game.tile();
    if (!(await Game.teleport('Varrock'))) {
        return false;
    }
    return Execution.delayUntil(() => {
        const t = Game.tile();
        return t !== null && before !== null && Tile.from(t).distanceTo(Tile.from(before)) > 40;
    }, 4000);
}

class Eat implements Task {
    constructor(private bot: WildernessDragonHunt) {}
    validate(): boolean {
        return needEat();
    }

    // Why: eating spends the tick it lands on, so a meal on the swing costs an attack.
    // Why: low enough health makes waiting the greater risk.

    /** Holds one tick and takes the meal in the swing cooldown. */
    async execute(): Promise<void> {
        attackClock.observe(reader.selfAnim(), BotHost.tickCount);
        const hold = Game.inCombat() && shouldHoldEat({
            attackedThisTick: attackClock.attackedThisTick(BotHost.tickCount),
            hpFraction: hpFrac(),
            urgentAt: URGENT_HP_FRACTION
        });
        if (hold) {
            await Execution.delayTicks(1);
        }
        await eatOnce(this.bot);
    }
}

class GearEquip implements Task {
    private fails = 0;
    constructor(private bot: WildernessDragonHunt) {}
    private need(name: string): boolean {
        return name !== '' && !Equipment.contains(name) && Inventory.first(name) !== null;
    }
    private missing(): string | null {
        return gearCandidates(WEAPON, SHIELD, TRACKED_GEAR).find(n => this.need(n)) ?? null;
    }
    validate(): boolean {
        return !this.bot.clueOwnsEquipment() && this.fails < 5 && this.missing() !== null;
    }
    async execute(): Promise<void> {
        const item = this.missing();
        if (item === null) {
            return;
        }
        this.bot.setStatus(`equipping ${item}`);
        if (await Equipment.equip(item)) {
            this.bot.log(`equipped ${item}`);
            this.fails = 0;
        } else {
            this.fails++;
        }
    }
}

class SetAttackStyle implements Task {
    private fails = 0;
    private retryAt = 0;
    constructor(private bot: WildernessDragonHunt) {}
    private style(): MeleeCombatStyle {
        return dragonMeleeStyle(MELEE_STYLE, Equipment.contains('Dragon longsword') ? 'Dragon longsword' : null, [TARGET]);
    }
    validate(): boolean {
        return STYLE === 'melee' && !Game.hasCombatStyle(this.style()) && Date.now() >= this.retryAt;
    }
    async execute(): Promise<void> {
        this.bot.setStatus('setting combat style');
        Game.setCombatStyle(this.style());
        if (await Execution.delayUntil(() => Game.hasCombatStyle(this.style()), 3000)) {
            this.fails = 0;
        } else if (++this.fails >= ASSERT_BATCH) {
            this.fails = 0;
            this.retryAt = Date.now() + ASSERT_RETRY_MS;
            this.bot.log(`could not set the melee attack style — retrying in ${ASSERT_RETRY_MS / 1000}s`);
        }
    }
}

function atBank(): boolean {
    const here = Game.tile();
    return here !== null && BANK_TILE.distanceTo(here) <= AT_BANK_RADIUS;
}

const DEFENCE_PRAYERS = ['Steel Skin', 'Rock Skin', 'Thick Skin'];
const MELEE_PRAYERS = [
    ['Ultimate Strength', 'Superhuman Strength', 'Burst of Strength'],
    ['Incredible Reflexes', 'Improved Reflexes', 'Clarity of Thought']
];

function attackingPlayer() {
    const here = Game.tile();
    if (!here || !wildernessLevelAt(here) || !Game.inCombat()) return undefined;
    const self = reader.selfSlot();
    const opponent = reader.selfFaceEntity() - 32768;
    if (self < 0 || opponent < 0 || opponent === self) return undefined;
    return reader.players().find(p => p.index === opponent && p.faceEntity === 32768 + self
        && p.tile.level === here.level && p.distance <= 10 && wildernessLevelAt(p.tile) > 0);
}

class FightPlayer implements Task {
    private enabled = new Set<string>();
    private lastTarget = '';
    private nextAttack = 0;
    constructor(private bot: WildernessDragonHunt) {}

    validate(): boolean {
        if (attackingPlayer() && dragonShieldWorn() && (hasFood() || hpFrac() >= PANIC_HP)) return true;
        return !underAttack() && (this.enabled.size > 0 || this.lastTarget !== '');
    }

    private async activate(name: string): Promise<void> {
        if (!Prayer.active(name) && Prayer.available(name) && await Prayer.set(name, true)) this.enabled.add(name);
    }

    async standDown(): Promise<void> {
        this.lastTarget = '';
        for (const name of this.enabled) {
            if (!Prayer.active(name) || await Prayer.set(name, false)) this.enabled.delete(name);
        }
    }

    async execute(): Promise<void> {
        const foe = attackingPlayer();
        if (!foe) { await this.standDown(); return; }
        if (!dragonShieldWorn()) return;
        this.bot.setStatus(`fighting back against ${foe.name ?? 'player'}`);
        await this.activate(PROTECT_FROM_MELEE);
        if (needEat()) {
            await eatOnce(this.bot);
            return;
        }
        const current = attackingPlayer();
        if (!current || current.index !== foe.index || current.name !== foe.name || !dragonShieldWorn()) return;
        const key = `${foe.index}:${foe.name}`;
        if (key !== this.lastTarget || Game.tick() >= this.nextAttack) {
            Input.interactPlayer(foe.index, 2);
            this.lastTarget = key;
            this.nextAttack = Game.tick() + 5;
        }
        const groups = STYLE === 'melee' ? [...MELEE_PRAYERS, DEFENCE_PRAYERS] : [DEFENCE_PRAYERS];
        for (const group of groups) {
            const best = group.find(name => Prayer.available(name));
            if (best && !Prayer.active(best)) {
                await this.activate(best);
                break;
            }
        }
    }
}

class Escape implements Task {
    constructor(private bot: WildernessDragonHunt) {}
    private exposed(): boolean {
        const here = Game.tile();
        return TARGET === 'Red dragon' && here !== null && inField(Tile.from(here)) && !dragonShieldWorn();
    }
    validate(): boolean {
        return this.exposed() || escapeNeeded({ threat: underAttack(), hpFraction: hpFrac(), panicHp: PANIC_HP, hasFood: hasFood(), atBank: atBank() });
    }
    async execute(): Promise<void> {
        const threat = underAttack();
        const exposed = this.exposed();
        if (threat) this.bot.holdReturn(RETURN_HOLD_MS);
        if (exposed && Inventory.countById(DS_ID.SHIELD) > 0) {
            await Equipment.equipById(DS_ID.SHIELD);
            if (dragonShieldWorn()) return;
        }
        const reason = threat ? 'under attack' : exposed ? 'no equipped Dragonfire shield' : 'low hp';
        if (TELE_ESCAPE && hasVarrockRunes()) {
            const me = Game.tile();
            if (me && me.z > TELE_SAFE_Z) {
                this.bot.setStatus('escaping — running south to teleport range');
                this.bot.log(`escaping (${reason}) — running to <=lvl20`);
                await Traversal.walkResilient(new Tile(ANCHOR.x, TELE_SAFE_Z - 5, 0), { radius: 4, attempts: 3, timeoutMs: 60_000, policy: huntRoutePolicy(), log: m => this.bot.log(`  ${m}`) });
                return;
            }
            this.bot.setStatus('escaping — Varrock teleport');
            if (await castVarrockTele(this.bot)) {
                this.bot.log('teleported to Varrock');
                return;
            }
            this.bot.log('Varrock teleport did not fire — fleeing on foot');
        }
        this.bot.setStatus('escaping — fleeing to the bank');
        this.bot.log(`escaping (${reason}) — fleeing to ${BANK_TILE}`);
        await Traversal.walkResilient(BANK_TILE, { radius: 3, attempts: 6, timeoutMs: 240_000, policy: huntRoutePolicy(), log: m => this.bot.log(`  ${m}`) });
    }
}

class BankRun implements Task {
    constructor(private bot: WildernessDragonHunt) {}
    validate(): boolean {
        if (underAttack()) {
            return false;
        }
        if (needsResupply(this.bot)) {
            return true;
        }
        const foreign = foreignKit();
        if (foreign.length > 0) {
            this.bot.vlog(`holding trail leftovers [${foreign.join(', ')}] — banking to restock the grind kit`);
            return true;
        }
        return packForcesBank(Inventory.isFull(), foodCount(), FOOD_RESERVE);
    }
    async execute(): Promise<void> {
        if (EventSignal.pending()) {
            return;
        }
        this.bot.setStatus('banking — restocking');
        this.bot.log(`banking (food ${foodCount()}${STYLE === 'mage' ? `, casts ${castsLeft()}` : ''})`);
        await bankRoutine(this.bot);
    }
}

function huntRoutePolicy() {
    return TARGET === 'Red dragon' ? RED_DRAGON_ROUTE : undefined;
}

async function prepareShield(bot: WildernessDragonHunt): Promise<boolean> {
    if (dragonShieldWorn()) return true;
    const log = (message: string) => bot.log(message);
    if (!await Bank.waitReady() || !await Bank.backpackReady(undefined, log)) return false;
    let spare;
    if (!Inventory.countById(DS_ID.SHIELD)) {
        if (!Bank.countById(DS_ID.SHIELD)) {
            return await replaceMissingDragonShield(BANK_TILE, FOOD_NAME, log, reason => bot.requestFinish(reason)) && dragonShieldWorn();
        }
        if (Inventory.isFull()) {
            spare = Inventory.items().find(i => isEdibleFood(i, FOOD_NAME)) ?? Inventory.items()[0];
            if (!spare || !await Bank.depositXById(spare.id, spare.count)) return false;
        }
        await Bank.setNoteMode(false);
        if (!await Bank.withdrawXById(DS_ID.SHIELD, 1)) {
            bot.log('Dragonfire shield withdrawal unconfirmed. Retrying at the bank.');
            return false;
        }
    }
    if (!await Equipment.equipById(DS_ID.SHIELD) || !dragonShieldWorn()) {
        bot.requestFinish('Could not equip the Dragonfire shield. Stopping at the bank.');
        return false;
    }
    if (!await Bank.openNearest('Bank booth', 'Use-quickly', log) || !await Bank.waitReady()) return false;
    if (spare && !isEdibleFood(spare, FOOD_NAME) && !await Bank.withdrawXById(spare.id, spare.count)) {
        bot.requestFinish(`Could not repack ${spare.name} after equipping the Dragonfire shield.`);
        return false;
    }
    return true;
}

async function bankRoutine(bot: WildernessDragonHunt): Promise<void> {
    if (TELE_ESCAPE && !atBank()) await BankTeleport.cast('Varrock', message => bot.log(message), true);
    if (!(await Traversal.walkResilient(BANK_TILE, { radius: 3, attempts: 6, timeoutMs: 300_000, policy: huntRoutePolicy(), log: m => bot.log(`  ${m}`) }))) {
        bot.log('walk to the bank failed — will retry');
        return;
    }
    if (!(await Bank.openNearest('Bank booth', 'Use-quickly', m => bot.log(`  ${m}`)))) {
        bot.log('could not open the bank — will retry');
        return;
    }
    const deposit = depositAllExcept(keepNames());
    const notes = new Set(Inventory.items().filter(i => i.noted).map(i => i.id));
    await Bank.depositAllMatching((name, id) => notes.has(id) || deposit(name), m => bot.log(`  ${m}`));

    if (!await prepareShield(bot)) return;
    if (TARGET === 'Red dragon' && !await bot.prepareRedArmour()) return;
    await pickBankFood(bot);
    if (cannon) {
        try {
            if (28 - Inventory.used() < cannon.partsNeeded().filter(part => !Inventory.contains(part)).length + Number(!Inventory.count(cannonAmmo))) await Bank.depositInventory();
            if (!await cannon.stock(ballTarget, withdrawTo)) return;
        } catch (error) {
            bot.requestFinish(String(error));
            return;
        }
    }
    if (TARGET === 'Red dragon' && Bank.count(WEB_SLASH_KNIFE_NAME) > 0) {
        const hasBlade = isSlashWeaponName(WEAPON) && (Equipment.contains(WEAPON) || Inventory.contains(WEAPON) || Bank.count(WEAPON) > 0);
        if (!hasBlade) await withdrawTo(WEB_SLASH_KNIFE_NAME, 1);
    }
    if (cannon) await withdrawStyleSupplies(bot);
    bot.setStatus(`withdrawing ${FOOD_NAME}`);
    await withdrawFood(bot);
    if (foodCount() === 0) {
        bot.log(`WARNING: no '${FOOD_NAME}' in the bank — deposit food to resume eating.`);
    }

    if (!cannon) await withdrawStyleSupplies(bot);

    // Why: eating spends the load withdrawn, so heal first and top the food back up after.
    // Why: walking back on panic hp forces another trip, or a death on the way in.
    if (await eatToFull(bot)) {
        if (await Bank.openNearest('Bank booth', 'Use-quickly', m => bot.log(`  ${m}`))) {
            await pickBankFood(bot);
            await withdrawFood(bot);
        }
    }
    bot.noteBankEmpty(foodCount() === 0);
    if (WEAPON && Inventory.contains(WEAPON) && !Equipment.contains(WEAPON)) await Equipment.equip(WEAPON);
    if (STYLE === 'mage') bot.noteSupplyEmpty(castsLeft() < 1);
    if (!dragonShieldWorn()) await Equipment.equipById(DS_ID.SHIELD);
    if (!dragonShieldWorn()) {
        bot.requestFinish(`Could not equip the ${SHIELD}. Stopping at the bank.`);
        return;
    }
    if (cannon && !hasFood()) {
        bot.requestFinish('Cannon trip needs food and an equipped dragonfire shield.');
        return;
    }
    if (!bot.huntGearReady()) return;
    if (cannon && bot.returnHoldRemaining() > 0) return;
    bot.countBankTrip();
    bot.setStatus('restocked — walking back to the dragons');
    await walkBackToField(bot);
}

/**
 * Heal up before walking back. Returning to the dragons on the hp that forced
 * the trip forces another one, or a death on the way in.
 */
async function eatToFull(bot: WildernessDragonHunt): Promise<boolean> {
    if (hpFrac() >= 1 || !hasFood()) {
        return false;
    }
    // The open bank swaps the backpack for its deposit view, whose ops are
    // Deposit-*. There is no Eat to click until the modal is shut.
    if (Bank.isOpen()) {
        await Bank.close().catch(() => undefined);
        await Execution.delayUntil(() => !Bank.isOpen(), 3000);
    }
    bot.setStatus('eating back to full before returning');
    bot.log(`healing up before the walk back (${Math.round(hpFrac() * 100)}% hp, ${foodCount()} ${FOOD_NAME})`);
    let ate = false;
    // Eating has a cooldown, so a single failed bite is normal, only give up
    // after several in a row, or the heal stops one lobster in.
    let misses = 0;
    for (let guard = 0; guard < 40 && hpFrac() < 1 && foodCount() > 0 && misses < 3; guard++) {
        if (await eatOnce(bot)) {
            ate = true;
            misses = 0;
        } else {
            misses++;
            await Execution.delayTicks(2);
        }
    }
    bot.log(`healed to ${Math.round(hpFrac() * 100)}% hp (${foodCount()} ${FOOD_NAME} left)`);
    return ate;
}

async function withdrawFood(bot: WildernessDragonHunt): Promise<void> {
    await withdrawHuntFood(FOOD_NAME, FOOD_WITHDRAW);
    bot.vlog(`food after withdrawal: ${foodCount()}/${FOOD_WITHDRAW}`);
}

async function withdrawStyleSupplies(bot: WildernessDragonHunt): Promise<void> {
    if (WEAPON && !Equipment.contains(WEAPON) && !Inventory.contains(WEAPON)) {
        await withdrawTo(WEAPON, 1);
    }
    if (STYLE === 'mage') {
        bot.setStatus('withdrawing runes');
        for (const { rune, count } of runeWithdrawList(SPELL, wieldedNames(), RUNES_WITHDRAW)) {
            if (Inventory.count(rune) < count) {
                const got = await withdrawTo(rune, count);
                bot.log(`withdrew ${got} ${rune}`);
            }
        }
    }
    await withdrawPotions(bot);
    if (TELE_ESCAPE) {
        for (const { rune, count } of VARROCK_TELE_RUNES) {
            const target = count * TELE_STOCK;
            if (Inventory.count(rune) < target) {
                await withdrawTo(rune, target);
            }
        }
        if (!hasVarrockRunes()) {
            bot.log('WARNING: bank is short of Varrock-teleport runes — escape falls back to fleeing on foot.');
        }
    }
}

// Why: flasks are counted across every dose form, so a half-used potion carried back from the last trip is not stocked on top of.

/** Top each planned potion up to its flask count. */
async function withdrawPotions(bot: WildernessDragonHunt): Promise<void> {
    for (const plan of POTIONS) {
        const start = potionsHeld(plan);
        for (let guard = 0; guard < 12 && potionsHeld(plan) < plan.want && !Inventory.isFull(); guard++) {
            const before = potionsHeld(plan);
            const flask = [plan.flask, ...plan.potion.doses].find(name => Bank.count(name) > 0);
            if (!flask) break;
            await Bank.withdraw(flask, 'Withdraw-1');
            if (!(await Execution.delayUntil(() => potionsHeld(plan) > before, 2500))) {
                break;
            }
        }
        const got = potionsHeld(plan) - start;
        if (got > 0) {
            bot.log(`withdrew ${got} super ${plan.potion.skill} flask(s)`);
        } else if (potionsHeld(plan) === 0 && Bank.count(plan.flask) === 0) {
            bot.warnPotionEmpty(plan.flask);
        } else if (potionsHeld(plan) < plan.want) {
            bot.vlog(`short of ${plan.flask}: ${potionsHeld(plan)}/${plan.want} held, pack ${Inventory.used()}/28, bank has ${Bank.count(plan.flask)}`);
        }
    }
}

// Why: a Vial is neither grind kit nor loot, so left in the pack `isGrindForeign` reads it as clue-trail junk and sends the bot to Edgeville every time a flask empties.

/** Catches a vial the fight loop did not, before it can force a bank trip. */
class DropVial implements Task {
    constructor(private bot: WildernessDragonHunt) {}
    validate(): boolean {
        return POTIONS.length > 0 && !underAttack() && Inventory.contains(EMPTY_VIAL);
    }
    async execute(): Promise<void> {
        await dropVial(this.bot);
    }
}

class BuryBones implements Task {
    private fails = 0;
    private retryAt = 0;
    constructor(private bot: WildernessDragonHunt) {}
    validate(): boolean {
        return BURY_BONES && Date.now() >= this.retryAt && Inventory.contains(BONE_NAME);
    }
    async execute(): Promise<void> {
        const bones = Inventory.first(BONE_NAME);
        if (!bones) {
            return;
        }
        this.bot.setStatus(`burying ${BONE_NAME}`);
        const before = Inventory.used();
        if (!(await bones.interact('Bury'))) {
            this.bot.log(`no Bury op on ${BONE_NAME}? ops=[${bones.actions().join(', ')}]`);
            this.noteFail();
            await Execution.delayTicks(2);
            return;
        }
        if (await Execution.delayUntil(() => Inventory.used() < before, 3000)) {
            this.bot.countBurial();
            this.bot.vlog(`buried ${BONE_NAME} (${this.bot.burials()} total)`);
            this.fails = 0;
            return;
        }
        this.noteFail();
    }
    /** Never let a stuck burial starve the trail / bank tasks below it. */
    private noteFail(): void {
        if (++this.fails >= ASSERT_BATCH) {
            this.fails = 0;
            this.retryAt = Date.now() + ASSERT_RETRY_MS;
            this.bot.log(`could not bury ${BONE_NAME} — pausing burial for ${ASSERT_RETRY_MS / 1000}s`);
        }
    }
}

class FreeSlot implements Task {
    constructor(private bot: WildernessDragonHunt) {}
    validate(): boolean {
        return !underAttack() && slotDecision().action !== 'none';
    }
    async execute(): Promise<void> {
        await freeSlotForLoot(this.bot);
    }
}

class LootCorpse implements Task {
    constructor(private bot: WildernessDragonHunt) {}
    validate(): boolean {
        if (underAttack()) {
            return false;
        }
        if (findLoot() === null) {
            return false;
        }
        if (Inventory.isFull()) {
            this.bot.vlogChange('lootskip', 'loot on the ground but the pack is full and no slot could be freed — banking');
            return false;
        }
        return true;
    }
    async execute(): Promise<void> {
        await lootOnce(this.bot);
    }
}

// Why: held off briefly after a threat escape, so it does not walk straight back into the player that caused it.

/** Regains control after a clue trail ends wherever the last step left us. */
class ReturnToField implements Task {
    constructor(private bot: WildernessDragonHunt) {}
    validate(): boolean {
        const here = Game.tile();
        if (!this.bot.huntGearReady() || here === null) return false;
        if (TARGET === 'Red dragon') {
            if (underAttack() || isArrived(here, ANCHOR, FIELD_ARRIVAL_RADIUS, Reachability.arrivalProbe())) return false;
            if (inField(Tile.from(here))) {
                const reds = liveReds();
                const candidates = fieldDragons(reds);
                if (Game.inCombat() && candidates.some(n => n.index === reader.selfFaceEntity())) return false;
                const target = groupedReds() ? candidates[0] : redTarget(here, candidates, reds);
                if (target || (!Inventory.isFull() && findLoot())) return false;
                if (cannon?.needsService() && Reachability.canReach(ANCHOR)) return false;
            }
        } else if (Game.inCombat() || ANCHOR.distanceTo(here) <= FIELD_RADIUS + 6) return false;
        const hold = this.bot.returnHoldRemaining();
        if (hold > 0) {
            this.bot.vlog(`away from the field but holding ${Math.ceil(hold / 1000)}s after an escape`);
            return false;
        }
        return true;
    }
    async execute(): Promise<void> {
        this.bot.setStatus('returning to the dragon field');
        this.bot.log(`returning to the field at ${ANCHOR}`);
        await walkBackToField(this.bot);
    }
}

/** Names the winning task so Verbose can trace control flow, hand-overs included. */
class Traced implements Task {
    constructor(private readonly bot: WildernessDragonHunt, private readonly name: string, private readonly inner: Task) {}
    async validate(): Promise<boolean> {
        const ok = await this.inner.validate();
        if (ok) {
            this.bot.noteTask(this.name);
        }
        return ok;
    }
    execute(): void | Promise<void> {
        return this.inner.execute();
    }
}

class SeparateRedDragons implements Task {
    private until = 0;
    private readonly lastAggro = new Map<number, number>();

    constructor(private bot: WildernessDragonHunt) {}

    validate(reds?: Npc[]): boolean {
        if (TARGET !== 'Red dragon' || cannonKitReady()) return false;
        const now = Date.now();
        reds ??= liveReds();
        for (const n of reds) {
            if (n.targetsMe()) this.lastAggro.set(n.index, now);
        }
        for (const [index, seen] of this.lastAggro) {
            if (now - seen > 1800 || !reds.some(n => n.index === index && !n.targetsAnotherPlayer())) {
                this.lastAggro.delete(index);
            }
        }
        if (this.lastAggro.size > 1) this.until = now + 2400;
        return now < this.until;
    }

    async execute(): Promise<void> {
        const here = Game.tile();
        if (!here || this.lastAggro.size < 2) return;
        this.bot.setStatus('moving away from multiple red dragons');
        const tile = redRetreatTile(here, liveReds());
        if (tile && await DirectNavigator.walk(tile)) return;
        await Traversal.walkTo(BANK_TILE, { radius: 3, timeoutMs: 8000, policy: RED_DRAGON_ROUTE });
    }
}

class Fight implements Task {
    private targetIdx: number | null = null;
    constructor(private bot: WildernessDragonHunt, private retreat: SeparateRedDragons) {}
    validate(): boolean {
        const here = Game.tile();
        if (TARGET === 'Red dragon' && (!here || !inField(Tile.from(here)))) return false;
        return this.bot.huntGearReady() && !underAttack() && hpFrac() >= PANIC_HP && fieldDragons().length > 0;
    }
    async execute(): Promise<void> {
        this.bot.setStatus(`fighting ${TARGET.toLowerCase()}s`);
        const deadline = performance.now() + 120_000;
        while (performance.now() < deadline) {
            if (EventSignal.pending() || this.bot.died || ChatDialog.canContinue() || underAttack()) {
                return;
            }
            // Hand back to the loop so BankRun can restock, this inner cycle
            // owns the bot for up to two minutes, long enough to die foodless.
            if (needsResupply(this.bot)) {
                this.bot.vlog('out of supplies mid-fight — yielding to the bank run');
                return;
            }
            if (needEat()) {
                await eatOnce(this.bot);
                continue;
            }
            if (hpFrac() < PANIC_HP) {
                return;
            }
            const reds = TARGET === 'Red dragon' ? liveReds() : undefined;
            if (cannon?.needsService()) return;
            if (this.retreat.validate(reds)) {
                this.targetIdx = null;
                return;
            }
            const dragons = fieldDragons(reds);
            if (this.targetIdx !== null && !(reds ?? dragons).some(d => d.index === this.targetIdx)) {
                this.bot.countKill();
                this.bot.log(`${TARGET} down — ${this.bot.kills()} kills`);
                this.targetIdx = null;
            }
            const here = reds ? Game.tile() : null;
            if (reds && (!here || !inField(Tile.from(here)))) return;
            if (findLoot() !== null) {
                // Inline, not a sibling task, a 600ms task hop per item loses drops.
                if (Inventory.isFull() && (await freeSlotForLoot(this.bot))) {
                    continue;
                }
                if (!Inventory.isFull()) {
                    await lootOnce(this.bot);
                    continue;
                }
            }
            // Why: this cycle owns the bot for the kill, so a sibling SpecialAttack task above Fight never runs during combat.
            if (USE_SPECIAL && !Special.armed() && Special.ready(WEAPON) && Equipment.contains(WEAPON)) {
                if (await Special.arm()) {
                    this.bot.countSpecial();
                    this.bot.vlog(`special armed (${Special.energy()}/${SA_MAX_ENERGY} energy left)`);
                }
            }
            const facing = reds ? reader.selfFaceEntity() : -1;
            if (Game.inCombat() && (!reds || dragons.some(n => n.index === facing))) {
                if (reds) this.targetIdx = facing;
                // Why: the dose goes first because it is due once every few minutes while a bone waits without cost, and reaching this branch is itself the "only sip while fighting a dragon" gate.
                if (await sipUpkeep(this.bot)) {
                    await Execution.delayTicks(1);
                    continue;
                }
                // Why: burying costs a tick like eating, so spend it in the swing cooldown rather than on the swing.
                // Why: inline, not a sibling task. A sibling only runs when Fight yields, which spaces burials out.
                if (BURY_BONES && (await buryOneInFight(BONE_NAME))) {
                    this.bot.countBurial();
                    this.bot.vlog(`buried ${BONE_NAME} (${this.bot.burials()} total)`);
                }
                await Execution.delayTicks(1);
                continue;
            }
            const dragon = reds && !groupedReds()
                ? here && redTarget(here, dragons, reds)
                : dragons.sort((a, b) => a.distance() - b.distance())[0];
            if (!dragon || !dragonShieldWorn()) {
                return;
            }
            this.bot.vlog(`attacking ${TARGET.toLowerCase()} #${dragon.index} at ${dragon.distance()} tiles`);
            if (!(await dragon.interact('Attack'))) return;
            this.targetIdx = dragon.index;
            if (reds) {
                await Execution.delayUntil(() => (Game.inCombat() && reader.selfFaceEntity() === dragon.index)
                    || underAttack() || EventSignal.pending() || !liveReds().some(n => n.index === dragon.index), 2400);
            } else {
                await Execution.delayUntil(() => Game.inCombat() || fieldDragons().length === 0, 4000);
            }
        }
    }
}

export default class WildernessDragonHunt extends TaskBot {
    override loopDelay = 600;

    private status = 'starting';
    private killsTotal = 0;
    private looted = 0;
    private bankTrips = 0;
    private supplyEmpty = false;
    private bankEmpty = false;
    private cluesSolved = 0;
    private slotsFreed = 0;

    private specials = 0;
    private buried = 0;
    private sips = 0;
    private readonly potionWarned = new Set<string>();

    private readonly startedAt = Date.now();

    private xpAtStart = new Map<string, number>();

    /** Items picked up, for the scrollable loot tab. */
    private readonly lootCounts = new Map<string, number>();
    private lastTask = '';
    private readonly lastVlog = new Map<string, string>();
    private holdReturnUntil = 0;
    private solveClue: SolveClue | undefined;
    private armourBankDue = false;
    private supplyRetries = new Map<string, number>();
    private readonly fightPlayer = new FightPlayer(this);

    died = false;

    override async onStart(): Promise<void> {
        await waitForPlayerTile();

        STYLE = this.settings.str('combatStyle', 'melee') as 'melee' | 'mage';
        MELEE_STYLE = parseCombatStyle(this.settings.str('meleeStyle', 'strength'));
        SPELL = this.settings.str('spell', 'Fire Strike');
        WEAPON = STYLE === 'mage' ? this.settings.str('staff', 'Staff of fire') : this.settings.str('weapon', 'Rune scimitar');
        USE_SPECIAL = this.settings.bool('useSpecial', true);
        this.xpAtStart = new Map(GRIND_SKILLS.map(sk => [sk, Skills.xp(sk)]));

        PANIC_HP = this.settings.num('panicHp', 30) / 100;
        RUNES_WITHDRAW = this.settings.num('runesWithdraw', 150);
        FOOD_WITHDRAW = this.settings.num('foodWithdraw', 20);
        this.pickFood();
        LOOT_SET = new Set(configuredLootNames(this.settings.list('loot', DEFAULT_LOOT)));
        BANK_COMMON = this.settings.bool('bankCommonJunk', true);
        TELE_ESCAPE = this.settings.str('escape', 'Flee to bank') === 'Teleport to Varrock';
        TARGET = this.settings.str('target') === 'Red dragon' ? 'Red dragon' : 'Green dragon';
        ANCHOR = TARGET === 'Red dragon' ? RED_ANCHOR : this.settings.tile('anchorTile', DEFAULT_ANCHOR);
        BANK_TILE = this.settings.tile('bankTile', DEFAULT_BANK);
        cannon = null;
        if (TARGET === 'Red dragon' && this.settings.bool('useCannon', false) && dragonArmourTrip.status() === 'home') {
            await Execution.delayUntil(() => Quests.status('Dwarf Cannon') !== 'unknown', 5000);
            if (Quests.status('Dwarf Cannon') !== 'complete') {
                this.requestFinish('Cannon mode requires Dwarf Cannon to show as complete in the quest list.');
                return;
            }
            const url = new URL(globalThis.location.href);
            cannon = new RedCannon(ANCHOR, resolveWorldNumber(url.host, url.searchParams), message => this.log(message));
            ballTarget = Math.max(1, Math.min(10000, Math.floor(this.settings.num('cannonballs', 200))));
            this.log(`Red dragon cannon enabled: ${ballTarget} cannonballs per trip. Leaving deployed parts for decay and reclaim.`);
        }
        FOOD_RESERVE = this.settings.num('foodReserve', 4);
        BURY_BONES = this.settings.bool('buryBones', false);
        SOLVE_CLUES = this.settings.bool('solveClues', true);
        VERBOSE = this.settings.str('logDetail', 'Normal') === 'Verbose';
        // Why: attack and strength boosts do nothing for a spell's damage, so mage runs carry no flasks whatever the panel says.
        POTIONS = STYLE === 'melee' && this.settings.bool('usePotions', true)
            ? plannedPotions(suppliesOf(selectedLoadout(this.settings)))
            : [];
        const redHunt = TARGET === 'Red dragon';
        this.armourBankDue = redHunt && atBank();
        TRACKED_GEAR = Equipment.items().filter(i => i.slot !== 3 && i.slot !== 5
            && !(redHunt && [0, 4, 7].includes(i.slot))).map(i => i.name ?? '').filter(n => n.length > 0);

        this.on('chat.message', e => {
            if (!e.username && e.type === 0) cannon?.message(e.text);
            if (/oh dear.*you are dead/i.test(e.text)) this.died = true;
        });

        this.solveClue = new SolveClue({
            bankWalkPolicy: huntRoutePolicy(),
            preferredBank: here => redHunt && wildernessLevelAt(here) > SPELL_MAX_WILDERNESS
                ? { name: 'red dragon hunting', tile: BANK_TILE } : undefined,
            log: m => this.log(m),
            setStatus: s => {
                if (s === 'clue solved') {
                    this.cluesSolved++;
                }
                this.setStatus(s);
            },
            isFood: n => isFoodItem(n, FOOD_NAME),
            pickFood: target => this.pickFood(target),
            foodName: () => FOOD_NAME,
            foodWithdraw: () => FOOD_WITHDRAW,
            weaponName: () => WEAPON,
            enabled: () => SOLVE_CLUES
        });

        await assertAutoRetaliate(this);

        this.log(`${TARGET} — style ${STYLE} w/ ${WEAPON} + ${SHIELD}${STYLE === 'mage' ? ` (${SPELL})` : ''}, food '${FOOD_NAME}' (reserve ${FOOD_RESERVE}), escape '${TELE_ESCAPE ? 'Varrock tele' : 'flee to bank'}', clues ${SOLVE_CLUES ? 'on' : 'off'}${BURY_BONES ? `, burying ${BONE_NAME}` : ''}, potions ${POTIONS.length > 0 ? POTIONS.map(p => `${p.want}x ${p.flask}`).join(' + ') : 'off'}, field ${ANCHOR}, bank ${BANK_TILE}`);
        this.vlog(`verbose logging on — loot set [${[...LOOT_SET].join(', ')}], common junk ${BANK_COMMON ? 'on' : 'off'}`);

        const traced = (name: string, task: Task): Task => new Traced(this, name, task);
        const retreat = new SeparateRedDragons(this);
        this.add(
            ...(redHunt ? [traced('ArmourMarketTrip', {
                validate: () => dragonArmourTrip.status() !== 'home',
                execute: () => this.resumeArmourTrip()
            })] : []),
            traced('ContinueDialog', new ContinueDialog()),
            traced('DeathRecovery', new DeathRecovery(this, {
                anchor: BANK_TILE,
                walkBack: redHunt ? () => Traversal.walkResilient(BANK_TILE, { radius: 6, policy: RED_DRAGON_ROUTE, log: m => this.log(m) }) : undefined,
                radius: 6,
                onDeath: () => {
                    this.setStatus('died — recovering');
                    this.solveClue?.noteDeath();
                    this.log('died! recovering');
                },
                onRecovered: () => {
                    this.died = false;
                    void assertAutoRetaliate(this);
                }
            })),
            ...(redHunt ? [traced('FightPlayer', this.fightPlayer)] : []),
            traced('Escape', new Escape(this)),
            traced('Eat', new Eat(this)),
            traced('SeparateRedDragons', retreat),
            traced('GearEquip', new GearEquip(this)),
            traced('SetAttackStyle', new SetAttackStyle(this)),
            traced('ArmAutocast', new ArmAutocast(this, {
                enabled: () => STYLE === 'mage',
                castsLeft,
                spell: () => SPELL,
                staff: () => WEAPON,
                warning: () => `WARNING: could not arm autocast for '${SPELL}' — retrying in ${ASSERT_RETRY_MS / 1000}s.`
            })),
            traced('DropVial', new DropVial(this)),
            // Above SolveClue: a trail's bank prep would otherwise deposit the
            // bones we were told to bury.
            traced('BuryBones', new BuryBones(this)),
            traced('SolveClue', {
                validate: () => this.solveClue!.validate(),
                execute: async () => {
                    if (redHunt) this.armourBankDue = true;
                    await this.solveClue!.execute();
                }
            }),
            traced('FreeSlot', new FreeSlot(this)),
            traced('BankRun', new BankRun(this)),
            ...(redHunt ? [traced('ReturnToField', new ReturnToField(this))] : []),
            traced('ServiceCannon', {
                validate: () => !!cannon?.needsService() && this.huntGearReady() && !underAttack() && !needEat() && hpFrac() >= PANIC_HP,
                execute: async () => {
                    this.setStatus('tending the red dragon cannon');
                    try { if (cannon?.due()) await cannon.service(); }
                    catch (error) { this.requestFinish(String(error)); }
                }
            }),
            traced('LootCorpse', new LootCorpse(this)),
            traced('Fight', new Fight(this, retreat)),
            ...(!redHunt ? [traced('ReturnToField', new ReturnToField(this))] : [])
        );
    }

    override onStop(): void {
        void this.fightPlayer.standDown();
    }

    clueOwnsEquipment(): boolean {
        return this.solveClue?.ownsEquipment() ?? false;
    }

    huntGearReady(): boolean {
        if (!dragonShieldWorn()) return false;
        if (TARGET !== 'Red dragon') return true;
        return !this.armourBankDue && wearingHuntArmour();
    }

    private async buyHuntSupplies(groups: RedArmourGroup[], supplies: HuntSupply[], away: boolean): Promise<void> {
        this.setStatus('buying red dragon supplies at Seers Market');
        const log = (message: string) => this.log(message);
        const result = groups.length ? await shopRedArmour(groups.map(group => group.candidates), log) : { status: 'ready' } as const;
        if (result.status === 'ready') {
            for (const supply of supplies) {
                const purchase = await shopHuntSupply(supply, log);
                if (purchase.status === 'failed') log(`${supply.name}: ${purchase.reason}`);
            }
        }
        this.armourBankDue = true;
        const failure = result.status === 'failed' ? result.reason : undefined;
        if (failure) this.log(failure);
        if (away) {
            if (!dragonArmourTrip.returnHome(result.status === 'ready', failure)) this.requestFinish('Could not return to the original world after armour shopping.');
        } else if (failure) {
            this.requestFinish(failure);
        }
    }

    private async resumeArmourTrip(): Promise<void> {
        const phase = dragonArmourTrip.status();
        if (phase === 'shopping') {
            await this.buyHuntSupplies(await huntArmourChoices(), this.huntSupplies(), true);
        } else if (phase === 'return-pending') {
            this.setStatus('returning to the original world after armour shopping');
            if (!dragonArmourTrip.returnHome(false)) this.requestFinish('Could not resume the return to the original world after armour shopping.');
        } else if (phase === 'failed') {
            const reason = dragonArmourTrip.failureReason() ?? 'Could not complete the World 1 armour trip.';
            dragonArmourTrip.clearFailure();
            this.requestFinish(reason);
        }
    }

    private huntSupplies(): HuntSupply[] {
        const food = this.settings.str('food', BEST_FOOD).trim();
        const sharks = food === BEST_FOOD || FOOD_NAME.toLowerCase() === 'shark' ? FOOD_WITHDRAW : 0;
        return redHuntSupplies(POTIONS, sharks, STYLE === 'melee' ? WEAPON : '');
    }

    private async suppliesToShop(log: (message: string) => void): Promise<HuntSupply[]> {
        const store = desktopStorage ?? globalThis.localStorage;
        const name = Game.myName()?.toLowerCase();
        const missing: HuntSupply[] = [];
        for (const supply of this.huntSupplies()) {
            const key = `rs2b0t:red-supply-shopping:${name}:${supply.name}`;
            const retryAt = (name && Number(store?.getItem(key))) || this.supplyRetries.get(key) || 0;
            try {
                if (await supply.stocked()) {
                    if (retryAt) {
                        this.supplyRetries.delete(key);
                        if (name) store?.removeItem(key);
                    }
                    continue;
                }
            } catch (error) {
                if (error instanceof ScriptAborted) throw error;
                log(String(error));
                continue;
            }
            if (Date.now() < retryAt) continue;
            const next = Date.now() + 30 * 60_000;
            this.supplyRetries.set(key, next);
            if (name) store?.setItem(key, String(next));
            missing.push(supply);
        }
        return missing;
    }

    async prepareRedArmour(): Promise<boolean> {
        this.armourBankDue = true;
        const log = (m: string) => this.log(m);
        const result = await prepareHuntArmour(FOOD_NAME, log);
        if (result.status === 'failed') {
            if (result.reason) this.requestFinish(result.reason);
            return false;
        }
        if (result.status === 'ready' && result.changed) await Bank.depositAllMatching(depositAllExcept(keepNames()), log);
        const supplies = await this.suppliesToShop(log);
        if (result.status === 'missing' || supplies.length) {
            const world = dragonArmourTrip.world();
            if (world === 1) {
                await this.buyHuntSupplies(result.status === 'missing' ? result.groups : [], supplies, false);
                return false;
            }
            if (world && dragonArmourTrip.visit()) return false;
            if (result.status === 'missing') {
                this.requestFinish('Could not switch to World 1 to buy the missing red dragon armour.');
                return false;
            }
            log('Could not visit World 1 for red dragon supplies. Continuing the hunt.');
        }
        this.armourBankDue = false;
        return true;
    }

    foodName(): string {
        return FOOD_NAME;
    }

    pickFood(target = FOOD_WITHDRAW): void {
        FOOD_NAME = huntFood(this.settings, 'Lobster', target);
    }

    override recoveryAnchor(): Tile | null {
        return BANK_TILE;
    }
    override grindTargets(): string[] {
        return [TARGET.toLowerCase()];
    }

    setStatus(s: string): void {
        this.status = s;
    }
    /** Suppressed unless logDetail is Verbose, so the log ring keeps what matters. */
    vlog(msg: string): void {
        if (VERBOSE) {
            this.log(msg);
        }
    }
    /** Verbose, but only when the message changes, hot loops repeat. */
    vlogChange(key: string, msg: string): void {
        if (this.lastVlog.get(key) === msg) {
            return;
        }
        this.lastVlog.set(key, msg);
        this.vlog(msg);
    }
    noteTask(name: string): void {
        if (name !== this.lastTask) {
            this.lastTask = name;
            this.vlog(`-> ${name}`);
        }
    }
    holdReturn(ms: number): void {
        this.holdReturnUntil = Date.now() + ms;
    }
    returnHoldRemaining(): number {
        return Math.max(0, this.holdReturnUntil - Date.now());
    }
    countSlotFreed(): void {
        this.slotsFreed++;
    }
    countBurial(): void {
        this.buried++;
    }
    burials(): number {
        return this.buried;
    }
    countKill(): void {
        this.killsTotal++;
    }
    kills(): number {
        return this.killsTotal;
    }
    countSpecial(): void {
        this.specials++;
    }
    countSip(): void {
        this.sips++;
    }
    /** Once per flask: the grind carries on unboosted rather than stopping. */
    warnPotionEmpty(flask: string): void {
        if (this.potionWarned.has(flask)) {
            return;
        }
        this.potionWarned.add(flask);
        this.log(`WARNING: no '${flask}' in the bank — fighting unboosted. Deposit some, or turn the potion setting off.`);
    }
    countLoot(name?: string): void {
        this.looted++;
        if (name) {
            this.lootCounts.set(name, (this.lootCounts.get(name) ?? 0) + 1);
        }
    }
    countBankTrip(): void {
        this.bankTrips++;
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

    override onPaint(ctx: CanvasRenderingContext2D): void {
        const p = Paint.begin(ctx, { dock: 'chatbox', accent: '#6fbf73' });
        p.title(`${TARGET} — ${this.status}`);

        // Why: a trail can walk most of the map, so leg and travel detail is the only sign it is progressing.
        // Why: ClueSolver paints the same block, so the two stay in sync.
        const mins = (Date.now() - this.startedAt) / 60_000;
        const names = ['Grind', 'Melee', 'Support', 'Loot'];
        if (SOLVE_CLUES) {
            names.push('Clue');
        }
        const tab = p.tabs('gd', names);

        if (tab === 'Grind') {
            const kph = mins > 0.5 ? Math.round((this.killsTotal / mins) * 60) : 0;
            p.row(`Runtime: ${fmtDuration(mins)}`, `Kills: ${this.killsTotal}`, `Kills/hr: ${mins > 0.5 ? kph : '—'}`);
            p.row(`Style: ${STYLE}`, `${FOOD_NAME}: ${foodCount()}`, `Trips: ${this.bankTrips}`);
            p.row(`Shield: ${dragonShieldWorn() ? 'on' : 'OFF!'}`, `Spec: ${USE_SPECIAL ? `${Math.round(Special.energy() / 10)}% (${this.specials})` : 'off'}`, `Freed: ${this.slotsFreed}`);
            if (POTIONS.length > 0) {
                const boost = (plan: PotionPlan): string => {
                    const sk = plan.potion.skill;
                    return `${plan.potion.short} +${Math.max(0, Skills.effective(sk) - Skills.level(sk))} (${potionsHeld(plan)})`;
                };
                p.row(...POTIONS.map(boost), `Sips: ${this.sips}`);
            }
            p.bar('HP', hpFrac());
        } else if (tab === 'Melee' || tab === 'Support') {
            // Prayer is always shown on Support even at zero gain: seeing it sit
            // still is the point when bone burying is meant to be running.
            const always = new Set(['hitpoints', 'prayer']);
            const shown = (tab === 'Melee' ? MELEE_SKILLS : SUPPORT_SKILLS).filter(
                sk => always.has(sk) || Skills.xp(sk) - (this.xpAtStart.get(sk) ?? Skills.xp(sk)) > 0
            );
            if (shown.length === 0) {
                p.text('no experience yet', '#8a919a');
            }
            for (const sk of shown) {
                const gained = Skills.xp(sk) - (this.xpAtStart.get(sk) ?? Skills.xp(sk));
                const prog = levelProgress(Skills.level(sk), Skills.xp(sk));
                const rate = mins > 0.5 ? (gained / mins) * 60 : 0;
                const eta = etaHours(prog.remaining, rate);
                p.bar(`${paintSkillShort(sk)} ${prog.level}`, prog.fraction);
                p.row(`${fmtXpHr(gained, mins)}/hr`, `${prog.remaining.toLocaleString()} to go`, eta === null ? 'eta —' : `eta ${fmtDuration(eta * 60)}`);
            }
        } else if (tab === 'Loot') {
            const hides = this.lootCounts.get(HIDE_NAME) ?? 0;
            p.row(`Looted: ${this.looted}`, `Hides: ${hides}`, `Hides/hr: ${mins > 0.5 ? Math.round((hides / mins) * 60) : '—'}`);
            const rows = [...this.lootCounts.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([name, n]) => `${String(n).padStart(4)}  ${name}`);
            p.list('gdloot', rows, 6);
        } else {
            p.row(`Solved: ${this.cluesSolved}`, `Status: ${this.solveClue?.clueStatus() ?? 'idle'}`);
            paintClueProgress(p, 'no clue in progress — grinding');
        }
        p.gap();
        ScriptRunner.paintControls(p);
        p.end();
    }
}

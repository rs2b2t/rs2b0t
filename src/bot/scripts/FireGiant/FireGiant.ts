import { configuredLootNames } from '../../api/bank/bankRules.js';
import { RANGED_WEAPONS, rangeLoadoutOf } from '../../api/combat/ranged.js';
import { CUSTOM_RANGED_SETTINGS, rangedItem } from '../../api/combat/rangedSettings.js';
import { TaskBot, type Task } from '../../api/bot/Bot.js';
import { EventSignal } from '../../api/execution/EventSignal.js';
import { Execution } from '../../api/execution/Execution.js';
import { buryOneInFight } from '../../api/combat/fightUpkeep.js';
import { Special } from '../../api/combat/Special.js';
import { Game, waitForPlayerTile } from '../../api/game/Game.js';
import Tile from '../../geometry/Tile.js';
import { ContinueDialog } from '../../api/tasks/ContinueDialog.js';
import { withdrawTo } from '../../api/bank/withdrawTo.js';
import { Bank } from '../../api/bank/Bank.js';
import { ChatDialog } from '../../api/ui/dialogue/ChatDialog.js';
import { Equipment } from '../../api/equipment/Equipment.js';
import { Inventory } from '../../api/inventory/Inventory.js';
import { Skills } from '../../api/skills/Skills.js';
import { Paint } from '../../paint/Paint.js';
import { fmtDuration } from '../../paint/paintLogic.js';
import { COMBAT_STYLE_OPTIONS, RANGE_STYLE_OPTIONS, parseCombatStyle, parseRangeStyle, type MeleeCombatStyle } from '../../api/combat/CombatStyle.js';
import { Autocast } from '../../api/magic/Autocast.js';
import { ArmAutocast } from '../../api/tasks/ArmAutocast.js';
import { castsAvailable, runeWithdrawList } from '../../api/combat/CombatStyleLogic.js';
import { SPELL_DB } from '../../data/spelldb.js';
import { DROP_DB } from '../../data/dropdb.js';
import { STAFFS } from '../../api/combat/equipment.js';
import { foodCount as foodCountIn, isEdibleFood } from '../../api/combat/food.js';
import { eatSelectedFood, shouldEatNow } from '../../api/combat/eating.js';
import { combatKeepNames } from '../../api/combat/keepList.js';
import { depositAllExcept, matchesCommonBankLoot } from '../../api/bank/Banking.js';
import { GroundItems, type GroundItem } from '../../api/grounditems/GroundItems.js';
import { Npcs, type Npc } from '../../api/npcs/Npcs.js';
import { findSceneTarget } from '../../api/walking/Reach.js';
import { Traversal } from '../../api/walking/Traversal.js';
import { DirectNavigator } from '../../event/webwalk/DirectNavigator.js';
import { ScriptRunner } from '../../runtime/ScriptRunner.js';
import type { SettingsSchema } from '../../runtime/Settings.js';
import { reader } from '../../adapter/ClientAdapter.js';
import { Quests } from '../../api/ui/questlog/Quests.js';
import { Locs } from '../../api/locs/Locs.js';
import {
    AMULET, BARREL_BANK, BARREL_EXIT, BARREL_LOC, BARREL_OP, DEFAULT_MELEE_TILE, DEFAULT_SAFESPOT, DEFAULT_SAFESPOT_FALLBACK, DUNGEON_MIN_Z, EXIT_DOOR, EXIT_DOOR_LOC, EXIT_OPTIONS, ESCAPE_TELES,
    LEDGE_DOOR, LEDGE_LOC, LEDGE_OP, legFor, RAFT_LOC, RAFT_OP, RAFT_STAND,
    attackRangeFor, lootWaitMs, mustResupply, packForcesBank, pickOrder, ROCK_LOC, sameRoom, takenByAnother, ROPE, ROPE_THROW_STAND, TREE_LOC, TREE_STAND, type EscapeTele
} from './FireGiantLogic.js';
import { scriptFood } from '../../api/loadout/loadoutPlan.js';
import { LOADOUT_SETTING } from '../../api/loadout/loadoutSetting.js';

const TARGET = 'Fire giant';
const FIELD_RADIUS = 10;

const BANK_HEAL_TO = 0.9;

const RE_ENGAGE_MS = 4000;
const TAKEN_SKIP_MS = 15_000;
const EMPTY_SAFESPOT_MS = 3 * 60_000;

const LOOT_BURST_MAX = 8;
const LOOT_SKIP_MS = 30_000;

const ASSERT_BATCH = 5;
const ASSERT_RETRY_MS = 60_000;

const XP_SKILLS = ['attack', 'strength', 'defence', 'hitpoints', 'ranged', 'magic', 'prayer'];

const SHOW_MAGE = { key: 'combatStyle', anyOf: ['mage'] };
const SHOW_RANGE = { key: 'combatStyle', anyOf: ['range'] };
const SHOW_MELEE = { key: 'combatStyle', anyOf: ['melee'] };
const SHOW_SAFESPOT = { key: 'combatStyle', anyOf: ['mage', 'range'] };

const DROPS: string[] = DROP_DB[TARGET] ?? [];
const DEFAULT_LOOT = DROPS;

export const SETTINGS: SettingsSchema = {
    combatStyle: { type: 'string', default: 'melee', options: ['melee', 'mage', 'range'], label: 'Combat style' },
    useSpecial: { type: 'boolean', default: true, label: 'Use special attacks', group: 'Combat', showIf: { key: 'combatStyle', anyOf: ['melee', 'range'] }, help: 'Spend special energy with the equipped weapon. A magic shortbow needs two arrows in the quiver.' },
    meleeStyle: { type: 'string', default: 'strength', options: COMBAT_STYLE_OPTIONS, label: 'Melee style', group: 'Combat', showIf: SHOW_MELEE, help: 'which melee stat to train; re-applied each login since com_mode is not saved' },
    staff: { type: 'string', default: 'Staff of air', options: STAFFS, label: 'Staff', group: 'Combat', showIf: SHOW_MAGE, help: 'wielded staff, withdrawn from bank when missing' },
    spell: { type: 'string', default: 'Wind Strike', options: Object.keys(SPELL_DB), label: 'Autocast spell', group: 'Combat', showIf: SHOW_MAGE },
    runesWithdraw: { type: 'number', default: 150, min: 1, max: 2000, label: 'Casts of runes per bank trip', group: 'Combat', showIf: SHOW_MAGE },
    runeBuffer: { type: 'number', default: 500, min: 0, max: 2000, label: 'Spare runes per type', group: 'Combat', showIf: SHOW_MAGE, help: 'withdrawn on top of the cast budget. Looted runes (fire giants drop chaos) let the trip cast past its planned count and drain whichever rune is scarcest — if that rune is also the escape teleport\'s, the bot cannot leave. Runes stack, so this costs no extra slots' },
    bow: { type: 'string', default: 'Maple shortbow', options: [...RANGED_WEAPONS, 'Other'], label: 'Ranged weapon', group: 'Combat', showIf: SHOW_RANGE, help: 'bows use the selected ammo; darts are both the weapon and the projectile stack' },
    rangeStyle: { type: 'string', default: 'rapid', options: RANGE_STYLE_OPTIONS, label: 'Ranged style', group: 'Combat', showIf: SHOW_RANGE },
    ammo: { type: 'string', default: 'Iron arrow', options: ['Bronze arrow', 'Iron arrow', 'Steel arrow', 'Mithril arrow', 'Adamant arrow', 'Rune arrow', 'Other'], label: 'Ammo', group: 'Combat', showIf: SHOW_RANGE },
    ...CUSTOM_RANGED_SETTINGS,
    ammoWithdraw: { type: 'number', default: 500, min: 1, max: 5000, label: 'Ammo per bank trip', group: 'Combat', showIf: SHOW_RANGE },

    loadout: { ...LOADOUT_SETTING, group: 'Food & healing' },
    foodWithdraw: { type: 'number', default: 20, min: 1, max: 27, label: 'Food to withdraw per bank run', group: 'Food & healing' },

    panicHp: { type: 'number', default: 25, min: 1, max: 98, label: 'Panic-to-bank below HP%', group: 'Food & healing', help: 'retreat to the bank when HP drops this low (out of food, or damage outpacing eating)' },

    loot: { type: 'string[]', default: DEFAULT_LOOT, options: DROPS, label: 'Loot to pick up (drop table)', group: 'Banking & loot', help: 'the fire giant drop table; ticked drops get grabbed. Everything picked up is banked — the bank keeps only food/runes/ammo/weapon plus the amulet, rope, and escape runes.' },
    bankCommonJunk: { type: 'boolean', default: true, label: 'Also grab shared gems/junk', group: 'Banking & loot' },
    buryBones: { type: 'boolean', default: false, label: 'Bury big bones', group: 'Banking & loot', help: 'bury Big bones for Prayer xp instead of banking them (always looted when on)' },
    safespotTile: { type: 'tile', default: DEFAULT_SAFESPOT, label: 'Safespot tile (west room)', group: 'Location', showIf: SHOW_SAFESPOT, help: 'preferred spot in the west room — sees two giants. If one reaches it the bot drops to the fallback tile for a minute' },
    safespotFallbackTile: { type: 'tile', default: DEFAULT_SAFESPOT_FALLBACK, label: 'Safespot fallback tile', group: 'Location', showIf: SHOW_SAFESPOT, help: 'retreat tile used for a minute whenever a giant reaches the main safespot; must be somewhere no giant can path to' },
    meleeTile: { type: 'tile', default: DEFAULT_MELEE_TILE, label: 'Melee anchor tile (centre room)', group: 'Location', showIf: SHOW_MELEE, help: 'centre of the east chamber — 7 giants within 6 tiles' },
    escapeTele: { type: 'string', default: BARREL_EXIT, options: EXIT_OPTIONS, label: 'Way out', group: 'Location', help: 'Barrel walks out through the dungeon door and rides the barrel off the ledge to 2527,3413 — free, no runes or magic level, 118 tiles from Ardougne West. A teleport only saves the walk back to the exit door' },
    teleStock: { type: 'number', default: 2, min: 1, max: 10, label: 'Spare escape casts', group: 'Location', help: 'casts carried on top of the one needed to leave' },
    bankTile: { type: 'tile', default: ESCAPE_TELES.Camelot.bank, label: 'Bank stand tile', group: 'Location', help: 'left at the Seers default, this follows the escape teleport' }
};

let STYLE: 'melee' | 'mage' | 'range' = 'melee';
let MELEE_STYLE: MeleeCombatStyle = 'strength';
let RANGE_MODE = 1;
let WEAPON = '';
let SPELL = 'Wind Strike';
let AMMO = 'Iron arrow';
let FOOD_NAME = 'Lobster';

let PANIC_HP = 0.25;
let RUNES_WITHDRAW = 150;
let RUNE_BUFFER = 500;
let AMMO_WITHDRAW = 500;
let FOOD_WITHDRAW = 20;
let LOOT_SET = new Set<string>();
let BANK_COMMON = true;
let BURY_BONES = false;
let SAFESPOT = DEFAULT_SAFESPOT;
let SAFESPOT_FALLBACK = DEFAULT_SAFESPOT_FALLBACK;
let engagedIdx: number | null = null;
let retreated = false;
let lastHp = -1;
let MELEE_TILE = DEFAULT_MELEE_TILE;
let BANK_TILE = ESCAPE_TELES.Camelot.bank;
let TELE: EscapeTele = ESCAPE_TELES.Camelot;
let TELE_STOCK = 2;
let USE_BARREL = true;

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

function castsLeft(): number {
    return castsAvailable(SPELL, wieldedNames(), rune => Inventory.count(rune));
}
function quiverCount(): number {
    return Equipment.items().find(i => (i.name ?? '').toLowerCase() === AMMO.toLowerCase())?.count ?? 0;
}
async function equipProjectiles(): Promise<boolean> {
    if (Bank.isOpen() && !(await Bank.close())) return false;
    const item = Inventory.first(AMMO);
    const op = item?.actions().find(action => /wield|wear|equip/i.test(action));
    if (!item || !op) return false;
    const before = quiverCount();
    if (!(await item.interact(op))) return false;
    return Execution.delayUntil(() => quiverCount() > before, 3000);
}

function ammoLeft(): number {
    return quiverCount() + Inventory.count(AMMO);
}
function needStyleSupplies(): boolean {
    if (STYLE === 'mage') {
        return castsLeft() < 1;
    }
    if (STYLE === 'range') {
        return ammoLeft() === 0;
    }
    return false;
}

/** Out of the consumables the grind runs on, only the bank fixes this. */
function needsResupply(bot: FireGiant): boolean {
    return mustResupply({
        hasFood: hasFood(),
        bankKnownEmpty: bot.bankKnownEmpty(),
        needSupplies: needStyleSupplies(),
        supplyKnownEmpty: bot.supplyKnownEmpty()
    });
}

function usesSafespot(): boolean {
    return STYLE === 'mage' || STYLE === 'range';
}
function activeSafespot(): Tile {
    return retreated ? SAFESPOT_FALLBACK : SAFESPOT;
}
function anchor(): Tile {
    return usesSafespot() ? activeSafespot() : MELEE_TILE;
}
// Why: the forward spot trades safety for a second giant in view, so taking a hit there is expected rather than a fault.
// Why: damage is the trigger, a giant walking past is harmless, and only a connecting hit means the tile has failed.

/** True when the forward safespot tier has to be given up. */
function checkRetreat(bot: FireGiant): boolean {
    const hp = Skills.effective('hitpoints');
    const hurt = lastHp >= 0 && hp < lastHp;
    lastHp = hp;
    if (!usesSafespot() || retreated || !hurt) {
        return false;
    }
    retreated = true;
    bot.log(`took a hit at ${SAFESPOT} — falling back to ${SAFESPOT_FALLBACK} until the next kill`);
    return true;
}

// A kill means whatever reached us is gone, so the forward spot is worth retrying.
function clearRetreat(bot: FireGiant): void {
    if (retreated) {
        retreated = false;
        bot.log(`giant down — back to ${SAFESPOT}`);
    }
}
function inField(tile: Tile): boolean {
    return anchor().distanceTo(tile) <= FIELD_RADIUS;
}
function atSafespot(): boolean {
    const here = Game.tile();
    const spot = activeSafespot();
    return here !== null && spot.x === here.x && spot.z === here.z && spot.level === here.level;
}
function inDungeon(): boolean {
    const here = Game.tile();
    return here !== null && here.z > DUNGEON_MIN_Z;
}
function hasAmulet(): boolean {
    return Inventory.count(AMULET) > 0 || Equipment.contains(AMULET);
}
function hasRope(): boolean {
    return Inventory.count(ROPE) > 0;
}

// Why: the rooms overlap inside FIELD_RADIUS, and the nearest east giant is closer to the west safespot than two of the west ones.
// Why: a radius alone drags the bot next door, so safespotting only engages giants sharing the anchor's chamber.

/** True when the tile is in the same chamber as the anchor. */
function sameRoomAsAnchor(tile: Tile): boolean {
    return sameRoom(anchor(), tile);
}

function inAttackRange(giant: Npc): boolean {
    return !usesSafespot() || giant.distance() <= attackRangeFor(STYLE, WEAPON);
}

function fieldGiants(): Npc[] {
    return Npcs.query()
        .name(TARGET)
        .where(n => !(n.health === 0 && n.snap.totalHealth > 0)
            && inField(n.tile())
            && !takenByAnother({
                isOurs: n.index === engagedIdx,
                inCombat: n.snap.inCombat,
                targetsMe: n.targetsMe(),
                targetsAnother: n.targetsAnotherPlayer()
            })
            && (!usesSafespot() || sameRoomAsAnchor(n.tile())))
        .results();
}

// A drop we repeatedly fail to pick up would otherwise keep qualifying, and with the
// safespot walk-back in between the bot trades places with it forever.
const lootSkip = new Map<string, number>();

function lootKey(g: { name: string | null; tile(): Tile }): string {
    return `${g.name ?? ''}@${g.tile().x},${g.tile().z}`;
}

function usingArrows(): boolean {
    return STYLE === 'range' && / arrow$/i.test(AMMO);
}

function findLoot(arrowsOnly = false) {
    const now = performance.now();
    return GroundItems.query()
        .where(g => {
            const name = (g.name ?? '').toLowerCase();
            const arrows = usingArrows() && name === AMMO.toLowerCase();
            if (arrows && engagedIdx !== null) return false;
            const wanted = arrowsOnly ? arrows : LOOT_SET.has(name) || (BANK_COMMON && matchesCommonBankLoot(g.name ?? ''));
            // Someone else's kills in the next chamber are not ours to collect, and the
            // rooms overlap inside FIELD_RADIUS so distance will not keep us out of them
            return wanted && sameRoomAsAnchor(g.tile()) && (lootSkip.get(lootKey(g)) ?? 0) < now;
        })
        .within(FIELD_RADIUS)
        .nearest();
}

// Why: everything the next trip does not need goes in the bank, or looted runes and coins pile up in the pack.
// Why: the spell and escape runes are deliberately not kept, since the withdrawals put back the configured amount and a trip leaves with a known quantity.

/** Inventory names held back from the deposit. */
function keepNames(): string[] {
    return combatKeepNames({ food: FOOD_NAME, style: STYLE, ammo: AMMO, weapon: WEAPON, extra: [AMULET, ROPE] });
}

// Why: the drop table overlaps the trip kit (lobster, law runes and arrows all drop), so a wanted name is loot only when the bank run would deposit it instead of carrying it back out.
// Why: bones set to bury are spent on Prayer xp in the room, so they are not a load to bank either.
// Why: the spell runes in the kit come from the withdrawal list, so a rune the wielded staff supplies is loot: the deposit drops the stack and the restock does not withdraw it again.

/** Pack slots holding wanted loot that a bank run would deposit. */
function bankableLootSlots(): number {
    const kit = new Set(keepNames().map(n => n.toLowerCase()));
    for (const { rune } of TELE.runes) {
        kit.add(rune.toLowerCase());
    }
    if (STYLE === 'mage') {
        for (const { rune } of runeWithdrawList(SPELL, wieldedNames(), 1)) {
            kit.add(rune.toLowerCase());
        }
    }
    return Inventory.items().filter(i => {
        const name = (i.name ?? '').toLowerCase();
        if (name.length === 0 || kit.has(name) || (BURY_BONES && name === 'big bones')) {
            return false;
        }
        return LOOT_SET.has(name) || (BANK_COMMON && matchesCommonBankLoot(i.name ?? ''));
    }).length;
}

function eatOnce(bot: FireGiant): Promise<boolean> {
    const food = Inventory.items().find(i => isEdibleFood(i, FOOD_NAME));
    return eatSelectedFood(bot, food, 'heal');
}

async function quickReturnToSafespot(bot: FireGiant): Promise<boolean> {
    bot.setStatus('returning to the safespot');
    // a tier switch is a one-tile hop, so a long per-attempt window adds
    // latency while something is hitting us, retry sooner instead
    for (let i = 0; i < 4 && !atSafespot() && !EventSignal.pending(); i++) {
        DirectNavigator.walk(activeSafespot());
        if (await Execution.delayUntil(() => atSafespot(), 2000)) {
            break;
        }
    }
    return atSafespot();
}

async function lootOnce(bot: FireGiant, drop: GroundItem): Promise<boolean> {
    const name = drop.name ?? '';
    const key = lootKey(drop);
    bot.setStatus(`looting ${name}`);
    const usedBefore = Inventory.used();
    const countBefore = Inventory.count(name);
    if (!(await drop.interact('Take'))) {
        return false;
    }
    // Why: a stackable drop merges into an existing slot, so used() alone never moves for coins, runes or arrows, the bulk of this table, and each would burn the full timeout and report failure.
    const took = await Execution.delayUntil(
        () => Inventory.used() > usedBefore || Inventory.count(name) > countBefore,
        lootWaitMs(drop.distance())
    );
    if (took) {
        bot.countLoot(name);
        return true;
    }
    lootSkip.set(key, performance.now() + LOOT_SKIP_MS);
    bot.log(`could not pick up ${name} at ${drop.tile().x},${drop.tile().z} — ignoring it for ${LOOT_SKIP_MS / 1000}s`);
    return false;
}

// Why: loot lands on the corpse tile, so collecting it means leaving the safespot and tanking.
// Why: the pile drains in one pass rather than one item per task hop, breaking off to eat rather than finishing at low HP.

/** Clears the drop pile in a single pass. */
async function lootBurst(bot: FireGiant, recoverArrows = false): Promise<void> {
    for (let i = 0; i < LOOT_BURST_MAX; i++) {
        if (EventSignal.pending() || bot.died || Inventory.isFull()) {
            return;
        }
        if (needEat()) {
            return;
        }
        const drop = (recoverArrows ? findLoot(true) : null) ?? findLoot();
        if (!drop) {
            return;
        }
        // a failure blacklists that drop, so carry on and clear the rest of the pile
        // instead of abandoning it over one stubborn item
        await lootOnce(bot, drop);
    }
}

function checkPrereqs(bot: FireGiant): boolean {
    if (Quests.status('Waterfall Quest') === 'notStarted') {
        bot.parkFor('the Waterfall Quest is not started — the log raft refuses to launch. Talk to Almera at 2515,3495, then restart.');
        return false;
    }
    if (!hasAmulet() && Inventory.isFull()) {
        bot.parkFor(`no ${AMULET} and the pack is full — free a slot so it can be withdrawn.`);
        return false;
    }
    return true;
}

function ledgeDoor() {
    return Locs.query()
        .name(LEDGE_LOC)
        .action(LEDGE_OP)
        .where(l => l.tile().x === LEDGE_DOOR.x && l.tile().z === LEDGE_DOOR.z)
        .first();
}

async function useRopeOn(locName: string): Promise<boolean> {
    const rope = Inventory.first(ROPE);
    if (rope === null) {
        return false;
    }
    const target = Locs.query().name(locName).nearest();
    if (target === null) {
        return false;
    }
    return Boolean(await rope.useOn(target));
}

class Parked implements Task {
    constructor(private bot: FireGiant) {}
    validate(): boolean {
        return this.bot.parked;
    }
    async execute(): Promise<void> {
        await Execution.delayTicks(10);
    }
}

class Eat implements Task {
    constructor(private bot: FireGiant) {}
    validate(): boolean {
        return needEat();
    }
    async execute(): Promise<void> {
        await eatOnce(this.bot);
    }
}

class GearEquip implements Task {
    private fails = 0;
    constructor(private bot: FireGiant) {}
    private needWeapon(): boolean {
        return !(STYLE === 'range' && rangeLoadoutOf(WEAPON, AMMO).thrown)
            && WEAPON !== '' && !Equipment.contains(WEAPON) && Inventory.first(WEAPON) !== null;
    }
    private needQuiver(): boolean {
        return STYLE === 'range' && Inventory.count(AMMO) > 0;
    }
    validate(): boolean {
        return STYLE !== 'melee' && this.fails < 5 && (this.needWeapon() || this.needQuiver());
    }
    async execute(): Promise<void> {
        if (this.needWeapon()) {
            this.bot.setStatus(`wielding ${WEAPON}`);
            if (await Equipment.equip(WEAPON)) {
                this.bot.log(`wielded ${WEAPON}`);
                if (!needStyleSupplies()) this.bot.noteSupplyEmpty(false);
                this.fails = 0;
            } else {
                this.fails++;
            }
            return;
        }
        this.bot.setStatus(`equipping ${AMMO}`);
        if (await equipProjectiles()) {
            this.bot.log(`equipped ${AMMO}`);
            this.fails = 0;
        } else {
            this.fails++;
        }
    }
}

class SetAttackStyle implements Task {
    private fails = 0;
    private retryAt = 0;
    constructor(private bot: FireGiant) {}
    private selected(): boolean {
        return STYLE === 'range' ? Game.combatMode() === RANGE_MODE : Game.hasCombatStyle(MELEE_STYLE);
    }
    validate(): boolean {
        return STYLE !== 'mage' && !this.selected() && Date.now() >= this.retryAt;
    }
    async execute(): Promise<void> {
        this.bot.setStatus('setting combat style');
        if (STYLE === 'range') {
            Game.setCombatMode(RANGE_MODE);
        } else {
            Game.setCombatStyle(MELEE_STYLE);
        }
        if (await Execution.delayUntil(() => this.selected(), 3000)) {
            this.fails = 0;
        } else if (++this.fails >= ASSERT_BATCH) {
            this.fails = 0;
            this.retryAt = Date.now() + ASSERT_RETRY_MS;
            this.bot.log(`could not set the ${STYLE} attack style (combat tab not ready?) — retrying in ${ASSERT_RETRY_MS / 1000}s`);
        }
    }
}

function hasEscapeRunes(): boolean {
    return USE_BARREL || TELE.runes.every(r => Inventory.count(r.rune) >= r.count);
}

async function castEscape(bot: FireGiant): Promise<boolean> {
    if (!hasEscapeRunes()) {
        bot.log(`no ${TELE.name}-teleport runes — cannot leave the dungeon`);
        return false;
    }
    if (Skills.level('magic') < TELE.level) {
        bot.log(`magic ${Skills.level('magic')} is below the ${TELE.level} needed for the ${TELE.name} teleport`);
        return false;
    }
    bot.setStatus(`teleporting to ${TELE.name}`);
    if (!(await Game.teleport(TELE.name))) {
        return false;
    }
    return Execution.delayUntil(() => !inDungeon(), 8000);
}

// Why: the exit door sits on the dungeon entry tile and drops us on the ledge, where the barrel washes us to 2527,3413.
// Why: the route is free and the only one that works with no runes at all, and the teleport modes skip the walk back to the door.

/** Walks out of the dungeon and rides the barrel to the mainland. */
async function exitViaBarrel(bot: FireGiant): Promise<boolean> {
    if (inDungeon()) {
        bot.setStatus('walking to the dungeon door');
        await Traversal.walkResilient(EXIT_DOOR, { radius: 1, attempts: 5, timeoutMs: 180_000, log: m => bot.log(`  ${m}`) });
        const door = Locs.query().name(EXIT_DOOR_LOC).where(l => l.tile().x === EXIT_DOOR.x && l.tile().z === EXIT_DOOR.z).first();
        if (door === null) {
            bot.log('the dungeon door is not in the scene yet — retrying');
            return false;
        }
        bot.setStatus('leaving through the dungeon door');
        await door.interact('Open');
        if (!(await Execution.delayUntil(() => legFor(Game.tile()) === 'AtLedge', 12_000))) {
            bot.log('the dungeon door did not put us on the ledge — retrying');
            return false;
        }
        bot.log('out on the ledge');
    }
    if (legFor(Game.tile()) !== 'AtLedge') {
        return true;
    }
    // locs read empty for a tick after the p_teleport onto the ledge
    let barrel = Locs.query().name(BARREL_LOC).action(BARREL_OP).nearest();
    for (let i = 0; i < 5 && barrel === null; i++) {
        await Execution.delayTicks(1);
        barrel = Locs.query().name(BARREL_LOC).action(BARREL_OP).nearest();
    }
    if (barrel === null) {
        bot.log('the barrel is not in the scene yet — retrying');
        return false;
    }
    bot.setStatus('riding the barrel off the ledge');
    await barrel.interact(BARREL_OP);
    if (!(await Execution.delayUntil(() => legFor(Game.tile()) === 'WashedOut', 12_000))) {
        bot.log('the barrel did not wash us downstream — retrying');
        return false;
    }
    bot.log('washed up downstream — walking to the bank');
    return true;
}

async function leaveDungeon(bot: FireGiant): Promise<boolean> {
    if (!inDungeon() && legFor(Game.tile()) !== 'AtLedge') {
        return true;
    }
    if (USE_BARREL) {
        return exitViaBarrel(bot);
    }
    for (let i = 0; i < 3 && inDungeon(); i++) {
        if (await castEscape(bot)) {
            bot.log(`teleported out to ${TELE.name}`);
            return true;
        }
        await Execution.delayTicks(3);
    }
    if (!inDungeon()) {
        return true;
    }
    // the barrel always works, so a dud teleport is a detour rather than a dead end
    bot.log(`the ${TELE.name} teleport will not fire — walking out through the barrel instead`);
    return exitViaBarrel(bot);
}

async function bankRoutine(bot: FireGiant, withdrawFood: boolean): Promise<void> {
    if (!(await leaveDungeon(bot))) {
        return;
    }
    if (!(await Traversal.walkResilient(BANK_TILE, { radius: 3, attempts: 6, timeoutMs: 240_000, log: m => bot.log(`  ${m}`) }))) {
        bot.log('walk to the bank failed — will retry');
        return;
    }
    if (!(await Bank.openNearest('Bank booth', 'Use-quickly', m => bot.log(`  ${m}`)))) {
        bot.log('could not open the bank — will retry');
        return;
    }
    await Bank.depositAllMatching(depositAllExcept(keepNames()), m => bot.log(`  ${m}`));

    if (withdrawFood) {
        await withdrawFoodTo(bot);
    }

    await withdrawStyleSupplies(bot);
    await withdrawEscapeRunes(bot);
    await withdrawEntryKit(bot);

    await ensureEscapeRunes(bot);

    // Why: the trip back is long, so healing happens at the booth and the first giant never meets a half-health bot.
    // Why: eating is an inventory op, so the booth has to come down first or the Eat click lands on the bank panel
    // Why: the food is topped back up afterwards, so eating here does not come out of the trip's supplies
    if (withdrawFood && hpFrac() < BANK_HEAL_TO && hasFood()) {
        if (await Bank.close()) {
            await healUp(bot);
            if (!(await Bank.openNearest('Bank booth', 'Use-quickly', m => bot.log(`  ${m}`)))) {
                bot.log('could not reopen the bank to top off food — carrying what we have');
            } else {
                await withdrawFoodTo(bot);
            }
        }
    }

    // Why: the reopen above left the booth up, and the next task hop may be Eat. With the
    // bank panel screening the pack, that bite lands on the bank and the bot stalls on it.
    await Bank.close();

    bot.countBankTrip();
    bot.setStatus('restocked — heading back to the waterfall');
}

async function withdrawFoodTo(bot: FireGiant): Promise<void> {
    bot.setStatus(`withdrawing ${FOOD_NAME}`);
    for (let guard = 0; guard < 12 && foodCount() < FOOD_WITHDRAW && !Inventory.isFull(); guard++) {
        const need = FOOD_WITHDRAW - foodCount();
        const before = foodCount();
        await Bank.withdraw(FOOD_NAME, need >= 10 ? 'Withdraw-10' : need >= 5 ? 'Withdraw-5' : 'Withdraw-1');
        if (!(await Execution.delayUntil(() => foodCount() > before, 2500))) {
            break;
        }
    }
    if (foodCount() === 0) {
        bot.noteBankEmpty(true);
        bot.log(`WARNING: no '${FOOD_NAME}' in the bank — carrying on without food. Deposit food (or fix the name) to resume eating.`);
    } else {
        bot.noteBankEmpty(false);
    }
}

async function healUp(bot: FireGiant): Promise<boolean> {
    if (hpFrac() >= BANK_HEAL_TO || !hasFood()) {
        return false;
    }
    bot.setStatus('eating up before the trip back');
    const from = Math.round(hpFrac() * 100);
    for (let i = 0; i < 24 && hpFrac() < BANK_HEAL_TO && hasFood(); i++) {
        if (!(await eatOnce(bot))) {
            break;
        }
    }
    bot.log(`healed ${from}% -> ${Math.round(hpFrac() * 100)}% before heading back`);
    return true;
}

async function withdrawEscapeRunes(bot: FireGiant): Promise<void> {
    for (const { rune, count } of TELE.runes) {
        const target = count * (TELE_STOCK + 1);
        if (Inventory.count(rune) < target) {
            await withdrawTo(rune, target);
        }
    }
    if (!hasEscapeRunes()) {
        bot.log(`WARNING: bank is short of ${TELE.name}-teleport runes — the next trip cannot leave the dungeon.`);
    }
}

// Never fatal: the barrel walks out for free, so missing teleport runes cost a
// detour to the dungeon door rather than stranding anything.
async function ensureEscapeRunes(bot: FireGiant): Promise<void> {
    if (USE_BARREL) {
        return;
    }
    for (let attempt = 0; attempt < 3 && !hasEscapeRunes(); attempt++) {
        await withdrawEscapeRunes(bot);
    }
    if (hasEscapeRunes()) {
        return;
    }
    const short = TELE.runes.filter(r => Inventory.count(r.rune) + Bank.count(r.rune) < r.count);
    const why = short.length > 0 ? `the bank is out of ${short.map(r => r.rune).join(' and ')}` : 'the withdrawal would not stick';
    bot.log(`WARNING: no ${TELE.name}-teleport runes — ${why}. Walking out through the barrel instead.`);
}

async function withdrawEntryKit(bot: FireGiant): Promise<void> {
    if (!hasAmulet()) {
        await withdrawTo(AMULET, 1);
    }
    if (!hasRope()) {
        await withdrawTo(ROPE, 1);
    }
    if (!hasAmulet()) {
        bot.parkFor(`no ${AMULET} in the bank or on the player — it is required to open the ledge door and cannot be re-obtained without redoing the Waterfall Quest chain.`);
        return;
    }
    if (!hasRope()) {
        bot.parkFor('no Rope in the bank or on the player — it is required for both the rock and the dead tree. Bank a rope and restart.');
    }
}

async function withdrawStyleSupplies(bot: FireGiant): Promise<void> {
    if (STYLE !== 'melee' && !(STYLE === 'range' && rangeLoadoutOf(WEAPON, AMMO).thrown)
        && WEAPON !== '' && !Equipment.contains(WEAPON) && Inventory.first(WEAPON) === null) {
        bot.setStatus(`withdrawing ${WEAPON}`);
        if ((await withdrawTo(WEAPON, 1)) > 0) {
            bot.log(`withdrew ${WEAPON}`);
        } else {
            bot.log(`WARNING: no '${WEAPON}' in the bank — carrying on with current gear.`);
        }
    }
    if (STYLE === 'mage') {
        bot.setStatus('withdrawing runes');
        // Why: fire giants drop chaos runes, so looted runes let the trip outrun its cast budget and the spell fires until the scarcest rune runs dry.
        // Why: when that rune is also the escape teleport's, as Camelot burns air like most of the standard book, the bot ends up unable to leave.
        // Why: runes stack, so a spare few hundred costs one slot.
        for (const { rune, count } of runeWithdrawList(SPELL, wieldedNames(), RUNES_WITHDRAW)) {
            const target = count + RUNE_BUFFER;
            if (Inventory.count(rune) < target) {
                const got = await withdrawTo(rune, target);
                bot.log(`withdrew ${got} ${rune} (${Inventory.count(rune)}/${target})`);
            }
        }
        if (castsLeft() < 1) {
            bot.noteSupplyEmpty(true);
            bot.log(`WARNING: bank can't supply a single '${SPELL}' cast — deposit runes to resume.`);
        } else {
            bot.noteSupplyEmpty(false);
        }
    } else if (STYLE === 'range') {
        bot.setStatus(`withdrawing ${AMMO}`);
        const got = await withdrawTo(AMMO, AMMO_WITHDRAW);
        if (got > 0) {
            bot.log(`withdrew ${got} ${AMMO}`);
            bot.noteSupplyEmpty(false);
        } else if (ammoLeft() === 0) {
            // an empty bank is only a problem when the quiver is empty too
            bot.noteSupplyEmpty(true);
            bot.log(`WARNING: no '${AMMO}' in the bank — deposit ammo to resume.`);
        }
    }
}

class PanicBank implements Task {
    constructor(private bot: FireGiant) {}
    validate(): boolean {
        return hpFrac() < PANIC_HP && !hasFood();
    }
    async execute(): Promise<void> {
        if (EventSignal.pending()) {
            return;
        }
        this.bot.setStatus('panic — retreating to the bank');
        this.bot.log(`panic at ${Math.round(hpFrac() * 100)}% hp — banking for food`);
        await bankRoutine(this.bot, true);
    }
}

class BuryBones implements Task {
    constructor(private bot: FireGiant) {}
    validate(): boolean {
        return BURY_BONES && Inventory.contains('Big bones');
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

class BankRun implements Task {
    constructor(private bot: FireGiant) {}
    validate(): boolean {
        return needsResupply(this.bot) || packForcesBank(Inventory.isFull(), bankableLootSlots());
    }
    async execute(): Promise<void> {
        if (EventSignal.pending()) {
            return;
        }
        this.bot.setStatus('banking — restocking');
        this.bot.log(`banking (food ${foodCount()}${STYLE === 'mage' ? `, casts ${castsLeft()}` : ''}${STYLE === 'range' ? `, ammo ${Inventory.count(AMMO)}` : ''})`);
        await bankRoutine(this.bot, true);
    }
}

class LootCorpse implements Task {
    constructor(private bot: FireGiant) {}
    validate(): boolean {
        return inDungeon() && !Inventory.isFull() && findLoot() !== null;
    }
    async execute(): Promise<void> {
        await lootBurst(this.bot);
        // Why: leaving the walk back to ReturnToSafespot lets it cancel a pickup still in flight, so the loot stays on the floor and the two tasks trade places.
        if (usesSafespot() && !atSafespot() && hpFrac() >= PANIC_HP) {
            await quickReturnToSafespot(this.bot);
        }
    }
}

class ReturnToSafespot implements Task {
    constructor(private bot: FireGiant) {}
    validate(): boolean {
        return inDungeon() && usesSafespot() && !atSafespot() && hpFrac() >= PANIC_HP;
    }
    async execute(): Promise<void> {
        this.bot.setStatus('returning to the safespot');
        await Traversal.walkResilient(activeSafespot(), { radius: 0, attempts: 4, timeoutMs: 60_000, log: m => this.bot.log(`  ${m}`) });
    }
}

class EnterDungeon implements Task {
    constructor(private bot: FireGiant) {}
    validate(): boolean {
        return !inDungeon() && hasAmulet() && hasRope() && !this.bot.parked;
    }
    async execute(): Promise<void> {
        switch (legFor(Game.tile())) {
            case 'AtLedge':
                await this.openLedge();
                return;
            case 'PastRock':
                await this.ropeTree();
                return;
            case 'AtLanding':
                await this.ropeRock();
                return;
            case 'AtRaft':
                await this.boardRaft();
                return;
            case 'WashedOut':
                this.bot.log('washed downstream — walking back to the raft');
                await this.walkToRaft();
                return;
            default:
                await this.walkToRaft();
        }
    }

    private async walkToRaft(): Promise<void> {
        this.bot.setStatus('walking to the log raft');
        await Traversal.walkResilient(RAFT_STAND, { radius: 2, attempts: 6, timeoutMs: 300_000, log: m => this.bot.log(`  ${m}`) });
    }

    private async boardRaft(): Promise<void> {
        const raft = await findSceneTarget(() => Locs.query().name(RAFT_LOC).action(RAFT_OP).nearest());
        if (raft === null) return;
        this.bot.setStatus('boarding the log raft');
        if (!(await raft.interact(RAFT_OP))) {
            await Execution.delayTicks(2);
            return;
        }
        if (await Execution.delayUntil(() => legFor(Game.tile()) === 'AtLanding', 12_000)) {
            this.bot.log('rafted down to the landing');
        }
    }

    private async ropeRock(): Promise<void> {
        const here = Game.tile();
        if (here === null || here.x !== ROPE_THROW_STAND.x || here.z !== ROPE_THROW_STAND.z) {
            this.bot.setStatus('walking to the rope-throw stand');
            await Traversal.walkResilient(ROPE_THROW_STAND, { radius: 0, attempts: 4, timeoutMs: 60_000, log: m => this.bot.log(`  ${m}`) });
            return;
        }
        this.bot.setStatus('roping across to the rock');
        if (!(await useRopeOn(ROCK_LOC))) {
            this.bot.log(`could not use the rope on the ${ROCK_LOC} — retrying`);
            await Execution.delayTicks(2);
            return;
        }
        if (await Execution.delayUntil(() => legFor(Game.tile()) === 'PastRock', 12_000)) {
            this.bot.log('crossed to the rock');
            return;
        }
        this.bot.log('rope throw did not cross — retrying');
    }

    private async ropeTree(): Promise<void> {
        const here = Game.tile();
        if (here === null || here.x !== TREE_STAND.x || here.z !== TREE_STAND.z) {
            this.bot.setStatus('walking to the dead tree');
            await Traversal.walkResilient(TREE_STAND, { radius: 0, attempts: 4, timeoutMs: 60_000, log: m => this.bot.log(`  ${m}`) });
            return;
        }
        this.bot.setStatus('roping down the dead tree');
        if (!(await useRopeOn(TREE_LOC))) {
            this.bot.log(`could not use the rope on the ${TREE_LOC} — retrying`);
            await Execution.delayTicks(2);
            return;
        }
        if (await Execution.delayUntil(() => legFor(Game.tile()) === 'AtLedge', 12_000)) {
            this.bot.log('down on the ledge');
            return;
        }
        this.bot.log('rope-down did not land on the ledge — retrying');
    }

    private async openLedge(): Promise<void> {
        if (!hasAmulet()) {
            return;
        }
        // locs read empty for a tick after the p_teleport onto the ledge
        let door = ledgeDoor();
        for (let i = 0; i < 5 && door === null; i++) {
            await Execution.delayTicks(1);
            door = ledgeDoor();
        }
        if (door === null) {
            this.bot.log('the ledge door is not in the scene yet — retrying');
            return;
        }
        this.bot.setStatus('opening the ledge door');
        if (!(await door.interact(LEDGE_OP))) {
            await Execution.delayTicks(2);
            return;
        }
        if (await Execution.delayUntil(() => inDungeon(), 12_000)) {
            this.bot.log('inside the Waterfall Dungeon');
            return;
        }
        this.bot.log('the ledge door did not let us through — retrying');
    }
}

class WalkToSpot implements Task {
    constructor(private bot: FireGiant) {}
    validate(): boolean {
        const here = Game.tile();
        return inDungeon() && here !== null && anchor().distanceTo(here) > FIELD_RADIUS;
    }
    async execute(): Promise<void> {
        this.bot.setStatus('walking to the fight spot');
        await Traversal.walkResilient(anchor(), { radius: usesSafespot() ? 0 : 3, attempts: 6, timeoutMs: 180_000, log: m => this.bot.log(`  ${m}`) });
    }
}

class Fight implements Task {
    private targetIdx: number | null = null;
    private engagedAt = 0;
    private engagedHealth = -1;
    private skip = new Map<number, number>();
    private specialRetryAt = 0;
    private emptySince: number | null = null;
    private lastEmptyPoll = 0;
    constructor(private bot: FireGiant, private readonly useSpecial: boolean) {}

    private async waitForGiants(now: number): Promise<void> {
        this.bot.setStatus('waiting for a free fire giant');
        if (this.emptySince === null || now - this.lastEmptyPoll > 10_000) this.emptySince = now;
        this.lastEmptyPoll = now;
        if (now - this.emptySince < EMPTY_SAFESPOT_MS) return;

        this.emptySince = null;
        if (!retreated && !SAFESPOT.equals(SAFESPOT_FALLBACK) && sameRoom(SAFESPOT, SAFESPOT_FALLBACK)) {
            retreated = true;
            this.bot.log(`no free fire giants at ${SAFESPOT}, trying ${SAFESPOT_FALLBACK}`);
            await quickReturnToSafespot(this.bot);
            return;
        }
        ScriptRunner.fail(`no free fire giants at ${activeSafespot()} for ${EMPTY_SAFESPOT_MS / 60_000} minutes`);
    }

    private async attack(giant: Npc, continuing = false): Promise<boolean> {
        let sendAttack = !continuing;
        if (this.useSpecial && performance.now() >= this.specialRetryAt && inAttackRange(giant)) {
            const weapon = Special.wielded();
            const armed = Special.armed();
            if (weapon.toLowerCase() === 'magic shortbow' && (reader.equipment().find(item => item.slot === 13)?.count ?? 0) < 2) {
                if (armed && await Special.disarm()) sendAttack = true;
            } else if (!armed && Special.ready(weapon)) {
                if (await Special.arm()) {
                    this.bot.log(`special armed with ${weapon}`);
                } else {
                    this.specialRetryAt = performance.now() + RE_ENGAGE_MS;
                }
            }
        }
        if (!sendAttack) return true;
        if (this.bot.died || EventSignal.pending() || needEat() || (usesSafespot() && !atSafespot())) return false;
        const current = fieldGiants().find(n => n.index === giant.index && !n.targetsAnotherPlayer() && inAttackRange(n));
        return current ? current.interact('Attack') : false;
    }
    validate(): boolean {
        if (!inDungeon() || hpFrac() < PANIC_HP) {
            return false;
        }
        if (usesSafespot() && !atSafespot()) {
            return false;
        }
        return usesSafespot() || fieldGiants().length > 0;
    }
    async execute(): Promise<void> {
        this.bot.setStatus('fighting fire giants');
        const deadline = performance.now() + 120_000;
        while (performance.now() < deadline) {
            if (EventSignal.pending() || this.bot.died || ChatDialog.canContinue()) {
                return;
            }
            const giants = fieldGiants();
            if (giants.length) this.emptySince = null;
            const killed = this.targetIdx !== null && !giants.some(g => g.index === this.targetIdx);
            const recoverArrows = killed && usingArrows() && !Inventory.isFull();
            // Hand back to the loop so BankRun can restock, this inner cycle
            // owns the bot for up to two minutes, long enough to die foodless.
            if (needsResupply(this.bot) && !(recoverArrows && hasFood())) {
                this.bot.log('out of supplies mid-fight — yielding to the bank run');
                return;
            }
            if (needEat()) {
                await eatOnce(this.bot);
                continue;
            }
            if (hpFrac() < PANIC_HP) {
                return;
            }
            if (checkRetreat(this.bot)) {
                // reposition on the spot: falling through would loot or re-attack
                // first, and hopping out to ReturnToSafespot costs another task hop
                await quickReturnToSafespot(this.bot);
                continue;
            }

            if (killed) {
                this.bot.countKill();
                this.bot.log(`fire giant down — ${this.bot.kills()} kills`);
                this.targetIdx = null;
                this.bot.targetIdx = null;
                engagedIdx = null;
                clearRetreat(this.bot);
                if (recoverArrows) {
                    await lootBurst(this.bot, true);
                    if (EventSignal.pending() || this.bot.died || hpFrac() < PANIC_HP) return;
                    if (!atSafespot() && !(await quickReturnToSafespot(this.bot))) return;
                    if (Inventory.count(AMMO) > 0 && !(await equipProjectiles())) return;
                    continue;
                }
            }

            if (usesSafespot() && !atSafespot()) {
                if (!(await quickReturnToSafespot(this.bot))) {
                    return;
                }
                continue;
            }
            if (!Inventory.isFull() && findLoot() !== null) {
                await lootBurst(this.bot);
                continue;
            }

            // Why: with no target held, the giant already on us is the fight the engine will accept, so it takes the hold. Several can face us at once, so the shared pick order decides between them, as in the re-pick below.
            // Why: faceEntity flickers and several giants can face us at once, so a held target is never traded on it. The stall re-pick below, which also prefers the giant on us, owns later switches.
            const attacker = this.targetIdx === null ? giants.filter(g => g.targetsMe() && inAttackRange(g)).sort((a, b) => pickOrder({ targetsMe: a.targetsMe(), x: a.tile().x, distance: a.distance() }, { targetsMe: b.targetsMe(), x: b.tile().x, distance: b.distance() }, usesSafespot()))[0] : undefined;
            if (attacker) {
                this.skip.delete(attacker.index);
                if (!(await this.attack(attacker))) return;
                this.bot.log(`fire giant ${attacker.index} is on us — switching to it`);
                this.targetIdx = attacker.index;
                this.bot.targetIdx = attacker.index;
                engagedIdx = attacker.index;
                this.engagedAt = performance.now();
                this.engagedHealth = -1;
            }

            // Why: you stay in combat with a giant until one of you dies, so re-clicking a live target is noise.
            // Why: Game.inCombat() reads our own combat bar, which never lights up while safespotting, so the target is held instead.
            // Why: the hold breaks early on a random event, a hit landing on us, or the giant's health changing, which proves we are connecting and resets the clock.
            const live = this.targetIdx === null ? undefined : giants.find(g => g.index === this.targetIdx);
            if (live && live.targetsAnotherPlayer()) {
                this.bot.log(`giant ${live.index} was taken by another player — finding another`);
                this.skip.set(live.index, performance.now() + TAKEN_SKIP_MS);
                this.targetIdx = null;
                this.bot.targetIdx = null;
                engagedIdx = null;
                continue;
            }
            if (live) {
                if (live.snap.health !== this.engagedHealth) {
                    this.engagedHealth = live.snap.health;
                    this.engagedAt = performance.now();
                }
                if (performance.now() - this.engagedAt < RE_ENGAGE_MS) {
                    await this.attack(live, true);
                    // Why: this loop owns the bot for the fight, so a sibling BuryBones task only runs in whatever gaps the loop leaves.
                    // Why: this hold is the idle stretch while the giant is worn down, so the tick is free here.
                    if (BURY_BONES && (await buryOneInFight('Big bones'))) {
                        this.bot.countBurial();
                        continue;
                    }
                    await Execution.delayTicks(1);
                    continue;
                }
            }

            const now = performance.now();
            if (live && usesSafespot() && !live.targetsMe() && !live.inCombat && !live.snap.totalHealth) {
                this.skip.set(live.index, now + TAKEN_SKIP_MS);
                this.targetIdx = this.bot.targetIdx = engagedIdx = null;
            }
            const candidates = giants.filter(g => inAttackRange(g) && (!usesSafespot() || (this.skip.get(g.index) ?? 0) < now));
            const target = candidates.sort((a, b) => pickOrder({ targetsMe: a.targetsMe(), x: a.tile().x, distance: a.distance() }, { targetsMe: b.targetsMe(), x: b.tile().x, distance: b.distance() }, usesSafespot()))[0];
            if (!target) {
                if (!giants.length) {
                    if (usesSafespot()) await this.waitForGiants(now);
                    return;
                }
                await Execution.delayTicks(1);
                continue;
            }

            const tierBefore = retreated;
            if (target.index !== this.targetIdx) {
                this.bot.log(`engaging fire giant ${target.index} at ${target.tile().x},${target.tile().z} (d=${target.distance()})`);
            } else {
                this.bot.log(`giant ${target.index} stalled — re-issuing the attack`);
            }
            if (!(await this.attack(target))) return;
            this.targetIdx = target.index;
            this.bot.targetIdx = target.index;
            engagedIdx = target.index;
            this.engagedAt = performance.now();
            this.engagedHealth = -1;
            await Execution.delayUntil(() => (usesSafespot() && !atSafespot()) || !fieldGiants().some(g => g.index === target.index), 1200);
            if (usesSafespot() && !atSafespot()) {
                // Why: a tier switch moves us one tile on purpose, so it is not the giant dragging us and the target is kept.
                if (retreated !== tierBefore) {
                    this.bot.log(`safespot tier changed mid-fight — keeping giant ${target.index}`);
                    continue;
                }
                this.skip.set(target.index, now + 8000);
                this.bot.log(`giant ${target.index} pulled us off the safespot — skipping it for 8s`);
                this.targetIdx = null;
                this.bot.targetIdx = null;
                engagedIdx = null;
                continue;
            }
        }
    }
}

export default class FireGiant extends TaskBot {
    override loopDelay = 600;

    private status = 'starting';
    private killsTotal = 0;
    private looted = 0;
    private buriedTotal = 0;
    private bankTrips = 0;
    private startedAt = Date.now();
    private xpAtStart = 0;
    private lootCounts = new Map<string, number>();
    private supplyEmpty = false;
    private bankEmpty = false;

    died = false;
    parked = false;
    targetIdx: number | null = null;
    private parkReason = '';

    parkFor(reason: string): void {
        if (this.parked) {
            return;
        }
        this.parked = true;
        this.parkReason = reason;
        this.setStatus('parked');
        this.log(`PARKED: ${reason}`);
    }

    override async onStart(): Promise<void> {
        await waitForPlayerTile();

        STYLE = (this.settings.str('combatStyle', 'melee') as 'melee' | 'mage' | 'range');
        MELEE_STYLE = parseCombatStyle(this.settings.str('meleeStyle', 'strength'));
        RANGE_MODE = parseRangeStyle(this.settings.str('rangeStyle', 'rapid'));
        SPELL = this.settings.str('spell', 'Wind Strike');
        AMMO = STYLE === 'range' ? rangedItem(this.settings, 'ammo', 'Iron arrow') : '';
        WEAPON = STYLE === 'mage' ? this.settings.str('staff', 'Staff of air')
            : STYLE === 'range' ? rangedItem(this.settings, 'bow', 'Maple shortbow') : '';
        if (STYLE === 'range') AMMO = rangeLoadoutOf(WEAPON, AMMO).projectile;
        FOOD_NAME = scriptFood(this.settings, 'Lobster');

        PANIC_HP = this.settings.num('panicHp', 25) / 100;
        RUNES_WITHDRAW = this.settings.num('runesWithdraw', 150);
        RUNE_BUFFER = this.settings.num('runeBuffer', 500);
        AMMO_WITHDRAW = this.settings.num('ammoWithdraw', 500);
        FOOD_WITHDRAW = this.settings.num('foodWithdraw', 20);
        LOOT_SET = new Set(configuredLootNames(this.settings.list('loot', DEFAULT_LOOT)));
        BANK_COMMON = this.settings.bool('bankCommonJunk', true);
        BURY_BONES = this.settings.bool('buryBones', false);
        if (BURY_BONES) {
            LOOT_SET.add('big bones');
        }
        SAFESPOT = this.settings.tile('safespotTile', DEFAULT_SAFESPOT);
        SAFESPOT_FALLBACK = this.settings.tile('safespotFallbackTile', DEFAULT_SAFESPOT_FALLBACK);
        engagedIdx = null;
        retreated = false;
        lastHp = -1;
        MELEE_TILE = this.settings.tile('meleeTile', DEFAULT_MELEE_TILE);
        const exit = this.settings.str('escapeTele', BARREL_EXIT);
        USE_BARREL = exit === BARREL_EXIT;
        TELE = ESCAPE_TELES[exit] ?? ESCAPE_TELES.Camelot;
        TELE_STOCK = this.settings.num('teleStock', 2);
        const chosenBank = this.settings.tile('bankTile', ESCAPE_TELES.Camelot.bank);
        const bankIsDefault = chosenBank.x === ESCAPE_TELES.Camelot.bank.x && chosenBank.z === ESCAPE_TELES.Camelot.bank.z;
        BANK_TILE = bankIsDefault ? (USE_BARREL ? BARREL_BANK : TELE.bank) : chosenBank;

        this.on('chat.message', e => {
            if (/oh dear.*you are dead/i.test(e.text)) {
                this.died = true;
                const where = Game.tile();
                this.parkFor(`died${where ? ` at ${where.x},${where.z}` : ''}. Gear is on the death pile in the Waterfall Dungeon and ${AMULET} may be with it — re-entry is impossible without it, so the bot stopped rather than burn bank stock.`);
            }
        });

        this.startedAt = Date.now();
        this.xpAtStart = XP_SKILLS.reduce((n, sk) => n + Skills.xp(sk), 0);

        this.log(`FireGiant — style ${STYLE}${STYLE !== 'melee' ? ` w/ ${WEAPON}` : ''}${STYLE === 'mage' ? ` (${SPELL})` : ''}, food '${FOOD_NAME}' (smart-eat, panic<${Math.round(PANIC_HP * 100)}%), spot ${anchor()}, escape ${TELE.name} tele, bank ${BANK_TILE}${BURY_BONES ? ', burying big bones' : ''}`);

        this.add(
            new Parked(this),
            new ContinueDialog(),
            new Eat(this),
            new GearEquip(this),
            new SetAttackStyle(this),
            new ArmAutocast(this, {
                enabled: () => STYLE === 'mage',
                castsLeft,
                spell: () => SPELL,
                staff: () => WEAPON,
                warning: () => `WARNING: could not arm autocast for '${SPELL}' — retrying in ${ASSERT_RETRY_MS / 1000}s (check spell/level/staff).`
            }),
            new PanicBank(this),
            new BuryBones(this),
            new BankRun(this),
            new LootCorpse(this),
            new EnterDungeon(this),
            new WalkToSpot(this),
            new ReturnToSafespot(this),
            new Fight(this, STYLE !== 'mage' && this.settings.bool('useSpecial', true))
        );

        checkPrereqs(this);
    }

    override failureEvidence(): Record<string, unknown> {
        return {
            action: this.status, target: this.targetIdx, style: STYLE, weapon: WEAPON, ammo: ammoLeft(),
            food: foodCount(), giants: fieldGiants().map(g => ({
                index: g.index, tile: g.tile(), inRange: inAttackRange(g), inCombat: g.inCombat, targetsMe: g.targetsMe()
            }))
        };
    }

    override recoveryAnchor(): Tile | null {
        return anchor();
    }
    override grindTargets(): string[] {
        return [TARGET.toLowerCase()];
    }

    setStatus(s: string): void {
        this.status = s;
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
            this.lootCounts.set(name, (this.lootCounts.get(name) ?? 0) + 1);
        }
    }
    countBurial(): void {
        this.buriedTotal++;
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

    private outlineTarget(ctx: CanvasRenderingContext2D): void {
        if (this.targetIdx === null) {
            return;
        }
        const box = reader.npcBox(this.targetIdx);
        if (!box) {
            return;
        }
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 224, 64, 0.55)';
        ctx.lineWidth = 1.5;
        ctx.lineJoin = 'round';
        const edge = (a: number, b: number): void => {
            ctx.beginPath();
            ctx.moveTo(box[a].x, box[a].y);
            ctx.lineTo(box[b].x, box[b].y);
            ctx.stroke();
        };
        for (let i = 0; i < 4; i++) {
            edge(i, (i + 1) % 4);
            edge(4 + i, 4 + ((i + 1) % 4));
            edge(i, 4 + i);
        }
        ctx.restore();
    }

    override onPaint(ctx: CanvasRenderingContext2D): void {
        this.outlineTarget(ctx);
        const p = Paint.begin(ctx, { dock: 'chatbox', accent: '#e08b5a' });
        p.title(`FireGiant — ${this.status}`);
        if (this.parked) {
            p.text(this.parkReason, '#e0705a');
        }

        const tab = p.tabs('fg', ['Overview', 'Loot']);
        if (tab === 'Overview') {
            const mins = (Date.now() - this.startedAt) / 60_000;
            const xpGained = XP_SKILLS.reduce((n, s) => n + Skills.xp(s), 0) - this.xpAtStart;
            const xph = mins > 0.5 ? `${((xpGained / mins) * 60 / 1000).toFixed(1)}k` : '—';
            p.row(`Runtime: ${fmtDuration(mins)}`, `Kills: ${this.killsTotal}`, `XP/hr: ${xph}`);
            p.row(`Style: ${STYLE}`, STYLE === 'mage' ? `Casts: ${castsLeft()}${Autocast.armed() ? '' : ' (OFF)'}` : STYLE === 'range' ? `Ammo: ${ammoLeft()}` : `Food: ${foodCount()}`, `Bank trips: ${this.bankTrips}`);
            p.bar('HP', hpFrac());
        } else {
            p.row(`Looted: ${this.looted}`, ...(BURY_BONES ? [`Buried: ${this.buriedTotal}`] : []), `Bank trips: ${this.bankTrips}`);
            const top = [...this.lootCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
            if (top.length === 0) {
                p.text('nothing yet', '#8a919a');
            }
            for (let i = 0; i < top.length; i += 2) {
                p.row(...top.slice(i, i + 2).map(([name, n]) => `${name} × ${n}`));
            }
        }

        p.gap();
        ScriptRunner.paintControls(p);
        p.end();
    }
}

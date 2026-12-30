import { GiantBot } from '../../api/combat/giants/GiantBot.js';
import { wieldedNames } from '../../api/combat/CombatSupplies.js';
import { GiantKit } from '../../api/combat/giants/GiantKit.js';
import { depositLoot, withdrawFoodTo, withdrawStyleSupplies } from '../../api/combat/giants/bank.js';
import { HEALING_SETTINGS, LOOT_SETTINGS, RANGED_SETTINGS, SHOW_MAGE, SHOW_MELEE, STYLE_SETTINGS } from '../../api/combat/giants/settings.js';
import { ArmAutocast, BuryBones, GearEquip, PanicBank, SetAttackStyle } from '../../api/combat/giants/tasks.js';
import { Parked } from '../../api/combat/hunting/HuntingBot.js';
import type { Task } from '../../api/bot/Bot.js';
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
import { runeWithdrawList } from '../../api/combat/CombatStyleLogic.js';
import { DROP_DB } from '../../data/dropdb.js';
import { combatKeepNames } from '../../api/combat/keepList.js';
import { matchesCommonBankLoot } from '../../api/bank/Banking.js';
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

const TARGET = 'Fire giant';
const FIELD_RADIUS = 10;

const BANK_HEAL_TO = 0.9;

const RE_ENGAGE_MS = 4000;
const TAKEN_SKIP_MS = 15_000;
const EMPTY_SAFESPOT_MS = 3 * 60_000;

const LOOT_BURST_MAX = 8;
const LOOT_SKIP_MS = 30_000;

const SHOW_SAFESPOT = { key: 'combatStyle', anyOf: ['mage', 'range'] };

const DROPS: string[] = DROP_DB[TARGET] ?? [];
const DEFAULT_LOOT = DROPS;

export const SETTINGS: SettingsSchema = {
    combatStyle: STYLE_SETTINGS.combatStyle,
    useSpecial: { type: 'boolean', default: true, label: 'Use special attacks', group: 'Combat', showIf: { key: 'combatStyle', anyOf: ['melee', 'range'] }, help: 'Spend special energy with the equipped weapon. A magic shortbow needs two arrows in the quiver.' },
    meleeStyle: STYLE_SETTINGS.meleeStyle,
    staff: STYLE_SETTINGS.staff,
    spell: STYLE_SETTINGS.spell,
    runesWithdraw: { ...STYLE_SETTINGS.runesWithdraw, max: 2000 },
    runeBuffer: { type: 'number', default: 500, min: 0, max: 2000, label: 'Spare runes per type', group: 'Combat', showIf: SHOW_MAGE, help: 'withdrawn on top of the cast budget. Looted runes (fire giants drop chaos) let the trip cast past its planned count and drain whichever rune is scarcest — if that rune is also the escape teleport\'s, the bot cannot leave. Runes stack, so this costs no extra slots' },
    ...RANGED_SETTINGS,
    ammoWithdraw: { ...RANGED_SETTINGS.ammoWithdraw, label: 'Ammo per bank trip' },
    ...HEALING_SETTINGS,
    loot: { type: 'string[]', default: DEFAULT_LOOT, options: DROPS, label: 'Loot to pick up (drop table)', group: 'Banking & loot', help: 'the fire giant drop table; ticked drops get grabbed. Everything picked up is banked — the bank keeps only food/runes/ammo/weapon plus the amulet, rope, and escape runes.' },
    ...LOOT_SETTINGS,
    safespotTile: { type: 'tile', default: DEFAULT_SAFESPOT, label: 'Safespot tile (west room)', group: 'Location', showIf: SHOW_SAFESPOT, help: 'preferred spot in the west room — sees two giants. If one reaches it the bot drops to the fallback tile for a minute' },
    safespotFallbackTile: { type: 'tile', default: DEFAULT_SAFESPOT_FALLBACK, label: 'Safespot fallback tile', group: 'Location', showIf: SHOW_SAFESPOT, help: 'retreat tile used for a minute whenever a giant reaches the main safespot; must be somewhere no giant can path to' },
    meleeTile: { type: 'tile', default: DEFAULT_MELEE_TILE, label: 'Melee anchor tile (centre room)', group: 'Location', showIf: SHOW_MELEE, help: 'centre of the east chamber — 7 giants within 6 tiles' },
    escapeTele: { type: 'string', default: BARREL_EXIT, options: EXIT_OPTIONS, label: 'Way out', group: 'Location', help: 'Barrel walks out through the dungeon door and rides the barrel off the ledge to 2527,3413 — free, no runes or magic level, 118 tiles from Ardougne West. A teleport only saves the walk back to the exit door' },
    teleStock: { type: 'number', default: 2, min: 1, max: 10, label: 'Spare escape casts', group: 'Location', help: 'casts carried on top of the one needed to leave' },
    bankTile: { type: 'tile', default: ESCAPE_TELES.Camelot.bank, label: 'Bank stand tile', group: 'Location', help: 'left at the Seers default, this follows the escape teleport' }
};

const kit = new GiantKit();
let RUNE_BUFFER = 500;
let SAFESPOT = DEFAULT_SAFESPOT;
let SAFESPOT_FALLBACK = DEFAULT_SAFESPOT_FALLBACK;
let retreated = false;
let lastHp = -1;
let MELEE_TILE = DEFAULT_MELEE_TILE;
let BANK_TILE = ESCAPE_TELES.Camelot.bank;
let TELE: EscapeTele = ESCAPE_TELES.Camelot;
let TELE_STOCK = 2;
let USE_BARREL = true;

/** Out of the consumables the grind runs on, only the bank fixes this. */
function needsResupply(bot: FireGiant): boolean {
    return mustResupply({
        hasFood: kit.hasFood(),
        bankKnownEmpty: bot.bankKnownEmpty(),
        needSupplies: kit.needStyleSupplies(),
        supplyKnownEmpty: bot.supplyKnownEmpty()
    });
}

function usesSafespot(): boolean {
    return kit.style === 'mage' || kit.style === 'range';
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
    return here !== null && spot.equals(here);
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
    return !usesSafespot() || giant.distance() <= attackRangeFor(kit.style, kit.weapon);
}

function compareGiants(a: Npc, b: Npc): number {
    const rank = (g: Npc) => ({ targetsMe: g.targetsMe(), x: g.tile().x, distance: g.distance() });
    return pickOrder(rank(a), rank(b), usesSafespot());
}

function fieldGiants(bot: FireGiant): Npc[] {
    return Npcs.query()
        .name(TARGET)
        .where(n => !(n.health === 0 && n.snap.totalHealth > 0)
            && inField(n.tile())
            && !takenByAnother({
                isOurs: n.index === bot.targetIdx,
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
    return kit.style === 'range' && / arrow$/i.test(kit.projectile);
}

function findLoot(bot: FireGiant, arrowsOnly = false) {
    const now = performance.now();
    return GroundItems.query()
        .where(g => {
            const name = (g.name ?? '').toLowerCase();
            const arrows = usingArrows() && name === kit.projectile.toLowerCase();
            if (arrows && bot.targetIdx !== null) return false;
            const wanted = arrowsOnly ? arrows : kit.lootSet.has(name) || (kit.bankCommon && matchesCommonBankLoot(g.name ?? ''));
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
    return combatKeepNames({ food: kit.foodName, style: kit.style, ammo: kit.projectile, weapon: kit.weapon, extra: [AMULET, ROPE] });
}

// Why: the drop table overlaps the trip kit (lobster, law runes and arrows all drop), so a wanted name is loot only when the bank run would deposit it instead of carrying it back out.
// Why: bones set to bury are spent on Prayer xp in the room, so they are not a load to bank either.
// Why: the spell runes in the kit come from the withdrawal list, so a rune the wielded staff supplies is loot: the deposit drops the stack and the restock does not withdraw it again.

/** Pack slots holding wanted loot that a bank run would deposit. */
function bankableLootSlots(): number {
    const kept = new Set(keepNames().map(n => n.toLowerCase()));
    for (const { rune } of TELE.runes) {
        kept.add(rune.toLowerCase());
    }
    if (kit.style === 'mage') {
        for (const { rune } of runeWithdrawList(kit.spell, wieldedNames(), 1)) {
            kept.add(rune.toLowerCase());
        }
    }
    return Inventory.items().filter(i => {
        const name = (i.name ?? '').toLowerCase();
        if (name.length === 0 || kept.has(name) || (kit.buryBones && name === 'big bones')) {
            return false;
        }
        return kit.lootSet.has(name) || (kit.bankCommon && matchesCommonBankLoot(i.name ?? ''));
    }).length;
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
        if (kit.needEat()) {
            return;
        }
        const drop = (recoverArrows ? findLoot(bot, true) : null) ?? findLoot(bot);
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

class Eat implements Task {
    constructor(private bot: FireGiant) {}
    validate(): boolean {
        return kit.needEat();
    }
    async execute(): Promise<void> {
        await kit.eatOnce(this.bot, 'heal');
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

async function bankRoutine(bot: FireGiant): Promise<void> {
    if (!(await leaveDungeon(bot))) {
        return;
    }
    if (!(await depositLoot(bot, BANK_TILE, keepNames))) return;
    await withdrawFoodTo(bot, kit);
    await withdrawStyleSupplies(bot, kit, { equip: 'later', runeBuffer: RUNE_BUFFER });
    await withdrawEscapeRunes(bot);
    await withdrawEntryKit(bot);

    await ensureEscapeRunes(bot);

    // Why: the trip back is long, so healing happens at the booth and the first giant never meets a half-health bot.
    // Why: eating is an inventory op, so the booth has to come down first or the Eat click lands on the bank panel
    // Why: the food is topped back up afterwards, so eating here does not come out of the trip's supplies
    if (Skills.hpFraction() < BANK_HEAL_TO && kit.hasFood()) {
        if (await Bank.close()) {
            await healUp(bot);
            if (!(await Bank.openNearest('Bank booth', 'Use-quickly', m => bot.log(`  ${m}`)))) {
                bot.log('could not reopen the bank to top off food — carrying what we have');
            } else {
                await withdrawFoodTo(bot, kit);
            }
        }
    }

    // Why: the reopen above left the booth up, and the next task hop may be Eat. With the
    // bank panel screening the pack, that bite lands on the bank and the bot stalls on it.
    await Bank.close();

    bot.countBankTrip();
    bot.setStatus('restocked — heading back to the waterfall');
}

async function healUp(bot: FireGiant): Promise<boolean> {
    if (Skills.hpFraction() >= BANK_HEAL_TO || !kit.hasFood()) {
        return false;
    }
    bot.setStatus('eating up before the trip back');
    const from = Math.round(Skills.hpFraction() * 100);
    for (let i = 0; i < 24 && Skills.hpFraction() < BANK_HEAL_TO && kit.hasFood(); i++) {
        if (!(await kit.eatOnce(bot, 'heal'))) {
            break;
        }
    }
    bot.log(`healed ${from}% -> ${Math.round(Skills.hpFraction() * 100)}% before heading back`);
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
        this.bot.log(`banking (food ${kit.foodCount()}${kit.style === 'mage' ? `, casts ${kit.castsLeft()}` : ''}${kit.style === 'range' ? `, ammo ${Inventory.count(kit.projectile)}` : ''})`);
        await bankRoutine(this.bot);
    }
}

class LootCorpse implements Task {
    constructor(private bot: FireGiant) {}
    validate(): boolean {
        return inDungeon() && !Inventory.isFull() && findLoot(this.bot) !== null;
    }
    async execute(): Promise<void> {
        await lootBurst(this.bot);
        // Why: leaving the walk back to ReturnToSafespot lets it cancel a pickup still in flight, so the loot stays on the floor and the two tasks trade places.
        if (usesSafespot() && !atSafespot() && Skills.hpFraction() >= kit.panicHp) {
            await quickReturnToSafespot(this.bot);
        }
    }
}

class ReturnToSafespot implements Task {
    constructor(private bot: FireGiant) {}
    validate(): boolean {
        return inDungeon() && usesSafespot() && !atSafespot() && Skills.hpFraction() >= kit.panicHp;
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
    private engagedAt = 0;
    private engagedHealth = -1;
    private skip = new Map<number, number>();
    private specialRetryAt = 0;
    private emptySince: number | null = null;
    private lastEmptyPoll = 0;
    constructor(private bot: FireGiant, private readonly useSpecial: boolean) {}

    private hold(giant: Npc): void {
        this.bot.targetIdx = giant.index;
        this.engagedAt = performance.now();
        this.engagedHealth = -1;
    }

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
        if (this.bot.died || EventSignal.pending() || kit.needEat() || (usesSafespot() && !atSafespot())) return false;
        const current = fieldGiants(this.bot).find(n => n.index === giant.index && !n.targetsAnotherPlayer() && inAttackRange(n));
        return current ? current.interact('Attack') : false;
    }
    validate(): boolean {
        if (!inDungeon() || Skills.hpFraction() < kit.panicHp) {
            return false;
        }
        if (usesSafespot() && !atSafespot()) {
            return false;
        }
        return usesSafespot() || fieldGiants(this.bot).length > 0;
    }
    async execute(): Promise<void> {
        this.bot.setStatus('fighting fire giants');
        const deadline = performance.now() + 120_000;
        while (performance.now() < deadline) {
            if (EventSignal.pending() || this.bot.died || ChatDialog.canContinue()) {
                return;
            }
            const giants = fieldGiants(this.bot);
            if (giants.length) this.emptySince = null;
            const killed = this.bot.targetIdx !== null && !giants.some(g => g.index === this.bot.targetIdx);
            const recoverArrows = killed && usingArrows() && !Inventory.isFull();
            // Hand back to the loop so BankRun can restock, this inner cycle
            // owns the bot for up to two minutes, long enough to die foodless.
            if (needsResupply(this.bot) && !(recoverArrows && kit.hasFood())) {
                this.bot.log('out of supplies mid-fight — yielding to the bank run');
                return;
            }
            if (kit.needEat()) {
                await kit.eatOnce(this.bot, 'heal');
                continue;
            }
            if (Skills.hpFraction() < kit.panicHp) {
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
                this.bot.targetIdx = null;
                clearRetreat(this.bot);
                if (recoverArrows) {
                    await lootBurst(this.bot, true);
                    if (EventSignal.pending() || this.bot.died || Skills.hpFraction() < kit.panicHp) return;
                    if (!atSafespot() && !(await quickReturnToSafespot(this.bot))) return;
                    if (Inventory.count(kit.projectile) > 0 && !(await kit.equipProjectiles('merge'))) return;
                    continue;
                }
            }

            if (usesSafespot() && !atSafespot()) {
                if (!(await quickReturnToSafespot(this.bot))) {
                    return;
                }
                continue;
            }
            if (!Inventory.isFull() && findLoot(this.bot) !== null) {
                await lootBurst(this.bot);
                continue;
            }

            // Why: with no target held, the giant already on us is the fight the engine will accept, so it takes the hold. Several can face us at once, so the shared pick order decides between them, as in the re-pick below.
            // Why: faceEntity flickers and several giants can face us at once, so a held target is never traded on it. The stall re-pick below, which also prefers the giant on us, owns later switches.
            const attacker = this.bot.targetIdx === null ? giants.filter(g => g.targetsMe() && inAttackRange(g)).sort(compareGiants)[0] : undefined;
            if (attacker) {
                this.skip.delete(attacker.index);
                if (!(await this.attack(attacker))) return;
                this.bot.log(`fire giant ${attacker.index} is on us — switching to it`);
                this.hold(attacker);
            }

            // Why: you stay in combat with a giant until one of you dies, so re-clicking a live target is noise.
            // Why: Game.inCombat() reads our own combat bar, which never lights up while safespotting, so the target is held instead.
            // Why: the hold breaks early on a random event, a hit landing on us, or the giant's health changing, which proves we are connecting and resets the clock.
            const live = this.bot.targetIdx === null ? undefined : giants.find(g => g.index === this.bot.targetIdx);
            if (live && live.targetsAnotherPlayer()) {
                this.bot.log(`giant ${live.index} was taken by another player — finding another`);
                this.skip.set(live.index, performance.now() + TAKEN_SKIP_MS);
                this.bot.targetIdx = null;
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
                    if (kit.buryBones && (await buryOneInFight('Big bones'))) {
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
                this.bot.targetIdx = null;
            }
            const candidates = giants.filter(g => inAttackRange(g) && (!usesSafespot() || (this.skip.get(g.index) ?? 0) < now));
            const target = candidates.sort(compareGiants)[0];
            if (!target) {
                if (!giants.length) {
                    if (usesSafespot()) await this.waitForGiants(now);
                    return;
                }
                await Execution.delayTicks(1);
                continue;
            }

            const tierBefore = retreated;
            if (target.index !== this.bot.targetIdx) {
                this.bot.log(`engaging fire giant ${target.index} at ${target.tile().x},${target.tile().z} (d=${target.distance()})`);
            } else {
                this.bot.log(`giant ${target.index} stalled — re-issuing the attack`);
            }
            if (!(await this.attack(target))) return;
            this.hold(target);
            await Execution.delayUntil(() => (usesSafespot() && !atSafespot()) || !fieldGiants(this.bot).some(g => g.index === target.index), 1200);
            if (usesSafespot() && !atSafespot()) {
                // Why: a tier switch moves us one tile on purpose, so it is not the giant dragging us and the target is kept.
                if (retreated !== tierBefore) {
                    this.bot.log(`safespot tier changed mid-fight — keeping giant ${target.index}`);
                    continue;
                }
                this.skip.set(target.index, now + 8000);
                this.bot.log(`giant ${target.index} pulled us off the safespot — skipping it for 8s`);
                this.bot.targetIdx = null;
                continue;
            }
        }
    }
}

export default class FireGiant extends GiantBot {
    override async onStart(): Promise<void> {
        await waitForPlayerTile();

        kit.configure(this.settings, DEFAULT_LOOT);
        RUNE_BUFFER = this.settings.num('runeBuffer', 500);
        SAFESPOT = this.settings.tile('safespotTile', DEFAULT_SAFESPOT);
        SAFESPOT_FALLBACK = this.settings.tile('safespotFallbackTile', DEFAULT_SAFESPOT_FALLBACK);
        this.targetIdx = null;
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

        this.beginHunt();

        this.log(`FireGiant — style ${kit.style}${kit.style !== 'melee' ? ` w/ ${kit.weapon}` : ''}${kit.style === 'mage' ? ` (${kit.spell})` : ''}, food '${kit.foodName}' (smart-eat, panic<${Math.round(kit.panicHp * 100)}%), spot ${anchor()}, escape ${TELE.name} tele, bank ${BANK_TILE}${kit.buryBones ? ', burying big bones' : ''}`);

        this.add(
            new Parked(this),
            new ContinueDialog(),
            new Eat(this),
            new GearEquip(this, kit, 'merge'),
            new SetAttackStyle(this, kit),
            new ArmAutocast(this, kit),
            new PanicBank(this, kit, bankRoutine),
            new BuryBones(this, kit),
            new BankRun(this),
            new LootCorpse(this),
            new EnterDungeon(this),
            new WalkToSpot(this),
            new ReturnToSafespot(this),
            new Fight(this, kit.style !== 'mage' && this.settings.bool('useSpecial', true))
        );

        checkPrereqs(this);
    }

    override failureEvidence(): Record<string, unknown> {
        return {
            action: this.status, target: this.targetIdx, style: kit.style, weapon: kit.weapon, ammo: kit.ammoLeft(),
            food: kit.foodCount(), giants: fieldGiants(this).map(g => ({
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

    override onPaint(ctx: CanvasRenderingContext2D): void {
        this.outlineTarget(ctx);
        const p = this.paintGiant(ctx, kit, { name: 'FireGiant', tabId: 'fg', accent: '#e08b5a', ammoLabel: 'Ammo' });
        ScriptRunner.paintControls(p);
        p.end();
    }
}

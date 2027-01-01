import { customStep, talkTo, waitForJournal, waitStep } from '../engine/questSteps.js';
import { Modals } from '../../../ui/widgets/Modals.js';
import { findSceneTarget } from '../exec/prompts.js';
import { BankTeleport, bankTeleportSpec, bankTeleportSupplies } from '../../../bank/BankTeleport.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import Tile from '../../../../geometry/Tile.js';
import { Equipment } from '../../../equipment/Equipment.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { Skills } from '../../../skills/Skills.js';
import { GroundItems } from '../../../grounditems/GroundItems.js';
import { Locs } from '../../../locs/Locs.js';
import { Npcs } from '../../../npcs/Npcs.js';
import { Sustain } from '../../../sustain/Sustain.js';
import { Traversal } from '../../../walking/Traversal.js';
import { questRecord } from '../data/quests.js';
import { bankedName as banked, hasName as held, heldName as heldCount, wornName as worn } from '../engine/snapshotItems.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../engine/types.js';
import { talkThrough, type NpcStop } from '../exec/primitives.js';
import { fightFromCover } from '../coverFight.js';
import { COVERS } from '../fight/covers.js';
import { foeByNpc } from '../fight/melee.js';
import { foodBites } from '../fight/model.js';
import { fightAccount, planFight } from '../fight/plan.js';
import { FOOD_FLOAT, QuestFood } from '../food.js';
import { strikesFor, strikesLeft } from '../strike.js';
import { defeatTreeSpirit } from './lostcityCombat.js';
import { dropProtected } from '../engine/dropGuard.js';

export const LOST_CITY_STAGE = {
    NOT_STARTED: 0,
    STARTED: 1,
    SPOKEN_TO_SHAMUS: 2,
    SPIRIT_DEFEATED: 3,
    BRANCH_CUT: 4,
    STAFF_MADE: 5,
    COMPLETE: 6
} as const;

export function parseLostCityJournal(lines: readonly string[] | string): number | undefined {
    const text = (typeof lines === 'string' ? lines : lines.join(' '))
        .replace(/@[a-z0-9]{3}@/gi, ' ')
        .replace(/[|\s]+/g, ' ')
        .trim()
        .toLowerCase();

    // Why: later journal entries repeat earlier history, so check the newest first.
    if (text.includes('quest complete!')) return LOST_CITY_STAGE.COMPLETE;
    if (text.includes('crafted a dramen staff')) return LOST_CITY_STAGE.STAFF_MADE;
    if (text.includes('i should craft the branch from the tree into a staff')) return LOST_CITY_STAGE.BRANCH_CUT;
    if (text.includes('with the spirit defeated i can cut a branch')) return LOST_CITY_STAGE.SPIRIT_DEFEATED;
    if (text.includes('i can find a dramen tree')) return LOST_CITY_STAGE.SPOKEN_TO_SHAMUS;
    if (text.includes('apparently there is a leprechaun')) return LOST_CITY_STAGE.STARTED;
    if (text.includes('i can start this quest')) return LOST_CITY_STAGE.NOT_STARTED;
    return undefined;
}

async function readLostCityStage(): Promise<number | undefined> {
    const status = Quests.status('Lost City');
    if (status === 'complete') return LOST_CITY_STAGE.COMPLETE;
    if (status === 'notStarted') return LOST_CITY_STAGE.NOT_STARTED;
    if (status !== 'inProgress') return undefined;

    const lines = await Quests.journal('Lost City');
    const stage = parseLostCityJournal(lines);
    await Modals.closeIfOpen();
    return stage;
}

const KNIFE = 'Knife';
const BRANCH = 'Dramen branch';
const STAFF = 'Dramen staff';
export const LOST_CITY_FOOD_TARGET = FOOD_FLOAT;
export const LOST_CITY_STAFF_TARGET = 5;
const QUEST_RUNES = ['air rune', 'mind rune', 'water rune', 'earth rune', 'fire rune', 'law rune'];
/** Teleports out of the dungeon, the one that lands nearer the Zanaris shed first. */
const WAYS_OUT = ['Lumbridge', 'Varrock'];
const AXES = ['Rune axe', 'Adamant axe', 'Mithril axe', 'Black axe', 'Steel axe', 'Iron axe', 'Bronze axe'];
const DUNGEON_AXES = ['Iron axe', 'Bronze axe'];

const SHAMUS_TREE_ID = 2409;
const DRAMEN_TREE_ID = 1292;
const MAGIC_DOOR_ID = 2407;
const SHAMUS_ID = 654;
const ENTRANA_ZOMBIE_ID = 76;
const TREE_SPIRIT_ID = 655;
/** Why: a zombie leaves an axe in two deaths of five, so five of them leave one account in twelve without. */
const AXE_ZOMBIES = 5;

const DRAYNOR_BANK = new Tile(3093, 3243, 0);
const KNIFE_SPAWN = new Tile(3224, 3202, 0);
const BOB_AXES = { npc: 'Bob', anchor: new Tile(3232, 3203, 0) };
const SHAMUS_TREE = new Tile(3138, 3212, 0);
const PORT_SARIM_MONK = new Tile(3046, 3235, 0);
const ENTRANA_LANDING = new Tile(2834, 3334, 0);
const ENTRANA_LADDER = new Tile(2820, 3374, 0);
const DUNGEON_ARRIVAL = new Tile(2822, 9774, 0);
const ZOMBIES = new Tile(2846, 9761, 0);
const DRAMEN_TREE = new Tile(2860, 9734, 0);
const MAGIC_DOOR_APPROACH = new Tile(2873, 9750, 0);
const SHED_OUTSIDE = new Tile(3201, 3169, 0);

const WARRIOR: NpcStop = {
    npc: 'Warrior',
    anchor: new Tile(3145, 3202, 0),
    leash: 7,
    prefer: [
        'What are you camped here for?',
        "Who's Zanaris?",
        "If it's hidden how are you planning to find it?",
        "Looks like you don't know either."
    ]
};

const PORT_MONK: NpcStop = {
    npc: 'Monk of Entrana',
    anchor: PORT_SARIM_MONK,
    leash: 8,
    prefer: ["Yes, okay, I'm ready to go."]
};

type LostCityArea = 'dungeon' | 'entranaShip' | 'entrana' | 'zanaris' | 'mainland' | 'unknown';

export function lostCityArea(tile: QuestSnapshot['tile']): LostCityArea {
    if (!tile) {
        return 'unknown';
    }
    if (tile.x >= 3150 && tile.x <= 3300 && tile.z >= 9450 && tile.z <= 9700) {
        return 'zanaris';
    }
    if (tile.x >= 2790 && tile.x <= 2900 && tile.z >= 9650 && tile.z <= 9850) {
        return 'dungeon';
    }
    if (tile.x >= 2790 && tile.x <= 2880 && tile.z >= 3290 && tile.z <= 3391) {
        return tile.level > 0 ? 'entranaShip' : 'entrana';
    }
    return 'mainland';
}

const hasAxe = (snap: QuestSnapshot): boolean => AXES.some(name => held(snap, name) || worn(snap, name));
const wornAxe = (snap: QuestSnapshot): boolean => AXES.some(name => worn(snap, name));

function heldAxe(snap: QuestSnapshot): string | null {
    return AXES.find(name => held(snap, name)) ?? null;
}

function bankAxe(snap: QuestSnapshot): string | null {
    return AXES.find(name => banked(snap, name) > 0) ?? null;
}

function selectedFood(): string | null {
    const food = QuestFood.name?.trim();
    return food ? food : null;
}

function withdraw(items: { name: string; qty: number }[]): QuestStep {
    return { kind: 'withdraw', items, bank: DRAYNOR_BANK };
}

function scanBank(): QuestStep {
    return { kind: 'scanBank', bank: DRAYNOR_BANK };
}

function mainlandKeep(): string[] {
    const food = selectedFood()?.toLowerCase();
    return [...QUEST_RUNES, 'knife', ...AXES.map(name => name.toLowerCase()), 'dramen branch', 'dramen staff', 'coins', ...(food ? [food] : [])];
}

function makeAcquisitionSpace(snap: QuestSnapshot, slots: number): QuestStep | null {
    if (snap.freeSlots === undefined || snap.freeSlots >= slots) {
        return null;
    }
    const keep = mainlandKeep();
    const disposable = [...snap.inv.keys()].some(name => !keep.includes(name));
    return disposable
        ? { kind: 'deposit', keep, bank: DRAYNOR_BANK, exactKeep: true }
        : waitStep(`need ${slots} free inventory slot${slots === 1 ? '' : 's'} for Lost City items`);
}

function sourceKnife(snap: QuestSnapshot): QuestStep | null {
    if (held(snap, KNIFE)) {
        return null;
    }
    const space = makeAcquisitionSpace(snap, 1);
    if (space) {
        return space;
    }
    if (!snap.bankKnown) {
        return scanBank();
    }
    if (banked(snap, KNIFE) > 0) {
        return withdraw([{ name: KNIFE, qty: 1 }]);
    }
    return { kind: 'grabGround', item: KNIFE, anchor: KNIFE_SPAWN, waitIfMissing: true };
}

function sourceMainlandAxe(snap: QuestSnapshot): QuestStep | null {
    if (hasAxe(snap)) {
        return null;
    }
    const space = makeAcquisitionSpace(snap, 1);
    if (space) {
        return space;
    }
    if (!snap.bankKnown) {
        return scanBank();
    }
    const axe = bankAxe(snap);
    if (axe) {
        return withdraw([{ name: axe, qty: 1 }]);
    }
    if ((snap.inv.get('coins') ?? 0) < 100) {
        if (banked(snap, 'Coins') > 0) {
            return withdraw([{ name: 'Coins', qty: Math.min(1000, banked(snap, 'Coins')) }]);
        }
        return waitStep('need coins for an axe from Bob');
    }
    return { kind: 'buy', item: 'Bronze axe', qty: 1, shop: BOB_AXES, estGp: 100 };
}

function entranaKeep(): string[] {
    const food = selectedFood()?.toLowerCase();
    return [...QUEST_RUNES, 'knife', 'coins', ...(food ? [food] : [])];
}

function hasEntranaSpillover(snap: QuestSnapshot): boolean {
    const keep = entranaKeep();
    return [...snap.inv.keys()].some(name => !keep.includes(name));
}

async function unequipAll(_log: (m: string) => void): Promise<boolean> {
    for (const item of Equipment.items()) {
        if (item.name && !(await Equipment.unequip(item.name))) {
            return false;
        }
    }
    return Equipment.items().length === 0;
}

function sourceCombatFood(snap: QuestSnapshot): QuestStep | null {
    const food = selectedFood();
    if (!food) {
        return waitStep('select a food item for the Lost City fights');
    }
    const missing = LOST_CITY_FOOD_TARGET - heldCount(snap, food);
    if (missing <= 0) {
        return null;
    }
    if (!snap.bankKnown) {
        return scanBank();
    }
    const inBank = banked(snap, food);
    if (inBank < missing) {
        return waitStep(`need ${missing - inBank} more ${food} in the bank (${LOST_CITY_FOOD_TARGET} combat food total)`);
    }
    const space = makeAcquisitionSpace(snap, missing);
    if (space) {
        return space;
    }
    return withdraw([{ name: food, qty: missing }]);
}

/** Top up toward `target` HP fraction before a fight. Keep it under 1.0; the old 0.9 burned food on tiny heals (#393). */
async function restoreWithSelectedFood(target: number): Promise<void> {
    for (let i = 0; i < LOST_CITY_FOOD_TARGET && Skills.hpFraction() < target; i++) {
        const beforeHp = Skills.effective('hitpoints');
        await Sustain.run();
        if (Skills.effective('hitpoints') <= beforeHp) {
            return;
        }
    }
}

async function waitOutCombat(timeoutMs: number): Promise<boolean> {
    const deadline = performance.now() + timeoutMs;
    while (Game.inCombat() && performance.now() < deadline) {
        await Sustain.run();
        await Execution.delayTicks(1);
    }
    return !Game.inCombat();
}

async function revealAndTalkShamus(log: (m: string) => void): Promise<boolean> {
    let shamus = Npcs.query().where(n => n.id === SHAMUS_ID).within(30).nearest();
    if (!shamus) {
        if (!(await Traversal.walkResilient(SHAMUS_TREE, { radius: 2, attempts: 3, timeoutMs: 90_000, log }))) {
            return false;
        }
        const tree = Locs.query().where(l => l.id === SHAMUS_TREE_ID).action('Chop').within(8).nearest();
        if (!tree) {
            log('no Lost City tree to Chop at the adventurer camp');
            return false;
        }
        if (!(await tree.interact('Chop'))) {
            return false;
        }
        await Execution.delayUntil(() => Npcs.query().where(n => n.id === SHAMUS_ID).within(30).nearest() !== null, 8000);
        shamus = Npcs.query().where(n => n.id === SHAMUS_ID).within(30).nearest();
    }
    if (!shamus) {
        return false;
    }
    return talkThrough('Shamus', ['How does it fit in a shed then?'], log);
}

async function disembarkEntrana(log: (m: string) => void): Promise<boolean> {
    const plank = Locs.query().name('Gangplank').action('Cross').within(10).nearest();
    if (!plank) {
        log('no Entrana Gangplank to Cross from the ship');
        return false;
    }
    if (!(await plank.interact('Cross'))) {
        return false;
    }
    return Execution.delayUntil(() => {
        const tile = Game.tile();
        return tile !== null && tile.level === 0 && ENTRANA_LANDING.distanceTo(tile) <= 8;
    }, 10_000);
}

async function descendEntrana(log: (m: string) => void): Promise<boolean> {
    if (!(await Traversal.walkResilient(ENTRANA_LADDER, { radius: 2, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    if (!(await talkThrough('Cave monk', ['Well that is a risk I will have to take.'], log))) {
        return false;
    }
    return Execution.delayUntil(() => {
        const tile = Game.tile();
        return tile !== null && DUNGEON_ARRIVAL.distanceTo(tile) <= 8;
    }, 12_000);
}

function liveHasDungeonAxe(): boolean {
    return DUNGEON_AXES.some(name => Inventory.contains(name) || Equipment.contains(name));
}

async function takeDungeonAxe(): Promise<boolean> {
    if (Inventory.isFull()) {
        const keep = mainlandKeep();
        const junk = Inventory.items().find(item => item.name !== null
            && !keep.includes(item.name.toLowerCase())
            && dropProtected(item.id, 'zanaris') === null
            && item.actions().some(op => op.toLowerCase() === 'drop'));
        if (junk) {
            await junk.interact('Drop');
            await Execution.delayUntil(() => !Inventory.isFull(), 3000);
        }
    }
    const drop = GroundItems.query().name(...DUNGEON_AXES).within(20).nearest();
    if (!drop) {
        return false;
    }
    if (!(await drop.interact('Take'))) {
        return false;
    }
    return Execution.delayUntil(liveHasDungeonAxe, 8000);
}

/** Whether the bare hands Entrana lets in win the axe with the food carried; true while a level is unread. */
function fistsWin(snap: QuestSnapshot): boolean {
    const zombie = foeByNpc(ENTRANA_ZOMBIE_ID)!;
    const me = fightAccount(snap, zombie, []);
    return !me || planFight({ foe: { ...zombie, hitpoints: AXE_ZOMBIES * zombie.hitpoints } }, me, foodBites(snap.inv, [selectedFood() ?? ''])).ok;
}

const shootsZombies = (snap: QuestSnapshot): boolean => !fistsWin(snap) && strikesLeft(snap);

async function shootZombie(log: (m: string) => void): Promise<boolean> {
    if (liveHasDungeonAxe() || (await takeDungeonAxe())) {
        return true;
    }
    await fightFromCover({ what: 'Entrana zombie', cover: COVERS.entranaZombie, guard: 600, log });
    return takeDungeonAxe();
}

async function acquireDungeonAxe(log: (m: string) => void): Promise<boolean> {
    if (liveHasDungeonAxe() || (await takeDungeonAxe())) {
        return true;
    }
    if (Game.inCombat()) {
        await waitOutCombat(120_000);
        return takeDungeonAxe();
    }
    if (!(await Traversal.walkResilient(ZOMBIES, { radius: 7, attempts: 3, timeoutMs: 90_000, log }))) {
        return false;
    }
    if (await takeDungeonAxe()) {
        return true;
    }
    const zombie = await findSceneTarget(() => Npcs.query()
        .where(n => n.id === ENTRANA_ZOMBIE_ID && !n.inCombat && !n.targetsAnotherPlayer())
        .action('Attack')
        .within(15)
        .nearest(), 2);
    if (!zombie) {
        log('waiting for an available Entrana Zombie');
        return false;
    }
    await restoreWithSelectedFood(0.7);
    if (!(await zombie.interact('Attack'))) {
        return false;
    }
    await Execution.delayUntil(() => Game.inCombat() || !zombie.valid(), 5000);
    await waitOutCombat(120_000);
    return takeDungeonAxe();
}

async function chopBranch(log: (m: string) => void): Promise<boolean> {
    if (Inventory.isFull()) {
        const keep = mainlandKeep();
        const junk = Inventory.items().find(item => item.name !== null
            && !keep.includes(item.name.toLowerCase())
            && dropProtected(item.id, 'zanaris') === null
            && item.actions().some(op => op.toLowerCase() === 'drop'));
        const food = selectedFood()?.toLowerCase();
        const item = junk ?? (food ? Inventory.items().find(item => item.name?.toLowerCase() === food
            && item.actions().some(op => op.toLowerCase() === 'eat')) : undefined);
        if (!item || !(await item.interact(junk ? 'Drop' : 'Eat'))) {
            log('inventory is full and has no disposable item or food for the Dramen branch');
            return false;
        }
        if (!(await Execution.delayUntil(() => !Inventory.isFull(), 3000))) return false;
    }
    if (!(await Traversal.walkResilient(DRAMEN_TREE, { radius: 3, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    const before = Inventory.count(BRANCH);
    const tree = Locs.query().where(l => l.id === DRAMEN_TREE_ID).action('Chop down').within(8).nearest();
    if (!tree) {
        log('no Dramen tree to cut a branch from');
        return false;
    }
    if (!(await tree.interact('Chop down'))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.count(BRANCH) > before, 10_000);
}

// Why: the Magic door lets out at level 32 of the Wilderness, where a death costs the staves.
async function teleportOut(log: (m: string) => void): Promise<boolean> {
    if (!Traversal.teleportsEnabled()) return false;
    for (const name of WAYS_OUT) {
        if (await BankTeleport.cast(name, log)) return true;
    }
    return false;
}

async function leaveDungeon(log: (m: string) => void): Promise<boolean> {
    if (await teleportOut(log)) return true;
    if (Game.inCombat()) {
        await Execution.delayUntil(() => !Game.inCombat(), 120_000);
        return false;
    }
    // Walk to the tile west of the portal then interact; targeting the portal tile makes the navigator treat its one-way teleport as a door edge.
    if (!(await Traversal.walkResilient(MAGIC_DOOR_APPROACH, { radius: 0, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    const door = Locs.query().where(l => l.id === MAGIC_DOOR_ID).action('Open').within(3).nearest();
    if (!door) {
        log('no Magic door to leave the Entrana dungeon');
        return false;
    }
    if (!(await door.interact('Open'))) {
        return false;
    }
    return Execution.delayUntil(() => {
        const tile = Game.tile();
        return tile !== null && lostCityArea(tile) !== 'dungeon';
    }, 12_000);
}

async function enterZanaris(log: (m: string) => void): Promise<boolean> {
    if (!(await Traversal.walkResilient(SHED_OUTSIDE, { radius: 1, attempts: 4, timeoutMs: 300_000, log }))) {
        return false;
    }
    const door = Locs.query().where(l => l.id === 2406).action('Open').within(5).nearest();
    if (!door) {
        log('no Lost City shed Door to Open');
        return false;
    }
    if (!(await door.interact('Open'))) {
        return false;
    }
    return Execution.delayUntil(() => lostCityArea(Game.tile()) === 'zanaris', 15_000);
}

async function sailToEntrana(log: (m: string) => void): Promise<boolean> {
    if (!(await Traversal.walkResilient(PORT_SARIM_MONK, { radius: 3, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    if (!(await talkThrough(PORT_MONK.npc, PORT_MONK.prefer, log))) {
        return false;
    }
    return Execution.delayUntil(() => {
        const tile = Game.tile();
        const area = lostCityArea(tile);
        return area === 'entrana' || area === 'entranaShip';
    }, 30_000);
}

function mainlandTools(snap: QuestSnapshot): QuestStep | null {
    return sourceKnife(snap) ?? sourceMainlandAxe(snap);
}

function sourceStrikeRunes(snap: QuestSnapshot): QuestStep | null {
    const zombies = fistsWin(snap) ? [] : Array.from({ length: AXE_ZOMBIES }, () => ({ npc: ENTRANA_ZOMBIE_ID }));
    const spirit = snap.stage === LOST_CITY_STAGE.SPOKEN_TO_SHAMUS ? [{ npc: TREE_SPIRIT_ID }] : [];
    const foes = [...zombies, ...spirit];
    return foes.length > 0 ? strikesFor(snap, foes, entranaKeep()) : null;
}

/** The runes for a teleport out when the level, the bank and the pack allow one; null otherwise, since the Magic door stays open. */
function sourceTeleportRunes(snap: QuestSnapshot): QuestStep | null {
    if (!snap.bankKnown || !Traversal.teleportsEnabled()) return null;
    for (const name of WAYS_OUT) {
        const level = bankTeleportSpec(name)?.requires?.skills?.find(skill => skill.name === 'magic')?.level ?? Infinity;
        if ((snap.magic ?? 1) < level) continue;
        const missing = bankTeleportSupplies(name)
            .map(({ item, count }) => ({ name: item, qty: count - heldCount(snap, item) }))
            .filter(({ qty }) => qty > 0);
        if (missing.length === 0) return null;
        const stacks = missing.filter(rune => !held(snap, rune.name)).length;
        if (stacks <= (snap.freeSlots ?? 28) && missing.every(rune => banked(snap, rune.name) >= rune.qty)) {
            return withdraw(missing);
        }
    }
    return null;
}

function travelToDungeon(snap: QuestSnapshot): QuestStep {
    const area = lostCityArea(snap.tile);
    if (area === 'entranaShip') {
        return customStep('disembark on Entrana', disembarkEntrana);
    }
    if (area === 'entrana') {
        return customStep('descend the one-way Entrana ladder', descendEntrana);
    }
    if (area === 'mainland') {
        const knife = sourceKnife(snap);
        if (knife) {
            return knife;
        }
        if (hasEntranaSpillover(snap)) {
            return { kind: 'deposit', keep: entranaKeep(), bank: DRAYNOR_BANK, exactKeep: true };
        }
        if (snap.worn.size > 0) {
            return customStep('remove Entrana-restricted equipment', unequipAll);
        }
        const food = sourceCombatFood(snap);
        if (food) {
            return food;
        }
        return sourceStrikeRunes(snap) ?? sourceTeleportRunes(snap) ?? customStep('sail from Port Sarim to Entrana', sailToEntrana);
    }
    return waitStep('locating the Entrana route');
}

function dungeonWork(snap: QuestSnapshot, stage: number): QuestStep {
    if (!hasAxe(snap)) {
        return shootsZombies(snap)
            ? customStep('shoot Entrana Zombies for an axe', shootZombie)
            : customStep('get an axe from Entrana Zombies', acquireDungeonAxe);
    }
    if (!wornAxe(snap)) {
        return { kind: 'equip', item: heldAxe(snap)! };
    }
    if (stage === LOST_CITY_STAGE.SPOKEN_TO_SHAMUS) {
        if (!strikesLeft(snap)) return customStep('leave the dungeon for more Strike runes', leaveDungeon);
        return {
            kind: 'custom', name: 'defeat the Tree Spirit',
            run: log => defeatTreeSpirit(log, async () => (await readLostCityStage() ?? 0) >= LOST_CITY_STAGE.SPIRIT_DEFEATED)
        };
    }
    return customStep('cut a Dramen branch', chopBranch);
}

function localStaffCount(snap: QuestSnapshot): number {
    return heldCount(snap, STAFF) + (worn(snap, STAFF) ? 1 : 0);
}

function localStaffMaterials(snap: QuestSnapshot): number {
    return localStaffCount(snap) + heldCount(snap, BRANCH);
}

function knownStaffMaterials(snap: QuestSnapshot): number {
    return localStaffMaterials(snap) + banked(snap, STAFF) + banked(snap, BRANCH);
}

function craftHeldBranch(snap: QuestSnapshot, area: LostCityArea): QuestStep {
    const knife = sourceKnife(snap);
    if (knife) {
        return area === 'dungeon' ? customStep('leave the dungeon to replace the Knife', leaveDungeon) : knife;
    }
    return { kind: 'useOn', item: KNIFE, targetKind: 'item', target: BRANCH, anchor: DRAMEN_TREE, product: STAFF };
}

function bankedStaffMaterialsToWithdraw(snap: QuestSnapshot): { name: string; qty: number }[] | null {
    let missing = LOST_CITY_STAFF_TARGET - localStaffMaterials(snap);
    if (missing <= 0) {
        return [];
    }

    const staffs = Math.min(missing, banked(snap, STAFF));
    missing -= staffs;
    const branches = Math.min(missing, banked(snap, BRANCH));
    missing -= branches;
    if (missing > 0) {
        return null;
    }
    return [...(staffs > 0 ? [{ name: STAFF, qty: staffs }] : []), ...(branches > 0 ? [{ name: BRANCH, qty: branches }] : [])];
}

function finishFiveStaves(snap: QuestSnapshot, stage: number, area: LostCityArea): QuestStep {
    if (area === 'zanaris') {
        return waitStep('waiting for Lost City completion');
    }

    if (area === 'dungeon') {
        if (knownStaffMaterials(snap) < LOST_CITY_STAFF_TARGET) {
            return dungeonWork(snap, stage);
        }
        if (held(snap, BRANCH)) {
            return craftHeldBranch(snap, area);
        }
        return customStep('leave the Entrana dungeon', leaveDungeon);
    }

    if (area !== 'mainland') {
        return travelToDungeon(snap);
    }

    // A normal run leaves the dungeon with all 5 local, so skip the bank detour that would only confirm nothing is needed.
    if (localStaffMaterials(snap) >= LOST_CITY_STAFF_TARGET) {
        if (held(snap, BRANCH)) {
            return craftHeldBranch(snap, area);
        }
        if (!worn(snap, STAFF)) {
            return { kind: 'equip', item: STAFF };
        }
        return customStep('enter Zanaris through the swamp shed', enterZanaris);
    }
    if (!snap.bankKnown) {
        return scanBank();
    }

    if (knownStaffMaterials(snap) < LOST_CITY_STAFF_TARGET) {
        return travelToDungeon(snap);
    }
    if (held(snap, BRANCH)) {
        return craftHeldBranch(snap, area);
    }

    const materials = bankedStaffMaterialsToWithdraw(snap);
    if (materials && materials.length > 0) {
        if (materials.some(item => item.name === BRANCH) && !held(snap, KNIFE)) {
            const knife = sourceKnife(snap);
            if (knife) {
                return knife;
            }
        }
        const slots = materials.reduce((sum, item) => sum + item.qty, 0);
        const space = makeAcquisitionSpace(snap, slots);
        if (space) {
            return space;
        }
        return withdraw(materials);
    }

    if (localStaffCount(snap) < LOST_CITY_STAFF_TARGET) {
        return waitStep(`recovering ${LOST_CITY_STAFF_TARGET} Dramen staves`);
    }
    if (!worn(snap, STAFF)) {
        return { kind: 'equip', item: STAFF };
    }
    return customStep('enter Zanaris through the swamp shed', enterZanaris);
}

export function decide(snap: QuestSnapshot): QuestStep {
    if (snap.journal === 'complete' || (snap.stage ?? 0) >= LOST_CITY_STAGE.COMPLETE) {
        return { kind: 'done' };
    }
    if (snap.journal === 'unknown') {
        return waitForJournal();
    }

    const stage = snap.stage;
    if (stage === undefined) {
        return waitStep('Lost City journal stage unavailable');
    }
    const area = lostCityArea(snap.tile);

    if (stage === LOST_CITY_STAGE.NOT_STARTED) {
        const tool = mainlandTools(snap);
        return tool ?? talkTo(WARRIOR);
    }

    if (stage === LOST_CITY_STAGE.STARTED) {
        const tool = mainlandTools(snap);
        return tool ?? customStep('reveal Shamus and learn about the staff', revealAndTalkShamus);
    }

    if (stage === LOST_CITY_STAGE.SPOKEN_TO_SHAMUS || stage === LOST_CITY_STAGE.SPIRIT_DEFEATED) {
        if (area === 'dungeon') {
            return dungeonWork(snap, stage);
        }
        return travelToDungeon(snap);
    }

    if (stage === LOST_CITY_STAGE.BRANCH_CUT || stage === LOST_CITY_STAGE.STAFF_MADE) {
        return finishFiveStaves(snap, stage, area);
    }

    return waitStep(`unrecognized Lost City stage ${stage}`);
}

export const lostcity: QuestModule = {
    autoRetaliate: snap => lostCityArea(snap.tile) !== 'dungeon' || (!hasAxe(snap) && !shootsZombies(snap)),
    record: questRecord('zanaris'),
    bank: DRAYNOR_BANK,
    grind: ['Zombie', 'Tree spirit'],
    tools: ['knife', 'axe', 'dramen branch', 'dramen staff'],
    ownsInventory: true,
    // 0.9 burned food during the tree spirit fight (Sustain every tick) (#393).
    sustain: { foods: [], eatBelowHp: 0.5 },
    readStage: readLostCityStage,
    decide
};

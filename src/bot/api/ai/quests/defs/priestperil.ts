import { liveQuestPickaxe } from '../pickaxe.js';
import { customStep, journalStep, talkTo } from '../engine/questSteps.js';
import { dropOf, fightByHand, takeDrop } from '../exec/openFight.js';
import { findSceneTarget } from '../exec/prompts.js';
import { foeByNpc } from '../fight/melee.js';
import { rowRations, type PlannedFight } from '../fight/plan.js';
import { PACKED_FOODS, QUEST_RATIONS } from '../food.js';
import { questProgressAt, readQuestJournal, type JournalCache } from '../journalReader.js';
import { matchJournal, normalizeJournal } from '../journalText.js';
import { kitStep } from '../kit.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import { ChatDialog } from '../../../ui/dialogue/ChatDialog.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { Locs } from '../../../locs/Locs.js';
import { Npcs } from '../../../npcs/Npcs.js';
import Tile from '../../../../geometry/Tile.js';
import { inEssMine } from '../../../map/regions.js';
import { Bank } from '../../../bank/Bank.js';
import { driveDialog, gotoNpc, isUnderground, talkThrough, walkWithHops, type LadderHop, type NpcStop } from '../exec/primitives.js';
import { executeStep, openBankLeg } from '../exec/steps.js';
import type { QuestModule, QuestProgress, QuestSnapshot, QuestStep } from '../engine/types.js';
import type { QuestStatus } from '../../../ui/questlog/Quests.js';
import { questRecord } from '../data/quests.js';

const GOLDEN_KEY_ID = 2944;
const IRON_KEY_ID = 2945;
const MURKY_ID = 2953;
const BLESSED_ID = 2954;
const DOG_NPC_ID = 1047;
const MONK3_NPC_ID = 1046;

/** `%priestperil`; from the mausoleum on it counts the essence. */
export const PP_STAGE = {
    NOT_STARTED: 0,
    STARTED: 1,
    KILL_DOG: 2,
    DOG_KILLED: 3,
    RETURN: 4,
    FIND_KEY: 5,
    FREED: 6,
    WATER_POURED: 7,
    MAUSOLEUM: 8,
    ESSENCE: 10,
    COMPLETE: 60
} as const;

// Why: the journal strikes out what is done and goes on below it, so the last line of a stage names it, newest first.
const JOURNAL_STAGES: readonly (readonly [string, number])[] = [
    ['i need to bring drezel fifty rune essences', PP_STAGE.ESSENCE],
    ['i should head downstairs to the monument', PP_STAGE.MAUSOLEUM],
    ['i should speak to drezel again', PP_STAGE.WATER_POURED],
    ['i still have to do something about that vampire', PP_STAGE.FREED],
    ['i need to find the key to his cell', PP_STAGE.FIND_KEY],
    ['i must return to the temple', PP_STAGE.RETURN],
    ['i should tell king roald', PP_STAGE.DOG_KILLED],
    ['has asked me to kill it', PP_STAGE.KILL_DOG],
    ['i should head there and investigate', PP_STAGE.STARTED]
];

export const parsePriestPerilJournal = (lines: readonly string[] | string): QuestProgress | undefined =>
    matchJournal(normalizeJournal(lines), JOURNAL_STAGES, []);

const journalCache: JournalCache<QuestProgress> = {};

/** The Temple guardian: no spell affects it, so it is fought by hand. */
const DOG: PlannedFight = { foe: foeByNpc(DOG_NPC_ID)!, flick: true };
// Why: one of his attacks in four is a spell of up to 8 from beside the account, which Protect from Melee does not stop.
/** The monk who carries the golden key. */
const MONK: PlannedFight = { foe: foeByNpc(MONK3_NPC_ID, { max: 8, share: 1 / 4, lands: 'magic' })!, flick: true };
const FIGHT_GUARD = 1500;

const ROALD: NpcStop = { npc: 'King Roald', anchor: new Tile(3222, 3476, 0), leash: 6, prefer: ['Sure.'] };
const DREZEL_CELL: NpcStop = { npc: 'Drezel', anchor: new Tile(3416, 3489, 2), leash: 3, prefer: [] };
const DREZEL_MAUS: NpcStop = { npc: 'Drezel', anchor: new Tile(3439, 9895, 0), leash: 4, prefer: [] };

const LADDER_TOP = new Tile(3405, 3507, 0);
const TEMPLE_DOOR_OUT = new Tile(3406, 3488, 0);
const TEMPLE_LOBBY = new Tile(3412, 3487, 0);
const DOG_TILE = new Tile(3405, 9902, 0);
const GATE1 = new Tile(3405, 9895, 0);
const GATE2 = new Tile(3431, 9897, 0);
const WELL_STAND = new Tile(3423, 9889, 0);
const CELL_DOOR = new Tile(3415, 3489, 2);
const CELL_DOOR_STAND = new Tile(3414, 3489, 2);
const COFFIN = new Tile(3413, 3486, 2);
const AUBURY_TILE = new Tile(3253, 3402, 0);
const AUBURY_RADIUS = 4;
const VARROCK_EAST_BANK = new Tile(3253, 3420, 0);
const VARROCK_GENERAL = { npc: 'Shop keeper', anchor: new Tile(3218, 3414, 0) };
const BOB = { npc: 'Bob', anchor: new Tile(3232, 3203, 0) };

const MONUMENTS: Tile[] = [
    new Tile(3428, 9890, 0),
    new Tile(3416, 9890, 0),
    new Tile(3423, 9895, 0),
    new Tile(3423, 9884, 0),
    new Tile(3427, 9894, 0),
    new Tile(3427, 9885, 0),
    new Tile(3418, 9894, 0)
];

const HOPS: LadderHop[] = [
    { stand: new Tile(3405, 3506, 0), locName: 'Trapdoor', op: 'Climb-down', open: 'Open', arrive: new Tile(3405, 9907, 0) },
    { stand: new Tile(3405, 9907, 0), locName: 'Ladder', op: 'Climb-up', arrive: LADDER_TOP }
];

const KNOCK_PREFER = ['Roald sent me to check on Drezel.', 'Sure.'];
const CELL_STORY_PREFER = ['Tell me anyway.', 'Yes.'];

const QUEST_NAME = 'Priest in Peril';
const ESSENCE_NEEDED = 50;

const has = (snap: QuestSnapshot, name: string): boolean => (snap.inv.get(name) ?? 0) > 0;
const heldId = (id: number): boolean => Inventory.items().some(i => i.id === id);
const freeSlots = (): number => 28 - Inventory.items().length;
const journalComplete = (): boolean => Quests.status(QUEST_NAME) === 'complete';

async function walkTo(dest: Tile, radius: number, log: (m: string) => void): Promise<boolean> {
    return walkWithHops(dest, radius, HOPS, log);
}

/** Out of the mausoleum by its ladder, for an account still below. */
async function surface(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    return here !== null && (!isUnderground(here) || walkTo(LADDER_TOP, 3, log));
}

async function reachAndTalk(stop: NpcStop, log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(stop.anchor, 2, log))) {
        return false;
    }
    return talkThrough(stop.npc, stop.prefer, log);
}

async function tryOpen(name: string, near: Tile, log: (m: string) => void): Promise<boolean> {
    const closed = () => Locs.query().name(name).action('Open')
        .where(l => l.tile().distanceTo(near) <= 2).nearest();
    const here = Game.tile();
    if (here && here.level === near.level && near.distanceTo(here) <= 10 && closed() === null) {
        return true;
    }
    if (!(await walkTo(near, 3, log))) {
        return false;
    }
    const leaf = closed();
    if (!leaf) {
        return true;
    }
    if (!(await leaf.interact('Open'))) {
        return false;
    }
    return Execution.delayUntil(() => closed() === null, 4000);
}

function insideTemple(t: { x: number; z: number; level: number }): boolean {
    if (t.level >= 1) {
        return true;
    }
    return t.x >= 3409 && t.x <= 3418 && t.z >= 3483 && t.z <= 3493;
}

async function enterTemple(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here && insideTemple(here)) {
        return true;
    }
    if (!(await walkTo(TEMPLE_DOOR_OUT, 1, log))) {
        return false;
    }
    const leaf = Locs.query().name('Large door').action('Open').within(4).nearest();
    if (!leaf) {
        return false;
    }
    if (!(await leaf.interact('Open'))) {
        return false;
    }
    return Execution.delayUntil(() => {
        const t = Game.tile();
        return t !== null && insideTemple(t);
    }, 6000);
}

/** Knocks at the temple door and agrees to kill the dog. */
async function knockLeg(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(TEMPLE_DOOR_OUT, 2, log))) {
        return false;
    }
    const door = Locs.query().name('Large door').action('Knock-at').within(6).nearest();
    if (!door || !(await door.interact('Knock-at'))) {
        return false;
    }
    if (!(await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue(), 5000))) {
        return false;
    }
    log('priestperil: knock dialogue open — driving agree chain');
    return driveDialog(KNOCK_PREFER, log);
}

async function dogLeg(log: (m: string) => void): Promise<boolean> {
    return await walkTo(DOG_TILE, 6, log)
        && fightByHand(DOG, DOG_NPC_ID, { anchor: DOG_TILE, guard: FIGHT_GUARD, retreat: TEMPLE_DOOR_OUT }, log);
}

async function earlyLeg(log: (m: string) => void): Promise<boolean> {
    log('priestperil: early phase — knock, dog, Roald');
    await knockLeg(log);
    await dogLeg(log);
    if (!(await gotoNpc(ROALD, HOPS, log))) {
        return false;
    }
    log('priestperil: reporting to King Roald');
    await talkThrough('King Roald', ROALD.prefer, log);
    return false;
}

async function cellStoryLeg(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(CELL_DOOR_STAND, 2, log))) {
        return false;
    }
    const door = Locs.query().name('Cell door').action('Talk-through').within(5).nearest();
    if (!door) {
        log('priestperil: no Cell door offering Talk-through at the cell');
        return false;
    }
    if (!(await door.interact('Talk-through'))) {
        return false;
    }
    if (!(await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue(), 5000))) {
        return false;
    }
    return driveDialog(CELL_STORY_PREFER, log);
}

/** Kills the monk who carries the golden key, and takes it. */
async function monkHuntLeg(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(TEMPLE_LOBBY, 3, log))) {
        return false;
    }
    if (dropOf(GOLDEN_KEY_ID) === null
        && !(await fightByHand(MONK, MONK3_NPC_ID, { anchor: TEMPLE_LOBBY, guard: FIGHT_GUARD, retreat: TEMPLE_DOOR_OUT }, log))) {
        return false;
    }
    return takeDrop(GOLDEN_KEY_ID, log);
}

async function spineLeg(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here === null) {
        return false;
    }

    if (isUnderground(here)) {
        const dog = Npcs.query().name('Temple guardian').action('Attack').within(20).nearest();
        if (dog && (await dogLeg(log))) {
            if (!(await gotoNpc(ROALD, HOPS, log))) {
                return false;
            }
            await talkThrough('King Roald', ROALD.prefer, log);
            return false;
        }
        if (await tryOpen('Gate', GATE1, log)) {
            if (await tryOpen('Gate', GATE2, log)) {
                return essenceLeg(log);
            }
        }
        await walkTo(TEMPLE_DOOR_OUT, 3, log);
        return false;
    }

    if (!(await enterTemple(log))) {
        log('priestperil: temple door locked (stage < 4) — early phase');
        return earlyLeg(log);
    }
    log('priestperil: inside the temple (stage >= 4)');
    if (await tryOpen('Cell door', CELL_DOOR, log)) {
        return waterLeg(log);
    }
    return monkHuntLeg(log);
}

async function monumentLeg(log: (m: string) => void): Promise<boolean> {
    if (!(await tryOpen('Gate', GATE1, log))) {
        if (!(await enterTemple(log))) {
            return false;
        }
        await cellStoryLeg(log);
        return false;
    }
    for (const t of MONUMENTS) {
        if (heldId(IRON_KEY_ID)) {
            break;
        }
        const key = Inventory.items().find(i => i.id === GOLDEN_KEY_ID);
        if (!key) {
            return false;
        }
        if (!(await walkTo(t, 2, log))) {
            return false;
        }
        const monument = Locs.query().name('Monument')
            .where(l => l.tile().distanceTo(t) <= 2).nearest();
        if (!monument) {
            log(`priestperil: no Monument at (${t.x},${t.z})`);
            continue;
        }
        if (!(await key.useOn(monument))) {
            continue;
        }
        await Execution.delayUntilTicks(() => heldId(IRON_KEY_ID), 3);
    }
    if (heldId(IRON_KEY_ID)) {
        log('priestperil: iron key obtained');
    } else {
        log('priestperil: golden key fit NO monument — iron key already claimed and lost?');
    }
    return false;
}

async function unlockLeg(log: (m: string) => void): Promise<boolean> {
    if (!(await enterTemple(log))) {
        return false;
    }
    if (!(await walkTo(CELL_DOOR_STAND, 2, log))) {
        return false;
    }
    const door = Locs.query().name('Cell door')
        .where(l => l.tile().level === 2 && l.tile().distanceTo(CELL_DOOR) <= 2).nearest();
    const key = Inventory.items().find(i => i.id === IRON_KEY_ID);
    if (!door || !key) {
        return false;
    }
    if (!(await key.useOn(door))) {
        return false;
    }
    await Execution.delayUntil(() => !heldId(IRON_KEY_ID), 8000);
    return false;
}

async function waterLeg(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here === null) {
        return false;
    }

    if (heldId(BLESSED_ID)) {
        if (!(await enterTemple(log))) {
            return false;
        }
        if (!(await walkTo(COFFIN, 3, log))) {
            return false;
        }
        const coffin = Locs.query().name('Coffin')
            .where(l => l.tile().level === 2).within(8).nearest();
        const water = Inventory.items().find(i => i.id === BLESSED_ID);
        if (!coffin || !water) {
            return false;
        }
        log('priestperil: water — pouring blessed water on the coffin (stage -> 7)');
        if (!(await water.useOn(coffin))) {
            return false;
        }
        await Execution.delayUntil(() => !heldId(BLESSED_ID), 8000);
        if (!(await tryOpen('Cell door', CELL_DOOR, log))) {
            return false;
        }
        log('priestperil: water — telling Drezel the coffin is done (stage -> 8)');
        await reachAndTalk(DREZEL_CELL, log);
        return false;
    }

    if (heldId(MURKY_ID)) {
        if (!(await enterTemple(log))) {
            return false;
        }
        if (!(await tryOpen('Cell door', CELL_DOOR, log))) {
            return false;
        }
        if (!(await walkTo(DREZEL_CELL.anchor, 2, log))) {
            return false;
        }
        const drezel = Npcs.query().name('Drezel').within(8).nearest();
        const water = Inventory.items().find(i => i.id === MURKY_ID);
        if (!drezel || !water) {
            return false;
        }
        log('priestperil: water — using murky water on Drezel to bless it');
        if (!(await water.useOn(drezel))) {
            return false;
        }
        await Execution.delayUntil(() => heldId(BLESSED_ID), 10_000);
        return false;
    }

    if (!(await enterTemple(log))) {
        return false;
    }
    if (!(await tryOpen('Cell door', CELL_DOOR, log))) {
        return false;
    }
    log('priestperil: water — talking Drezel (hint at 6, advances 7 -> 8)');
    await reachAndTalk(DREZEL_CELL, log);
    if ((await tryOpen('Gate', GATE1, log)) && (await tryOpen('Gate', GATE2, log))) {
        log('priestperil: water done — both gates open, handing to essence');
        return essenceLeg(log);
    }
    if (Inventory.contains('Bucket')) {
        if (!(await tryOpen('Gate', GATE1, log))) {
            return false;
        }
        log('priestperil: water — filling the Bucket at the Well');
        if (!(await walkTo(WELL_STAND, 1, log))) {
            return false;
        }
        const well = Locs.query().name('Well').within(6).nearest();
        const bucket = Inventory.first('Bucket');
        if (!well || !bucket) {
            log('priestperil: water — no Well/Bucket in reach at the stand');
            return false;
        }
        if (!(await bucket.useOn(well))) {
            return false;
        }
        await Execution.delayUntil(() => heldId(MURKY_ID), 8000);
        return false;
    }
    if (!(await executeStep({ kind: 'withdraw', items: [{ name: 'Bucket', qty: 1 }] }, HOPS, log)) || !Inventory.contains('Bucket')) {
        await executeStep({ kind: 'buy', item: 'Bucket', qty: 1, shop: VARROCK_GENERAL, estGp: 15 }, HOPS, log);
    }
    return false;
}

async function bankEarlyEssence(log: (m: string) => void): Promise<boolean> {
    log('priestperil: essence held but a gate is stage-locked — banking it until the essence phase');
    if (!(await surface(log))) {
        return false;
    }
    if (!(await openBankLeg('priestperil: essence-bank — no known bank', VARROCK_EAST_BANK, log))) {
        return false;
    }
    await Bank.depositAllMatching(name => name.toLowerCase() === 'rune essence', log);
    return Execution.delayUntil(() => Inventory.count('Rune essence') === 0, 6000);
}

async function essenceLeg(log: (m: string) => void): Promise<boolean> {
    if (journalComplete()) {
        // Why: the journal reads complete at %priestperil 60 but the Salve barrier wants 61 (@drezel_access_holy_barrier), which only fires once Drezel has no dagger to hand back.
        // Why: talk until he stops reclaiming: once when the dagger is held, twice when it's banked.
        for (let i = 0; i < 2; i++) {
            log('priestperil: post-quest Drezel talk (Salve barrier access)');
            if (!(await reachAndTalk(DREZEL_MAUS, log))) {
                break;
            }
            if (Inventory.contains('Wolfbane')) {
                break;
            }
        }
        return true;
    }

    if (Inventory.count('Rune essence') > 0) {
        if (!(await tryOpen('Gate', GATE1, log))) {
            log('priestperil: Gate 1 refused during essence phase — mis-signalled essence in pack');
            return bankEarlyEssence(log);
        }
        if (!(await tryOpen('Gate', GATE2, log))) {
            log('priestperil: Gate 2 refused during essence phase — mis-signalled essence in pack');
            return bankEarlyEssence(log);
        }
        if (!(await walkTo(DREZEL_MAUS.anchor, 2, log))) {
            return false;
        }
        const before = Inventory.count('Rune essence');
        log(`priestperil: essence — handing ${before} to Drezel`);
        await talkThrough('Drezel', DREZEL_MAUS.prefer, log);
        await Execution.delayUntil(() => Inventory.count('Rune essence') < before || journalComplete(), 10_000);
        if (journalComplete()) {
            await Execution.delayTicks(2);
            if (Inventory.contains('Wolfbane')) {
                await reachAndTalk(DREZEL_MAUS, log);
            }
            return true;
        }
        return false;
    }

    if (!(await surface(log))) {
        return false;
    }
    // Why: the fights and the water are behind it, and each slot their food and tools leave is an essence more: fifty go in two trips in place of four.
    if (!(await executeStep({ kind: 'deposit', keep: ['coins'], bank: VARROCK_EAST_BANK, leaveOpen: true }, HOPS, log))) {
        return false;
    }
    const want = Math.min(Math.max(freeSlots() - 1, 1), ESSENCE_NEEDED);
    log(`priestperil: essence — pack empty, withdrawing ${want} from Varrock East bank`);
    if (await executeStep({ kind: 'withdraw', items: [{ name: 'Rune essence', qty: want }], bank: VARROCK_EAST_BANK }, HOPS, log)) {
        if (Inventory.count('Rune essence') > 0) {
            return false;
        }
    }
    // Why: Aubury's essence teleport refuses anyone short of `^runemysteries_complete`, so a dry bank waits on that quest.
    if (!essenceMineOpen(Quests.status(questRecord('runemysteries').name))) {
        log('priestperil: essence — bank dry and Aubury only teleports after Rune Mysteries; finish it or bank the essence');
        return false;
    }
    log('priestperil: essence — bank dry, mining the shortfall via Aubury');
    return mineEssence(log);
}

/** Whether Aubury will teleport to the essence mine; an unread quest log doesn't hold the leg back. */
export function essenceMineOpen(runeMysteries: QuestStatus): boolean {
    return runeMysteries !== 'notStarted' && runeMysteries !== 'inProgress';
}

async function mineEssence(log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here === null) {
        return false;
    }
    if (!inEssMine(here.x, here.z)) {
        if (!(await openBankLeg('no bank for a mining pickaxe', VARROCK_EAST_BANK, log)) || !(await Bank.waitReady())) return false;
        const pick = liveQuestPickaxe();
        const ready = !pick || pick.carried || await Bank.withdrawXById(pick.id, 1);
        await Bank.close();
        if (!ready) return false;
        if (!pick) {
            await executeStep({ kind: 'buy', item: 'Bronze pickaxe', qty: 1, shop: BOB, estGp: 10 }, HOPS, log);
            if (!liveQuestPickaxe({ carriedOnly: true })) return false;
        }
        if (!(await walkTo(AUBURY_TILE, AUBURY_RADIUS, log))) {
            return false;
        }
        const aubury = Npcs.query().name('Aubury').action('Teleport').within(10).nearest();
        if (!aubury) {
            log('priestperil: no Aubury offering Teleport near his shop');
            return false;
        }
        if (!(await aubury.interact('Teleport'))) {
            return false;
        }
        if (!(await Execution.delayUntil(() => {
            const t = Game.tile();
            return t !== null && inEssMine(t.x, t.z);
        }, 12_000))) {
            return false;
        }
    }
    for (let i = 0; i < 40 && freeSlots() > 0; i++) {
        const at = Game.tile();
        if (at === null || !inEssMine(at.x, at.z)) {
            log('priestperil: essence — left the mine mid-dig (random event?); yielding');
            return false;
        }
        const rock = await findSceneTarget(() => Locs.query().name('Rune Essence').action('Mine').nearest(), 3);
        if (!rock) {
            continue;
        }
        if (!(await rock.interact('Mine'))) {
            await Execution.delayTicks(2);
            continue;
        }
        await Execution.delayUntil(() => {
            if (freeSlots() === 0) { return true; }
            const t = Game.tile();
            return t === null || !inEssMine(t.x, t.z);
        }, 30_000);
    }
    const portal = Locs.query().name('Portal').action('Use').nearest();
    if (portal) {
        await portal.interact('Use');
        await Execution.delayUntil(() => {
            const t = Game.tile();
            return t !== null && !inEssMine(t.x, t.z);
        }, 12_000);
    } else {
        log('priestperil: essence — no Portal to leave the mine; retrying');
    }
    return false;
}

function gatherBucket(): QuestStep {
    return { kind: 'buy', item: 'Bucket', qty: 1, shop: VARROCK_GENERAL, estGp: 15 };
}

/** The next move toward the key to Drezel's cell, by the journal: the kit and food for the fights ahead, then the leg of the stage. Null past it, or while the stage is unread. */
function cellStep(snap: QuestSnapshot): QuestStep | null {
    const stage = snap.progress?.stage;
    if (stage === undefined || stage < PP_STAGE.STARTED || stage >= PP_STAGE.FREED) return null;
    if (stage === PP_STAGE.DOG_KILLED) return talkTo(ROALD);
    // Why: Drezel takes no essence before his cell is open, and until then it fills the slots of the food.
    if (has(snap, 'rune essence')) return customStep('bank the essence', bankEarlyEssence);
    const ahead = stage < PP_STAGE.DOG_KILLED ? [DOG, MONK] : [MONK];
    const packing = kitStep(snap) ?? rowRations(snap, ahead, QUEST_RATIONS, VARROCK_EAST_BANK);
    if (packing) return packing;
    if (stage === PP_STAGE.STARTED) return customStep('knock at the temple', knockLeg);
    if (stage === PP_STAGE.KILL_DOG) return customStep('kill the Temple guardian', dogLeg);
    return stage === PP_STAGE.RETURN
        ? customStep('hear Drezel through his cell door', async log => await enterTemple(log) && cellStoryLeg(log))
        : customStep('take the golden key from a monk', async log => await enterTemple(log) && monkHuntLeg(log));
}

export function decide(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    if (snap.journal === 'notStarted') {
        return talkTo(ROALD);
    }
    if (has(snap, 'golden key')) {
        return customStep('monument key swap', monumentLeg);
    }
    if (has(snap, 'iron key')) {
        return customStep('unlock the cell', unlockLeg);
    }
    const cell = cellStep(snap);
    if (cell) {
        return cell;
    }
    if (has(snap, 'bucket of water')) {
        return customStep('water chain', waterLeg);
    }
    if (has(snap, 'rune essence') || (snap.progress?.stage ?? 0) >= PP_STAGE.MAUSOLEUM) {
        return customStep('essence delivery', essenceLeg);
    }
    return customStep('locate phase', spineLeg);
}

export const priestperil: QuestModule = {
    record: questRecord('priestperil'),
    bank: new Tile(3253, 3420, 0),
    travelArea: tile => AUBURY_TILE.distanceTo(tile) <= AUBURY_RADIUS ? 'aubury' : 'unknown',
    food: 8,
    sustain: { foods: PACKED_FOODS, eatBelowHp: 0.5 },
    grind: ['temple guardian', 'monk of zamorak'],
    tools: ['golden key', 'iron key', 'bucket', 'wolfbane', 'rune essence', 'pickaxe', 'coins'],
    gather: {
        'bucket': gatherBucket
    },
    hops: HOPS,
    readProgress: () => readQuestJournal(QUEST_NAME, PP_STAGE, parsePriestPerilJournal, questProgressAt, journalCache),
    decide
};

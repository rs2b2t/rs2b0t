import { customStep, talkTo, waitForJournal, waitStep } from '../engine/questSteps.js';
import { Modals } from '../../../ui/widgets/Modals.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { EventSignal } from '../../../execution/EventSignal.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import { ChatDialog } from '../../../ui/dialogue/ChatDialog.js';
import { Equipment } from '../../../equipment/Equipment.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { GroundItems } from '../../../grounditems/GroundItems.js';
import { Locs } from '../../../locs/Locs.js';
import { Npcs } from '../../../npcs/Npcs.js';
import { Traversal } from '../../../walking/Traversal.js';
import Tile from '../../../../geometry/Tile.js';
import { dropOf, runOpenFight, takeDrop } from '../exec/openFight.js';
import { afterDialogueAction, gotoNpc, openDialogue, pickPreferred, talkThrough, type NpcStop } from '../exec/primitives.js';
import { clearBoxes, driveBoxes } from '../exec/prompts.js';
import { buyOrWait } from '../engine/provisioning.js';
import { bankedName, hasName as has } from '../engine/snapshotItems.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../engine/types.js';
import { questRecord } from '../data/quests.js';
import { foeByNpc } from '../fight/melee.js';
import { fightStyle, kittedSupplies, packedStyle, type FightStyle, type OpenFight } from '../fight/style.js';
import { carriedRations, FOOD_FLOAT, PACKED_FOODS, QUEST_RATIONS } from '../food.js';
import { wieldedWeapon } from '../weapons.js';

const EXCALIBUR = 'Excalibur';
const UNLIT_CANDLE = 'Black candle';
const LIT_CANDLE = 'Lit black candle';
const BAT_BONES = 'Bat bones';
const WAX = 'Bucket of wax';
const BUCKET = 'Bucket';
const REPELLENT = 'Insect repellent';
const BREAD = 'Bread';
const TINDERBOX = 'Tinderbox';

const SEERS_BANK = new Tile(2725, 3491, 0);
const MORDRED = 247;
const GIANT_BAT = 78;
const BAT_BONES_ID = 530;
const TOOLS = ['excalibur', 'black candle', 'lit black candle', 'bat bones', 'bucket of wax', 'bucket', 'insect repellent', 'bread', 'tinderbox', 'coins'];
/** What stays in the pack when it is cleared for runes. */
const KEEP = [...TOOLS, ...QUEST_RATIONS.map(name => name.toLowerCase())];

// Why: no tile of his tower sees him and keeps him off, in his leash or past it, so Strikes are thrown at him within his reach.
const MORDRED_FIGHT: OpenFight = { melee: { foe: foeByNpc(MORDRED)!, flick: true }, cast: [{ npc: MORDRED }] };
const BAT_FIGHT: OpenFight = { melee: { foe: foeByNpc(GIANT_BAT)!, flick: true }, cast: [{ npc: GIANT_BAT }] };

const KING_ARTHUR: NpcStop = { npc: 'King Arthur', anchor: new Tile(2764, 3515, 0), leash: 6, prefer: ['I want to become a Knight of the Round Table!'] };
// Prefer fragments must match the strings in sir_gawain.rs2 / sir_lancelot.rs2.
const GAWAIN: NpcStop = {
    npc: 'Sir Gawain',
    anchor: new Tile(2761, 3508, 0),
    leash: 6,
    prefer: [
        'Do you know how Merlin got trapped?',
        'Thank you for the information.',
        'Any idea how to get into Morgan Le Faye', // singular "idea" after spoken_gawain
        'Any ideas on how to get Merlin out'
    ]
};
const LANCELOT: NpcStop = {
    npc: 'Sir Lancelot',
    anchor: new Tile(2755, 3511, 1),
    leash: 8,
    prefer: [
        'Any ideas on how to get into Morgan Le Faye', // only present after spoken_gawain
        'I want to get Merlin out of the crystal'
    ]
};
const CAM_STAIR_L0 = new Tile(2750, 3510, 0);
const LADY_LAKE: NpcStop = { npc: 'The Lady of the Lake', anchor: new Tile(2924, 3405, 0), leash: 6, prefer: ['I seek the sword Excalibur.'] };
const CANDLE_MAKER: NpcStop = { npc: 'Candle maker', anchor: new Tile(2800, 3439, 0), leash: 6, prefer: ['Have you got any black candles?'] };

const CATHERBY_CRATE_STAND = new Tile(2801, 3443, 0);
const CRATE_INTERIOR = new Tile(2778, 9839, 0);
const insideCrate = (tile: { x: number; z: number; level: number }): boolean => tile.level === 0 && CRATE_INTERIOR.distanceTo(tile) <= 2;
function insideKeep(t: { x: number; z: number }): boolean {
    return t.x >= 2762 && t.x <= 2782 && t.z >= 3396 && t.z <= 3410;
}
/** #353: Morgan brief survives after combat ends; do not re-Attack Mordred. */
let mordredBriefed = false;
const MORDRED_TILE = new Tile(2769, 3403, 2);
const KEEP_STAIR_L0 = new Tile(2769, 3404, 0);
const KEEP_STAIR_L1_UP = new Tile(2769, 3398, 1);
const KEEP_STAIR_L2_DOWN = new Tile(2769, 3399, 2);
/** Out of the reach his leash gives him, in the room south of his. */
const MORDRED_RETREAT = new Tile(2769, 3397, 2);
/** Outside the keep's front door. */
const KEEP_WEST_EXIT = new Tile(2758, 3401, 0);
/** keep_crate_coord = 0_43_53_26_9, the ground-floor Arhein crate inside Mordred's keep. */
const RETURN_CRATE_STAND = new Tile(2778, 3401, 0);
const MAGIC_SYMBOL = new Tile(2780, 3515, 0);
const CHAOS_ALTAR_STAND = new Tile(3239, 3607, 0);
const ALTAR_AVOID_ZONES = [{ minX: 2944, maxX: 3455, minZ: 3648, maxZ: 4095, level: 0 }];
const TOWER_LADDER_0 = new Tile(2769, 3493, 0);
const TOWER_LADDER_1 = new Tile(2767, 3491, 1);
const CRYSTAL_STAND = new Tile(2767, 3494, 2);
const JEWELLER_DOOR_STAND = new Tile(3016, 3247, 0);
const BEEHIVE_STAND = new Tile(2758, 3444, 0);
const REPELLENT_SPAWN = new Tile(2807, 3450, 0);
/** Among the three giant bats that live outside the keep's front door. */
const BAT_ANCHOR = new Tile(2755, 3402, 0);
const BAKER_SHOP = { npc: 'Baker', anchor: new Tile(2669, 3310, 0) };
const RIMMINGTON_SHOP = { npc: 'Shop keeper', anchor: new Tile(2947, 3216, 0) };

/** Ticks before a fight counts as stuck; the weakest account the model lets win takes under 600. */
const FIGHT_GUARD = 1000;
/** Tries at the keep's front door before the crate is ridden home. */
const DOOR_TRIES = 3;

export function breadPlan(snap: QuestSnapshot, _thievingLevel = 0, _passesUsed = 0): QuestStep {
    return buyOrWait(snap, { kind: 'buy', item: 'Bread', qty: 1, shop: BAKER_SHOP, estGp: 20 });
}

function buyBucket(snap: QuestSnapshot): QuestStep {
    return buyOrWait(snap, { kind: 'buy', item: BUCKET, qty: 1, shop: RIMMINGTON_SHOP, estGp: 15 });
}

function buyTinderbox(snap: QuestSnapshot): QuestStep {
    return buyOrWait(snap, { kind: 'buy', item: TINDERBOX, qty: 1, shop: RIMMINGTON_SHOP, estGp: 15 });
}

async function driveDialogue(prefer: string[], log: (m: string) => void, maxPages = 60): Promise<boolean> {
    let matched = false;
    for (let i = 0; i < maxPages; i++) {
        if (EventSignal.pending()) {
            return false;
        }
        if (!ChatDialog.isOpen() && !ChatDialog.canContinue()
            && !(await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue(), 1500))) return matched;
        if (ChatDialog.canContinue()) {
            await afterDialogueAction(await ChatDialog.continue(), 1);
            continue;
        }
        const opts = ChatDialog.options();
        if (opts.length > 0) {
            const pick = pickPreferred(opts, prefer);
            matched ||= pick !== null;
            if (!pick) {
                log(`  driveDialogue: no preferred option in [${opts.join(' | ')}] — taking the last`);
            }
            await afterDialogueAction(await ChatDialog.chooseOption(pick ?? opts[opts.length - 1]), 1);
            continue;
        }
        await Execution.delayTicks(1);
    }
    return matched;
}

async function climbAt(stand: Tile, op: string, log: (m: string) => void): Promise<boolean> {
    if (!(await Traversal.walkTo(stand, { radius: 1, timeoutMs: 600_000, avoidZones: ALTAR_AVOID_ZONES, log }))) {
        return false;
    }
    const stair = Locs.query().action(op).within(4).nearest();
    if (!stair) {
        log(`climbAt: no '${op}' near (${stand.x},${stand.z}) — LIVE-VERIFY the stair`);
        return false;
    }
    const before = Game.tile()?.level ?? stand.level;
    if (!(await stair.interact(op))) {
        return false;
    }
    if (!(await Execution.delayUntil(() => (Game.tile()?.level ?? before) !== before, 6000))) {
        return false;
    }
    await Execution.delayTicks(2);
    return true;
}

async function descendTower(log: (m: string) => void): Promise<boolean> {
    for (let guard = 0; guard < 4 && (Game.tile()?.level ?? 0) > 0; guard++) {
        const find = () => Locs.query().name('Ladder').action('Climb-down').within(6).nearest();
        await Execution.delayUntil(() => find() !== null, 2000);
        const down = find();
        if (!down) {
            log('descendTower: no Climb-down ladder in range');
            return false;
        }
        const before = Game.tile()?.level ?? 0;
        if (!(await down.interact('Climb-down'))) {
            return false;
        }
        if (!(await Execution.delayUntil(() => (Game.tile()?.level ?? before) < before, 6000))) {
            return false;
        }
        await Execution.delayTicks(2);
    }
    return (Game.tile()?.level ?? 0) === 0;
}

async function ensureCamelotL1(log: (m: string) => void): Promise<boolean> {
    if ((Game.tile()?.level ?? 0) >= 1) {
        return true;
    }
    if (!(await Traversal.walkResilient(CAM_STAIR_L0, { radius: 1, attempts: 4, timeoutMs: 120_000, log }))) {
        return false;
    }
    return climbAt(CAM_STAIR_L0, 'Climb-up', log);
}

async function talkKnights(log: (m: string) => void): Promise<void> {
    // Gawain (L0) first, Lancelot's fortress option only appears after spoken_gawain.
    for (const knight of [GAWAIN, LANCELOT]) {
        let done = false;
        for (let attempt = 0; attempt < 5; attempt++) {
            if (EventSignal.pending()) {
                return;
            }
            if (knight.npc === 'Sir Lancelot' && !(await ensureCamelotL1(log))) {
                log(`talkKnights: could not climb to Lancelot's floor (attempt ${attempt + 1})`);
                continue;
            }
            // Live tile beats a stale anchor when knights wander rooms.
            const live = Npcs.query().name(knight.npc).action('Talk-to').nearest();
            const here = Game.tile();
            if (live && here) {
                const tile = live.tile();
                if (tile.level === here.level && tile.distanceTo(here) > 1) {
                    await Traversal.walkResilient(tile, { radius: 1, attempts: 3, timeoutMs: 60_000, log });
                }
            } else if (!live) {
                if (!(await gotoNpc(knight, [], log))) {
                    log(`talkKnights: '${knight.npc}' not in scene — walking to anchor (attempt ${attempt + 1})`);
                    await Traversal.walkResilient(knight.anchor, { radius: 2, attempts: 3, timeoutMs: 90_000, log });
                    continue;
                }
            }
            if (await talkThrough(knight.npc, knight.prefer, log)) {
                log(`talkKnights: '${knight.npc}' dialogue done`);
                done = true;
                break;
            }
            log(`talkKnights: '${knight.npc}' talk failed (attempt ${attempt + 1})`);
        }
        if (!done) {
            log(`talkKnights: giving up on '${knight.npc}' this pass`);
        }
    }
}

async function recoverCrate(log: (m: string) => void): Promise<boolean> {
    const outside = (): boolean => {
        const tile = Game.tile();
        return tile !== null && !insideCrate(tile);
    };
    if (outside()) return true;
    await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue(), 1500);
    if (ChatDialog.isOpen() || ChatDialog.canContinue()) {
        await driveDialogue(['Yes.'], log);
        if (outside()) return true;
    }
    if (EventSignal.pending()) return false;
    const wall = Locs.query().name('Crate wall').action('Climb-out').within(3)
        .where(loc => loc.tile().x === CRATE_INTERIOR.x || loc.tile().z === CRATE_INTERIOR.z).nearest();
    if (!wall || !(await wall.interact('Climb-out'))) return false;
    if (!(await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue(), 6000))) return false;
    await driveDialogue(['Yes.'], log);
    return Execution.delayUntil(outside, 6000);
}

// Why: a level-up opens a box too, so she has been heard only once one of her own options was taken.
/** Hears Morgan out, or rides on in the crate; true once she has told how Merlin is freed. */
async function hearMorgan(log: (m: string) => void): Promise<boolean> {
    // Why: "Yes." is last so crate Hide-in confirms never fall through to No.
    const MORGAN_OR_CRATE = [
        'Tell me how to untrap Merlin and I might.',
        'OK I will go do all that.',
        'Tell me how to untrap Merlin',
        'I will go do all that',
        'Yes.'
    ];
    const opts = ChatDialog.options();
    const crateConfirm = opts.some(o => /^yes\.?$/i.test(o.trim())) && opts.some(o => /^no\.?$/i.test(o.trim()));
    const answered = await driveDialogue(crateConfirm ? ['Yes.'] : MORGAN_OR_CRATE, log);
    if (answered && !crateConfirm) {
        mordredBriefed = true;
        log('fortress: Morgan brief done — leaving keep (no re-attack)');
    }
    return mordredBriefed;
}

async function climbToMordred(log: (m: string) => void): Promise<boolean> {
    for (let level = Game.tile()?.level ?? 0; level < 2; level++) {
        if (!(await climbAt(level < 1 ? KEEP_STAIR_L0 : KEEP_STAIR_L1_UP, 'Climb-up', log))) return false;
    }
    return true;
}

async function fortress(log: (m: string) => void, style: FightStyle = 'melee'): Promise<boolean> {
    const t = Game.tile();
    if (!t) {
        return false;
    }
    if (insideCrate(t)) return recoverCrate(log);
    // After Morgan's brief the keep is done, never re-board the Catherby crate.
    if (mordredBriefed && !insideKeep(t)) {
        log('fortress: Morgan brief already done and outside the keep');
        return true;
    }
    if (!insideKeep(t)) {
        if (!(await Traversal.walkResilient(CATHERBY_CRATE_STAND, { radius: 2, attempts: 3, timeoutMs: 90_000, log }))) {
            return false;
        }
        const crate = Locs.query().name('Crate').action('Hide-in').within(6).nearest();
        if (!crate) {
            log('fortress: no Catherby Crate to Hide-in');
            return false;
        }
        if (!(await crate.interact('Hide-in'))) {
            return false;
        }
        await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue(), 6000);
        await driveDialogue(['Yes.'], log, 40);
        const boarded = await Execution.delayUntil(() => { const g = Game.tile(); return g !== null && insideKeep(g); }, 12_000);
        log(`fortress: crate Hide-in -> insideKeep=${boarded} (needs stage>=spoken_lancelot to teleport)`);
        if (!boarded) return false;
    }
    // Why: the dialogue and the Morgan brief outrank Attack, as Mordred stays attackable after the fight ends and re-Attack loops without latching "briefed" (#353).
    if (ChatDialog.isOpen() || ChatDialog.canContinue()) await hearMorgan(log);
    if (mordredBriefed) {
        await leaveKeep(log);
        return false;
    }
    // Why: the knights on the two floors below hunt from the next tile, so both flights are climbed in one go.
    if (!(await climbToMordred(log))) return false;
    Game.setCombatStyle('strength');
    // Why: he never dies: `[ai_queue3,sir_mordred]` heals him and opens Morgan's plea, which any click but its own closes, so she is heard before anything else is done.
    if (await runOpenFight(MORDRED_FIGHT, style, { anchor: MORDRED_TILE, radius: 8, guard: FIGHT_GUARD, retreat: MORDRED_RETREAT }, log) && await hearMorgan(log)) {
        await leaveKeep(log);
    }
    return false;
}

async function leaveKeep(log: (m: string) => void): Promise<boolean> {
    let here = Game.tile();
    if (here && insideCrate(here)) return recoverCrate(log);
    if (here && !insideKeep(here) && !insideCrate(here)) {
        return true;
    }
    // Mordred is L2; the exit crate is ground-floor (keep_crate_coord). Descend fully first.
    for (let guard = 0; guard < 4 && (Game.tile()?.level ?? 0) > 0; guard++) {
        const level = Game.tile()?.level ?? 0;
        const down = Locs.query().name('Staircase').action('Climb-down').within(8).nearest();
        if (down) {
            if (!(await down.interact('Climb-down'))) {
                return false;
            }
            if (!(await Execution.delayUntil(() => (Game.tile()?.level ?? level) < level, 8000))) {
                return false;
            }
            await Execution.delayTicks(2);
            continue;
        }
        const stand = level >= 2 ? KEEP_STAIR_L2_DOWN : KEEP_STAIR_L1_UP;
        log(`leaveKeep: no Climb-down on L${level} — walking to stair (${stand.x},${stand.z})`);
        await Traversal.walkResilient(stand, { radius: 2, attempts: 3, timeoutMs: 60_000, log });
        return false;
    }
    here = Game.tile();
    if (!here || here.level > 0) {
        return false;
    }
    if (!insideKeep(here)) {
        return true;
    }
    // Why: the front door opens from the inside only, and the bats whose bones come next live right outside it.
    log('leaveKeep: walking west out the keep door');
    for (let attempt = 0; attempt < DOOR_TRIES; attempt++) {
        if (await Traversal.walkResilient(KEEP_WEST_EXIT, { radius: 1, attempts: 2, timeoutMs: 30_000, log })) return true;
        const door = Locs.query().name('Large door').action('Open').within(6).nearest();
        if (door) {
            await door.interact('Open');
            await Execution.delayTicks(2);
        }
    }
    // The Arhein crate rides home too (a mesbox plus a Yes/No header).
    if (RETURN_CRATE_STAND.distanceTo(here) > 2) {
        await Traversal.walkResilient(RETURN_CRATE_STAND, { radius: 2, attempts: 2, timeoutMs: 45_000, log });
    }
    const crate = Locs.query().name('Crate').action('Hide-in').within(6).nearest();
    if (crate) {
        await crate.interact('Hide-in');
        await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue(), 6000);
        await driveDialogue(['Yes.'], log);
        const riding = Game.tile();
        if (riding && insideCrate(riding) && !(await recoverCrate(log))) return false;
        // Crate ride is a multi-mesbox teleport sequence, give it time.
        await Execution.delayUntil(() => {
            const g = Game.tile();
            return g !== null && !insideKeep(g) && !insideCrate(g);
        }, 25_000);
        here = Game.tile();
        if (here && !insideKeep(here) && !insideCrate(here)) {
            log('leaveKeep: crate ride out of the keep');
            return true;
        }
        log('leaveKeep: crate Hide-in did not leave the keep');
    }
    return false;
}

async function openingLeg(log: (m: string) => void, style: FightStyle): Promise<boolean> {
    const t = Game.tile();
    if (!t || !insideKeep(t)) await talkKnights(log);
    return fortress(log, style);
}

async function killGiantBat(log: (m: string) => void, style: FightStyle): Promise<boolean> {
    if (dropOf(BAT_BONES_ID) === null) {
        if (!(await Traversal.walkResilient(BAT_ANCHOR, { radius: 6, attempts: 3, timeoutMs: 300_000, log }))) return false;
        Game.setCombatStyle('strength');
        if (!(await runOpenFight(BAT_FIGHT, style, { anchor: BAT_ANCHOR, guard: FIGHT_GUARD }, log))) return false;
    }
    return takeDrop(BAT_BONES_ID, log);
}

async function getWax(log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains(WAX)) {
        return true;
    }
    if (!Inventory.contains(REPELLENT)) {
        const rep = GroundItems.query().name(REPELLENT).within(8).nearest();
        if (rep) {
            if (!(await rep.interact('Take'))) {
                return false;
            }
            return Execution.delayUntil(() => Inventory.contains(REPELLENT), 6000);
        }
        await Traversal.walkResilient(REPELLENT_SPAWN, { radius: 2, attempts: 3, timeoutMs: 90_000, log });
        return false;
    }
    if (!Inventory.contains(BUCKET)) {
        log('getWax: no empty Bucket (should be provisioned) — parking to re-provision');
        return false;
    }
    if (!(await Traversal.walkResilient(BEEHIVE_STAND, { radius: 2, attempts: 3, timeoutMs: 90_000, log }))) {
        return false;
    }
    const hive = Locs.query().name('Beehive').action('Take-from').within(8).nearest();
    if (!hive) {
        log('getWax: no Beehive near the anchor');
        return false;
    }
    const rep = Inventory.first(REPELLENT);
    if (!rep || !(await rep.useOn(hive))) return false;
    const boxOpen = () => ChatDialog.canContinue() || Modals.isOpen();
    if (!(await Execution.delayUntil(boxOpen, 6000))) return false;
    await clearBoxes();
    if (boxOpen() || EventSignal.pending()) return false;
    const bucket = Inventory.first(BUCKET);
    if (!bucket || !(await bucket.useOn(hive))) return false;
    if (!(await driveBoxes(() => Inventory.contains(WAX), 8000, [], log))) return false;
    await clearBoxes();
    return true;
}

async function lightCandle(log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains(LIT_CANDLE)) {
        return true;
    }
    const tinder = Inventory.first(TINDERBOX);
    const candle = Inventory.first(UNLIT_CANDLE);
    if (!tinder || !candle) {
        log('lightCandle: missing Tinderbox or Black candle');
        return false;
    }
    if (!(await tinder.useOn(candle))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.contains(LIT_CANDLE), 6000);
}

function excaliburPlan(snap: QuestSnapshot): QuestStep {
    if (has(snap, BREAD)) return customStep('get Excalibur (Lady of the Lake + Beggar)', getExcalibur);
    if (bankedName(snap, BREAD) > 0) return { kind: 'withdraw', items: [{ name: BREAD, qty: 1 }] };
    return breadPlan(snap);
}

async function getExcalibur(log: (m: string) => void): Promise<boolean> {
    if (Inventory.contains(EXCALIBUR)) {
        return true;
    }
    if (!(await gotoNpc(LADY_LAKE, [], log))) return false;
    if (!(await openDialogue('The Lady of the Lake', log))) return false;
    if (!(await driveDialogue(LADY_LAKE.prefer, log))) {
        log('getExcalibur: Lady did not offer her sword test');
        return false;
    }
    if (Inventory.contains(EXCALIBUR)) return true;
    if (!Inventory.contains(BREAD)) {
        log('getExcalibur: no Bread for the Beggar (should be provisioned)');
        return false;
    }
    if (!(await Traversal.walkResilient(JEWELLER_DOOR_STAND, { radius: 2, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    const beggar = () => Npcs.query().name('Beggar').action('Talk-to').within(6).nearest();
    if (beggar()) {
        await talkThrough('Beggar', ['Yes, here you go.', 'Yes certainly.'], log);
    } else {
        const door = Locs.query().name('Door').action('Open').within(6).nearest();
        if (!door) {
            log('getExcalibur: no jeweller Door to Open');
            return false;
        }
        if (!(await door.interact('Open'))) {
            return false;
        }
        if (!(await Execution.delayUntil(() => ChatDialog.isOpen() || ChatDialog.canContinue() || beggar() !== null, 8000))) {
            log('getExcalibur: jeweller door produced no Beggar or dialogue');
            return false;
        }
        if (ChatDialog.isOpen() || ChatDialog.canContinue()) {
            await driveDialogue(['Yes certainly.', 'Yes, here you go.'], log);
        } else {
            await talkThrough('Beggar', ['Yes, here you go.', 'Yes certainly.'], log);
        }
    }
    return Inventory.contains(EXCALIBUR);
}

async function summonAndBreak(log: (m: string) => void): Promise<boolean> {
    const outcome = await tryBreakCrystal(log);
    if (outcome === 'fail') {
        return false;
    }
    await descendTower(log);
    if (outcome === 'broke') {
        if (!(await gotoNpc(KING_ARTHUR, [], log))) {
            return false;
        }
        await talkThrough('King Arthur', KING_ARTHUR.prefer, log);
        return true;
    }
    await summonThrantax(log);
    return false;
}

export async function tryBreakCrystal(log: (m: string) => void): Promise<'broke' | 'need-summon' | 'fail'> {
    if ((Game.tile()?.level ?? 0) < 1 && !(await climbAt(TOWER_LADDER_0, 'Climb-up', log))) {
        return 'fail';
    }
    if ((Game.tile()?.level ?? 0) < 2 && !(await climbAt(TOWER_LADDER_1, 'Climb-up', log))) {
        return 'fail';
    }
    if (!(await Traversal.walkResilient(CRYSTAL_STAND, { radius: 2, attempts: 3, timeoutMs: 60_000, log }))) {
        return 'fail';
    }
    const crystalQ = () => Locs.query().name('Giant crystal').within(8).nearest();
    const sceneSynced = () => Locs.query().name('Ladder').action('Climb-down').within(8).nearest() !== null;
    await Execution.delayUntil(() => crystalQ() !== null || sceneSynced(), 3000);
    const crystal = crystalQ();
    if (!crystal) {
        if (!sceneSynced()) {
            log('tryBreakCrystal: scene not synced on L2 — retrying');
            return 'fail';
        }
        return 'broke';
    }
    if (!Inventory.contains(EXCALIBUR) && Equipment.contains(EXCALIBUR) && !(await Equipment.unequip(EXCALIBUR))) return 'fail';
    const excal = Inventory.first(EXCALIBUR);
    if (!excal) {
        log('tryBreakCrystal: no Excalibur to break the crystal');
        return 'fail';
    }
    if (!(await excal.useOn(crystal))) return 'fail';
    const freed = await Execution.delayUntil(() => crystalQ() === null
        || Npcs.query().name('Merlin').within(8).nearest() !== null
        || ChatDialog.texts().some(text => /already freed Merlin|set Merlin free/i.test(text)), 8000);
    if (EventSignal.pending()) return 'fail';
    if (freed) await driveDialogue([], log);
    return freed ? 'broke' : 'need-summon';
}

async function summonThrantax(log: (m: string) => void): Promise<boolean> {
    if (!(await Traversal.walkTo(CHAOS_ALTAR_STAND, { radius: 2, timeoutMs: 600_000, avoidZones: ALTAR_AVOID_ZONES, log }))) {
        return false;
    }
    const altar = Locs.query().name('Chaos altar').action('Check').within(8).nearest();
    if (altar) {
        await altar.interact('Check');
        await Execution.delayTicks(2);
    }
    if (!(await Traversal.walkTo(MAGIC_SYMBOL, { radius: 1, timeoutMs: 600_000, avoidZones: ALTAR_AVOID_ZONES, log }))) {
        return false;
    }
    if (!Inventory.contains(LIT_CANDLE) && !(await lightCandle(log))) {
        return false;
    }
    const bones = Inventory.first(BAT_BONES);
    if (!bones) {
        log('summonThrantax: no Bat bones');
        return false;
    }
    if (!(await bones.interact('Drop'))) {
        return false;
    }
    if (!(await Execution.delayUntil(
        () => ChatDialog.isOpen() || ChatDialog.canContinue() || Npcs.query().name('Thrantax').within(6).nearest() !== null,
        6000
    ))) {
        log('summonThrantax: Thrantax did not appear (words not learned, or off the symbol?)');
        return false;
    }
    await driveDialogue(['Snarthon Candtrick Termanto'], log);
    return true;
}

/** Live harness surface for #353, calls the same fortress() product path. */
export async function liveFortressStep(log: (m: string) => void): Promise<boolean> {
    return fortress(log);
}

export function liveResetMordredBrief(): void {
    mordredBriefed = false;
}

export function liveMordredBriefed(): boolean {
    return mordredBriefed;
}

async function readMerlinStage(): Promise<number | undefined> {
    const status = Quests.status("Merlin's Crystal");
    if (status === 'complete') return 7;
    if (status === 'notStarted') return 0;
    if (status !== 'inProgress') return undefined;
    const text = (await Quests.journal("Merlin's Crystal")).join(' ')
        .replace(/@[a-z0-9]{3}@/gi, ' ').replace(/[|\s]+/g, ' ').toLowerCase();
    await Modals.closeIfOpen();
    if (text.includes('quest complete!')) return 7;
    if (text.includes('i freed merlin by shattering')) return 6;
    if (text.includes('i summoned the spirit thrantax')) return 5;
    if (text.includes('in return for sparing her son')) return 4;
    if (text.includes('delivery by sea')) return 3;
    if (text.includes('impenetrable fortress')) return 2;
    if (text.includes('i should ask the')) return 1;
    if (text.includes('i can start this quest')) return 0;
    return undefined;
}

/** The step that packs for Mordred, and for the bat outside his door while its bones are wanted; null once the account may go to him. */
function mordredSupplies(snap: QuestSnapshot, packed: FightStyle | null): QuestStep | null {
    // Why: an account that wins as it stands, armed, gains nothing from a stop at the bank.
    if (packed === 'melee' && wieldedWeapon(snap)) return null;
    return kittedSupplies(snap, MORDRED_FIGHT, SEERS_BANK, KEEP, has(snap, BAT_BONES) ? [] : [BAT_FIGHT]);
}

/** The knights, the keep and Mordred, to Morgan's word on how Merlin is freed. */
function fortressStep(snap: QuestSnapshot, inside: boolean): QuestStep {
    const packed = packedStyle(snap, MORDRED_FIGHT);
    if (inside && !packed && carriedRations(snap) === 0) return customStep('leave the fortress to pack for Mordred', leaveKeep);
    const supplies = inside ? null : mordredSupplies(snap, packed);
    if (supplies) return supplies;
    const style = packed ?? fightStyle(snap, MORDRED_FIGHT);
    return snap.stage === 3
        ? customStep('fortress (Mordred + Morgan)', log => fortress(log, style))
        : customStep('opening (knights + fortress)', log => openingLeg(log, style));
}

export function decide(snap: QuestSnapshot): QuestStep {
    if (snap.journal === 'complete') {
        mordredBriefed = false;
        return { kind: 'done' };
    }
    if (snap.journal === 'unknown') { return waitForJournal(); }
    if (snap.journal === 'notStarted') {
        mordredBriefed = false;
        return talkTo(KING_ARTHUR);
    }

    if (snap.stage === undefined) return waitStep('Merlin journal stage unavailable');
    mordredBriefed = snap.stage >= 4;
    const here = snap.tile ?? Game.tile();
    const inside = here !== null && (insideKeep(here) || insideCrate(here));
    if (snap.stage <= 3) return fortressStep(snap, inside);
    if (inside) return customStep('leave Mordred fortress', leaveKeep);
    if (snap.stage >= 6) return talkTo(KING_ARTHUR);

    const hasExcalibur = has(snap, EXCALIBUR) || snap.worn.has('excalibur');
    if (!hasExcalibur) {
        if (!snap.bankKnown) return { kind: 'scanBank' };
        if ((snap.bank?.get('excalibur') ?? 0) > 0) return { kind: 'withdraw', items: [{ name: EXCALIBUR, qty: 1 }] };
    }
    if (snap.stage === 5) {
        return hasExcalibur
            ? customStep('summon Thrantax + break the crystal', summonAndBreak)
            : excaliburPlan(snap);
    }
    const hasUnlit = has(snap, UNLIT_CANDLE);
    const hasLit = has(snap, LIT_CANDLE);
    const hasBones = has(snap, BAT_BONES);
    const hasWax = has(snap, WAX);

    if (!hasBones) {
        if (!snap.bankKnown) return { kind: 'scanBank' };
        if (bankedName(snap, BAT_BONES) > 0) return { kind: 'withdraw', items: [{ name: BAT_BONES, qty: 1 }] };
        const packed = packedStyle(snap, BAT_FIGHT);
        const supplies = packed ? null : kittedSupplies(snap, BAT_FIGHT, SEERS_BANK, KEEP);
        return supplies ?? customStep('kill a Giant bat for bones', log => killGiantBat(log, packed ?? fightStyle(snap, BAT_FIGHT)));
    }
    if (!hasUnlit && !hasLit && !hasWax) {
        if (!has(snap, BUCKET)) {
            if (!snap.bankKnown) return { kind: 'scanBank' };
            if (bankedName(snap, BUCKET) > 0) return { kind: 'withdraw', items: [{ name: BUCKET, qty: 1 }] };
            return buyBucket(snap);
        }
        return customStep('gather wax for the black candle', getWax);
    }
    if (hasWax && !hasUnlit && !hasLit) {
        return talkTo(CANDLE_MAKER);
    }
    if (hasUnlit && !hasLit) {
        if (!has(snap, TINDERBOX)) {
            if (!snap.bankKnown) return { kind: 'scanBank' };
            if (bankedName(snap, TINDERBOX) > 0) return { kind: 'withdraw', items: [{ name: TINDERBOX, qty: 1 }] };
            return buyTinderbox(snap);
        }
        return customStep('light the black candle', lightCandle);
    }
    if (!hasExcalibur) {
        return excaliburPlan(snap);
    }
    return customStep('summon Thrantax + break the crystal', summonAndBreak);
}

export const merlinscrystal: QuestModule = {
    record: questRecord('arthur'),
    bank: SEERS_BANK,
    readStage: readMerlinStage,
    recover: tile => insideCrate(tile) ? customStep('climb out of Merlin crate', recoverCrate) : null,
    food: FOOD_FLOAT,
    // Why: the loaf is for the Beggar.
    sustain: { foods: PACKED_FOODS.filter(name => name !== BREAD), eatBelowHp: 0.5 },
    gather: {
        'insect repellent': () => ({ kind: 'grabGround', item: 'Insect repellent', anchor: REPELLENT_SPAWN }),
        'bread': s => breadPlan(s),
        'tinderbox': buyTinderbox,
        'bucket': buyBucket
    },
    tools: TOOLS,
    decide
};

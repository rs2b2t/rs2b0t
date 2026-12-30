import { questRecord } from '../../data/quests.js';
import { customStep as custom, waitStep } from '../../engine/questSteps.js';
import { bankedId, heldId } from '../../engine/snapshotItems.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { HM_ID, HM_STAGE, inHauntedPocket, onBossLevel, placeOf } from './areas.js';
import { HM_FOODS } from './body.js';
import { bossStep, cut, stringShard, takeKeyStep, toCrystals } from './fight.js';
import { readHauntedProgress } from './journal.js';
import { leaveMine } from './nav.js';
import { chiselFromCrate, descend, fungusWasSent, landedInDark, lift, puzzle, takeFromCart } from './puzzle.js';
import { zealot } from './zealot.js';
import { HM_KEEP_IDS, bossPrice, fightKit, prayerBar, roomStep, toolKit } from './supplies.js';

const leave = custom('leave the Haunted Mine', async log => leaveMine(log));
const runs = (name: string, run: (log: (m: string) => void) => Promise<unknown>): QuestStep => custom(name, async log => {
    await run(log);
    return true;
});

const held = (snap: QuestSnapshot, id: number): boolean => heldId(snap, id) > 0;
const inside = (snap: QuestSnapshot): boolean => !!snap.tile && placeOf(snap.tile) !== 'outside';
const free = (snap: QuestSnapshot): number => snap.freeSlots ?? 28;

// Why: Treus Dayth is the quest's one fight, an hour in; a pack the price refuses is not taken down, nor the quest started for it.

/** The price of Treus Dayth on the kit as it would be drawn, as a wait while it refuses. */
function bossGate(snap: QuestSnapshot): QuestStep | null {
    if (!snap.bankKnown) return { kind: 'scanBank' };
    const price = bossPrice(snap);
    return price.ok ? null : waitStep(`Treus Dayth is not priced as a win: ${price.why}`);
}

/** Outside, before a walk in: the tools, the fight's kit and its price. Null inside or when ready. */
function outsideReady(snap: QuestSnapshot, stage: number): QuestStep | null {
    if (inside(snap)) return null;
    const tools = toolKit(snap, stage);
    if (tools) return tools;
    if (stage >= HM_STAGE.BOSS_DEFEATED) return null;
    return fightKit(snap) ?? bossGate(snap) ?? prayerBar(snap);
}

/** A chisel when none is held or banked: the crate on the lift's side gives one. */
function chiselStep(snap: QuestSnapshot): QuestStep | null {
    if (held(snap, HM_ID.CHISEL) || held(snap, HM_ID.SHARD) || held(snap, HM_ID.SALVE)) return null;
    if (!snap.bankKnown || bankedId(snap, HM_ID.CHISEL) > 0) return null;
    return runs('take a chisel from the crate by the lift', chiselFromCrate);
}

/** A glowing fungus: from the end of the points if one was sent there, else the puzzle. */
function fungusStep(snap: QuestSnapshot, stage: number): QuestStep {
    const ready = outsideReady(snap, stage);
    if (ready) return ready;
    if (fungusWasSent()) return runs('take the fungus from the cart at the points\' end', takeFromCart);
    if (free(snap) < 1) {
        return inside(snap) ? waitStep('no free slot for a glowing fungus inside the mine') : roomStep('room for a glowing fungus');
    }
    return runs('send a glowing fungus round the points', puzzle);
}

/** The Zealot: his talk and his pocket for the lift's key, which has no room check. */
function zealotStep(snap: QuestSnapshot): QuestStep {
    if (inside(snap)) return leave;
    if (free(snap) < 1) return roomStep("room for the Zealot's key");
    return runs('talk to the Zealot and pick his pocket', zealot);
}

function decideStage(snap: QuestSnapshot, stage: number): QuestStep {
    if (stage >= HM_STAGE.COMPLETE) return { kind: 'done' };
    if (stage === HM_STAGE.NOT_STARTED) {
        if (inside(snap)) return leave;
        // Priced on the kit as it would be drawn; the kit itself is drawn on the way in, after the Zealot.
        return bossGate(snap) ?? zealotStep(snap);
    }
    if (stage >= HM_STAGE.REWARD_DOOR) {
        const ready = outsideReady(snap, stage);
        if (ready) return ready;
        const chisel = chiselStep(snap);
        if (chisel) return chisel;
        if (!held(snap, HM_ID.CHISEL) && !inside(snap)) return waitStep('no chisel for the crystals');
        if (free(snap) < 1 && !inside(snap)) return roomStep('room for the salve shard');
        return runs('cut a salve shard from the crystals', cut);
    }
    if (stage >= HM_STAGE.BOSS_DEFEATED) {
        const ready = outsideReady(snap, stage);
        if (ready) return ready;
        if (!held(snap, HM_ID.MINE_KEY)) return runs("take the Crystal-mine key from the crate in Treus Dayth's room", takeKeyStep);
        return runs('open the double door to the crystals', async log => toCrystals(log));
    }
    const boss = !!snap.tile && onBossLevel(snap.tile);
    if (stage >= HM_STAGE.LIGHT_STAIRS) {
        const ready = outsideReady(snap, stage);
        if (ready) return ready;
        if (!boss && !held(snap, HM_ID.FUNGUS)) {
            return landedInDark() ? fungusStep(snap, stage) : runs("down the stairs to Treus Dayth's door", descend);
        }
        return runs('take the key and fight Treus Dayth', bossStep);
    }
    if (stage < HM_STAGE.LIFT_USED && !held(snap, HM_ID.ZEALOT_KEY)) return zealotStep(snap);
    if (!held(snap, HM_ID.FUNGUS)) return fungusStep(snap, stage);
    const ready = outsideReady(snap, stage);
    if (ready) return ready;
    if (stage < HM_STAGE.LIFT_USED) return chiselStep(snap) ?? runs('open the valve and ride the lift down', lift);
    return runs("down the stairs to Treus Dayth's door", descend);
}

export function decide(snap: QuestSnapshot): QuestStep {
    // Why: the shard is cut on the completing click, so the stringing comes after the journal reads complete.
    if (snap.journal === 'complete') {
        return held(snap, HM_ID.SHARD) && held(snap, HM_ID.BALL_OF_WOOL)
            ? runs('string the salve shard', stringShard) : { kind: 'done' };
    }
    if (snap.journal === 'unknown') return waitStep('quest journal not loaded');
    const stage = snap.progress?.stage ?? snap.stage;
    return stage === undefined ? waitStep('quest stage not readable') : decideStage(snap, stage);
}

export const hauntedmine: QuestModule = {
    record: questRecord('hauntedmine'),
    // Why: the Zealot is south of Mort'ton and the runes and staff are Varrock's, so no one booth serves every leg.
    bank: 'nearest',
    ownsInventory: true,
    tools: ['chisel', 'ball of wool', "zealot's key", 'crystal-mine key', 'glowing fungus', 'salve shard', 'salve amulet', 'rune'],
    toolIds: HM_KEEP_IDS,
    readProgress: readHauntedProgress,
    pockets: [{ name: 'the Haunted Mine and the ridge pockets', contains: inHauntedPocket, leave: leaveMine }],
    sustain: { foods: HM_FOODS.map(f => f.name), eatBelowHp: 0.5 },
    exit: leaveMine,
    decide
};

import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Locs } from '../../../../locs/Locs.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { driveDialog, talkThrough } from '../../exec/primitives.js';
import { findSceneTarget, driveUntil, heldId, settleScene } from '../../exec/prompts.js';
import { FILLIMAN, inCamp, inGrotto, NATURE_SPIRIT, NS_ID, NS_LOC, NS_TILE } from './areas.js';

const inside = (): boolean => inGrotto(Game.tile());

/** Whichever form of Filliman is in the grotto. */
function grottoSpirit(): { name: string } | null {
    if (Npcs.query().name(NATURE_SPIRIT.npc).within(12).nearest()) {
        return { name: NATURE_SPIRIT.npc };
    }
    if (Npcs.query().name(FILLIMAN.npc).within(12).nearest()) {
        return { name: FILLIMAN.npc };
    }
    return null;
}

// Why: the walker has no route into the grotto; `Enter` teleports you, and past the ritual stage that's all the op does.

export async function enterGrotto(log: (m: string) => void): Promise<boolean> {
    if (inside()) {
        return true;
    }
    if (!(await Traversal.walkResilient(NS_TILE.GROTTO_DOOR, { radius: 2, attempts: 4, timeoutMs: 300_000, log }))) {
        return false;
    }
    const door = await findSceneTarget(() => Locs.query().name(NS_LOC.GROTTO_DOOR).action('Enter').within(8).nearest());
    if (!door) {
        log('no grotto door in the scene');
        return false;
    }
    if (!(await door.interact('Enter'))) {
        return false;
    }
    return Execution.delayUntil(inside, 15_000);
}

export async function replacePouch(log: (m: string) => void): Promise<boolean> {
    if (heldId(NS_ID.POUCH_EMPTY) > 0 || heldId(NS_ID.POUCH) > 0) return true;
    if (!(await enterGrotto(log))) return false;
    if (!(await Traversal.walkResilient(NS_TILE.POUCH, { radius: 1, attempts: 3, timeoutMs: 30_000, log }))) return false;
    await settleScene();
    const pouch = () => GroundItems.query().where(item => item.id === NS_ID.POUCH_EMPTY).within(4).nearest();
    if (!pouch()) await Execution.delayUntil(() => pouch() !== null, 15_000);
    const spawn = pouch();
    if (!spawn) {
        log('waiting for the empty druid pouch to respawn inside the grotto');
        return false;
    }
    if (!(await spawn.interact('Take'))) return false;
    return Execution.delayUntil(() => heldId(NS_ID.POUCH_EMPTY) > 0, 6000);
}

export async function leaveGrotto(log: (m: string) => void): Promise<boolean> {
    if (!inside()) {
        return true;
    }
    const door = await findSceneTarget(() => Locs.query().name(NS_LOC.GROTTO_DOOR).action('Exit').within(16).nearest());
    if (!door) {
        log('no grotto exit in the scene');
        return false;
    }
    if (!(await door.interact('Exit'))) {
        return false;
    }
    return driveUntil(() => !inside(), [], log, 15_000);
}

// Why: searching the grotto pool npc_adds the spirit and he despawns on a timer, so an empty grotto means search.

/** Talk to the spirit inside the grotto, summoning it if it has gone. */
export async function talkInGrotto(prefer: string[], log: (m: string) => void): Promise<boolean> {
    if (!(await enterGrotto(log))) {
        return false;
    }
    const present = await findSceneTarget(() => grottoSpirit());
    if (present) {
        return talkThrough(present.name, prefer, log);
    }
    const pool = Locs.query().name(NS_LOC.GROTTO_POOL).action('Search').within(16).nearest();
    if (!pool) {
        log('no grotto pool to search for the spirit');
        return false;
    }
    if (!(await pool.interact('Search'))) {
        return false;
    }
    await Execution.delayUntil(() => grottoSpirit() !== null || ChatDialog.isOpen() || ChatDialog.canContinue(), 8000);
    return driveDialog(prefer, log);
}

// Why: a lost blessed sickle is replaced by dipping a plain one in the grotto water, which is an `oplocu` with no op of its own.

/** Dip a plain silver sickle in the grotto pool. */
export async function blessSickle(log: (m: string) => void): Promise<boolean> {
    if (heldId(NS_ID.SICKLE_BLESSED) > 0) {
        return true;
    }
    if (!(await enterGrotto(log))) {
        return false;
    }
    const pool = await findSceneTarget(() => Locs.query().name(NS_LOC.ALTAR).within(16).nearest()
        ?? Locs.query().name(NS_LOC.GROTTO_POOL).action('Search').within(16).nearest());
    const sickle = Inventory.items().find(i => i.id === NS_ID.SICKLE);
    if (!pool || !sickle) {
        log('no grotto pool in reach, or no plain sickle to dip');
        return false;
    }
    if (!(await sickle.useOn(pool))) {
        return false;
    }
    return driveUntil(() => heldId(NS_ID.SICKLE_BLESSED) > 0, [], log);
}

// Why: the grotto's Altar of nature is on level 1 at (3441,9740) and the door only teleports there after the quest, so mid-quest there is no altar below the camp (quest-pitfalls-6).

/** Top the prayer bar up at Paterdomus, the temple this quest already walks through. */
export async function rechargePrayer(log: (m: string) => void): Promise<boolean> {
    const full = Skills.level('prayer');
    if (Skills.effective('prayer') >= full) {
        return true;
    }
    // The grotto is a scripted pocket, so the walker needs the door before it has a route anywhere.
    if (inside() && !(await leaveGrotto(log))) {
        return false;
    }
    if (!(await Traversal.walkResilient(NS_TILE.TEMPLE_ALTAR, { radius: 2, attempts: 4, timeoutMs: 300_000, log }))) {
        return false;
    }
    const altar = await findSceneTarget(() => Locs.query().name(NS_LOC.TEMPLE_ALTAR).action('Pray-at').within(8).nearest());
    if (!altar) {
        log(`no altar within 8 tiles of (${NS_TILE.TEMPLE_ALTAR.x},${NS_TILE.TEMPLE_ALTAR.z}) to pray at`);
        return false;
    }
    const before = Skills.effective('prayer');
    if (!(await altar.interact('Pray-at'))) {
        return false;
    }
    return Execution.delayUntil(() => Skills.effective('prayer') > before, 6000);
}

// Why: Allow for two 5 HP hits if the bridge jump needs a retry.
const BRIDGE_HP = 11;

export async function exitAfterQuest(log: (m: string) => void): Promise<boolean> {
    if (!(await leaveGrotto(log))) return false;
    if (!inCamp(Game.tile())) return true;
    const target = Math.min(BRIDGE_HP, Skills.level('hitpoints'));
    let hp = Skills.effective('hitpoints');
    while (hp > 0 && hp < target) {
        if (EventSignal.pending()) return false;
        await Sustain.run();
        const changed = () => EventSignal.pending() || Game.inCombat() || !inCamp(Game.tile()) || Skills.effective('hitpoints') !== hp;
        if (!changed()) {
            log(`resting at ${hp} HP before the camp bridge`);
            await Execution.delayUntil(changed, 90_000);
        }
        const next = Skills.effective('hitpoints');
        if (EventSignal.pending() || next <= 0) return false;
        if (Game.inCombat() || !inCamp(Game.tile())) return true;
        if (next <= hp) return false;
        Execution.noteProgress();
        hp = next;
    }
    return hp > 0 && !EventSignal.pending();
}

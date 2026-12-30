import { Equipment } from '../../../../equipment/Equipment.js';
import { Execution } from '../../../../execution/Execution.js';
import { CANT_REACH, GameMessages } from '../../../../chatbox/gameMessages.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import type { Loc } from '../../../../model/Loc.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Reach } from '../../../../walking/Reach.js';
import { Traversal } from '../../../../walking/Traversal.js';
import Tile from '../../../../../geometry/Tile.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { talkStrict } from '../../exec/primitives.js';
import { findSceneTarget, driveUntil, heldId } from '../../exec/prompts.js';
import { UP_ITEM, UP_LOC, UP_NPC, UP_TILE, upassArea } from './areas.js';
import { BOW_IDS } from './supplies.js';
import { travelTo } from './pass.js';

const KOFTIK = 'Koftik';

// Why: inside the pass every destination past an obstacle is "unreachable" to the navigator, so the shared mover is the pocket-crossing one; above ground it degrades to a plain resilient walk on its first round.
export async function walkTo(to: Tile, radius: number, log: (m: string) => void): Promise<boolean> {
    const here = Game.tile();
    if (here && here.level === to.level && to.distanceTo(here) <= radius) {
        return true;
    }
    return travelTo(to, radius, log);
}

// Why: `driveUntil` handles chat only; Kardia's chest and Koftik's greeting use main-modal boxes.

/** `driveUntil` that also clicks through the main-modal boxes a script puts in the way. */
export async function driveThroughBoxes(
    expect: () => boolean,
    prefer: string[],
    log: (m: string) => void,
    ms = 30_000
): Promise<boolean> {
    const deadline = performance.now() + ms;
    while (performance.now() < deadline) {
        if (expect()) {
            return true;
        }
        await Modals.closeIfOpen();
        await driveUntil(expect, prefer, log, 1_500);
    }
    return expect();
}

export function locById(id: number, op: string | null, within = 12): Loc | null {
    const base = Locs.query().where(loc => loc.id === id);
    return (op === null ? base : base.action(op)).within(within).nearest();
}

async function talkAt(npcId: number, near: Tile, prefer: string[], log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(near, 2, log))) {
        return false;
    }
    // Why: 5 NPCs all render as "Koftik", so find the guide by id, then talk by name.
    const guide = await findSceneTarget(() => Npcs.query().where(npc => npc.id === npcId).within(12).nearest());
    if (!guide) {
        log(`no npc ${npcId} near (${near.x},${near.z})`);
        return false;
    }
    if ((await Reach.npcDialog({ name: guide.name ?? KOFTIK, near, log })) !== 'done') {
        log(`no dialogue with npc ${npcId} near (${near.x},${near.z})`);
        return false;
    }
    return talkStrict(guide.name ?? KOFTIK, prefer, log);
}

// Why: neither Plague City's nor Biohazard's crossing survives here: the garden dig is refused once Biohazard starts ("the ground's been filled in and packed hard") and Omart won't re-hang the rope ladder after it. `west_ardougne_open_city_doors` opens the city gates outright at `%biohazard = complete`.

async function openWallGate(from: Tile, to: Tile, log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(from, 1, log))) {
        return false;
    }
    const gate = await findSceneTarget(() => locById(UP_LOC.WALL_DOOR_L, 'Open', 8) ?? locById(UP_LOC.WALL_DOOR_R, 'Open', 8));
    if (!gate) {
        log(`no Ardougne wall gate within reach of (${from.x},${from.z})`);
        return false;
    }
    if (!(await gate.interact('Open'))) {
        return false;
    }
    const landing = gate.tile().translate(2 * Math.sign(to.x - from.x), 0);
    return driveUntil(() => {
        const now = Game.tile();
        return now !== null && landing.equals(now) && upassArea(now) === upassArea(to);
    }, [], log, 12_000);
}

/** Through the Ardougne wall gates into West Ardougne. */
export async function crossToWest(log: (m: string) => void): Promise<boolean> {
    if (upassArea(Game.tile()) === 'westardougne') {
        return true;
    }
    return openWallGate(UP_TILE.WALL_GATE_EAST, UP_TILE.WALL_GATE_WEST, log);
}

/** Back out through the same gates. */
export async function crossToEast(log: (m: string) => void): Promise<boolean> {
    if (upassArea(Game.tile()) === 'mainland') {
        return true;
    }
    return openWallGate(UP_TILE.WALL_GATE_WEST, UP_TILE.WALL_GATE_EAST, log);
}

/** King Lathas starts the quest; his branch needs Biohazard complete and base Ranged 25. */
export async function startQuest(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(UP_TILE.LATHAS, 2, log))) {
        return false;
    }
    return talkStrict('King Lathas', [], log);
}

/** Koftik at the cave mouth, the "I'll take my chances" branch moves the stage without the lore detour. */
export function meetKoftik(log: (m: string) => void): Promise<boolean> {
    return talkAt(UP_NPC.KOFTIK_SURFACE, UP_TILE.CAVE_MOUTH, ["I'll take my chances"], log);
}

export async function enterCave(log: (m: string) => void): Promise<boolean> {
    if ((Game.tile()?.z ?? 0) > 9000) {
        return true;
    }
    // Why: the cave mouth is a 4x2 loc whose origin tile sits inside the footprint and can't be walked to, so Koftik's tile is the stand and the op-click closes the gap.
    if (!(await walkTo(UP_TILE.CAVE_MOUTH, 3, log))) {
        return false;
    }
    const mouth = await findSceneTarget(() => locById(UP_LOC.CAVE_ENTRANCE, 'Enter', 16));
    if (!mouth) {
        log('no cave entrance at the far west of West Ardougne');
        return false;
    }
    if (!(await mouth.interact('Enter'))) {
        return false;
    }
    return driveUntil(() => (Game.tile()?.z ?? 0) > 9000, [], log, 20_000);
}

// Why: Koftik leads the way out: `koftik_whereami` teleports you from the second cavern up to the landing chamber, and the cave exit there is the only loc that leaves the pass.

/** Koftik, sane again once Iban is dead, leads the way up to the landing chamber. */
export function leaveWithKoftik(log: (m: string) => void): Promise<boolean> {
    return talkAt(UP_NPC.KOFTIK_LAST, UP_TILE.LAST_OUT, [], log);
}

export async function returnAcrossBridge(log: (m: string) => void): Promise<boolean> {
    const stand = UP_TILE.BRIDGE_LEVER.translate(0, -1);
    if (!(await Traversal.walkResilient(stand, { radius: 0, attempts: 2, log, ...Traversal.pureWalk }))) return false;
    const lever = await findSceneTarget(() => locById(UP_LOC.BRIDGE_LEVER, 'Pull', 1));
    if (!lever || !(await lever.interact('Pull'))) return false;
    const landing = new Tile(2447, 9716);
    return Execution.delayUntil(() => {
        const tile = Game.tile();
        return tile !== null && landing.equals(tile);
    }, 12_000);
}

/** Out through the cave exit at the top of the landing chamber. */
export async function leavePass(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(UP_TILE.CAVE_EXIT, 3, log))) {
        return false;
    }
    const exit = await findSceneTarget(() => locById(UP_LOC.CAVE_EXIT, null, 12));
    const op = exit?.actions()[0];
    if (!exit || !op) {
        log('no cave exit in the landing chamber');
        return false;
    }
    if (!(await exit.interact(op))) {
        return false;
    }
    return driveUntil(() => (Game.tile()?.z ?? 9999) < 9000, [], log, 20_000);
}

/** King Lathas takes the report; his `upass_defeated_iban` branch closes the quest with no choices. */
export async function reportToLathas(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(UP_TILE.LATHAS, 2, log))) {
        return false;
    }
    return talkStrict('King Lathas', [], log);
}

/** Koftik by the bridge hands over the damp cloth. */
export async function getDampCloth(log: (m: string) => void): Promise<boolean> {
    const received = () => heldId(UP_ITEM.DAMP_CLOTH.id) > 0;
    if (received()) return true;
    if (!(await talkAt(UP_NPC.KOFTIK_BRIDGE, UP_TILE.KOFTIK_BRIDGE, ['Not to worry'], log))) return false;
    if (await Execution.delayUntilTicks(received, 3)) return true;
    log('Koftik dialogue ended without a damp cloth in the pack');
    return false;
}

/** Damp cloth on a bronze arrow, then the tinderbox on the result. */
export async function makeFireArrow(log: (m: string) => void): Promise<boolean> {
    if (heldId(UP_ITEM.LIT_ARROW.id) > 0) {
        return true;
    }
    if (heldId(UP_ITEM.UNLIT_ARROW.id) === 0) {
        const cloth = Inventory.items().find(item => item.id === UP_ITEM.DAMP_CLOTH.id);
        const arrow = Inventory.items().find(item => item.id === UP_ITEM.BRONZE_ARROW.id);
        if (!cloth || !arrow) {
            log(`missing ${cloth ? 'a bronze arrow' : 'the damp cloth'} for the fire arrow`);
            return false;
        }
        if (!(await cloth.useOn(arrow))) {
            return false;
        }
        if (!(await driveUntil(() => heldId(UP_ITEM.UNLIT_ARROW.id) > 0, [], log, 10_000))) {
            log('the damp cloth would not wrap an arrow');
            return false;
        }
    }
    const unlit = Inventory.items().find(item => item.id === UP_ITEM.UNLIT_ARROW.id);
    const tinderbox = Inventory.items().find(item => item.id === UP_ITEM.TINDERBOX.id);
    if (!unlit || !tinderbox) {
        log(`missing ${unlit ? 'the tinderbox' : 'the unlit arrow'} to light the fire arrow`);
        return false;
    }
    // Why: `[opheldu,tinderbox]` fires off the target, so the arrow is the item used and the tinderbox is the target.
    if (!(await unlit.useOn(tinderbox))) {
        return false;
    }
    return driveUntil(() => heldId(UP_ITEM.LIT_ARROW.id) > 0, [], log, 10_000);
}

// Why: the shortbow is two-handed, so wielding it puts the weapon and the shield in the pack, a slot more than the bow left. After a miss the next damp cloth and wrapped arrow then find one free slot of the two.
let pushedOff: string[] = [];

/** Put back the weapon and shield the bow pushed off; true once none of them is left in the pack. */
export async function restorePushedOff(log: (m: string) => void): Promise<boolean> {
    for (const name of pushedOff) {
        if (!Equipment.contains(name) && Inventory.first(name) !== null && !(await Equipment.equip(name))) {
            log(`could not put the ${name} back on after the missed shot`);
        }
    }
    pushedOff = pushedOff.filter(name => !Equipment.contains(name) && Inventory.first(name) !== null);
    return pushedOff.length === 0;
}

/** Bow in hand, lit arrow in the quiver, the rope shot reads both off `worn`. */
export async function armFireArrow(log: (m: string) => void, bows: ReadonlySet<number> = BOW_IDS): Promise<boolean> {
    if (!Equipment.items().some(item => BOW_IDS.has(item.id))) {
        const bow = Inventory.items().find(item => bows.has(item.id));
        if (bow) {
            pushedOff = Equipment.items()
                .filter(item => item.slot === 3 || item.slot === 5)
                .map(item => item.name)
                .filter((name): name is string => name !== null);
        }
        if (!bow || !(await Equipment.equipById(bow.id))) {
            log(bow ? `could not wield the ${bow.name ?? 'bow'}` : 'no usable bow for the bridge');
            return false;
        }
    }
    if (!(await Equipment.equipById(UP_ITEM.LIT_ARROW.id))) {
        log('could not equip the lit arrow');
        return false;
    }
    return true;
}

// Why: `inv_del(worn, $worn_ammo, 1)` runs before the `stat_random(ranged, 160, 300)` roll and one damp cloth makes one arrow, so a loop fires every later shot from an empty quiver. Koftik hands over another cloth when the pack has none, so the retry is decide() rebuilding the arrow and this step fires once.
// Why: the trigger is `aploc1`, which only runs within 10 tiles and with line of sight (`inApproachDistance`). A stand that fails either produces no script at all, which reads like a miss unless the chat is read, and the map data can't answer line of sight, so the stands are probed until one draws a reply.
const SHOT_STANDS: readonly Tile[] = [
    new Tile(2448, 9721, 0),
    new Tile(2447, 9720, 0),
    new Tile(2450, 9720, 0),
    new Tile(2446, 9722, 0),
    new Tile(2452, 9721, 0)
];

/** Fire the lit arrow at the bridge stay rope; the script walks the player across on a hit. */
export async function shootGuiderope(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(UP_TILE.KOFTIK_BRIDGE, 6, log))) return false;
    for (const stand of SHOT_STANDS) {
        // Why: these 5 stands are a few tiles apart in one pocket, so an unwalkable stand is the next stand's turn. `walkTo` reaches for the pocket traveller, and one bad stand sent it sweeping the cavern end to end.
        if (!(await Traversal.walkResilient(stand, { radius: 0, attempts: 1, timeoutMs: 20_000 }))) {
            continue;
        }
        const rope = await findSceneTarget(() => locById(UP_LOC.GUIDEROPE, null, 12));
        if (!rope) {
            log('no bridge guide rope in range of the shooting stand');
            return false;
        }
        const mark = GameMessages.mark();
        if (!(await rope.interact('Fire-at'))) {
            log(`the guide rope refused Fire-at (ops: ${rope.actions().join(' | ')})`);
            return false;
        }
        const crossed = await driveUntil(() => (Game.tile()?.x ?? 9999) < 2445, [], log, 12_000);
        if (crossed) {
            log(`the arrow impaled the rope from (${stand.x},${stand.z})`);
            return true;
        }
        const replies = GameMessages.since(mark).map(m => m.text);
        const said = replies.join(' | ');
        // Why: "I can't reach that!" is the server's path search dead-ending, so the script never ran and no arrow was spent; this stand is wrong.
        if (said.length === 0 || replies.some(text => CANT_REACH.test(text))) {
            log(`(${stand.x},${stand.z}) cannot reach the rope — trying the next stand`);
            continue;
        }
        log(`the shot did not carry from (${stand.x},${stand.z}) — server said: ${said}`);
        await restorePushedOff(log);
        return false;
    }
    log('no shooting stand drew a reply from the guide rope');
    return false;
}

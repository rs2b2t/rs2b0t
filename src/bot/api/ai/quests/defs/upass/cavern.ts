import { Execution } from '../../../../execution/Execution.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { Reach } from '../../../../walking/Reach.js';
import Tile from '../../../../../geometry/Tile.js';
import { talkChoosingBy, type LineRule } from '../../exec/primitives.js';
import { driveUntil, heldId, findSceneTarget } from '../../exec/prompts.js';
import { DirectNavigator } from '../../../../../event/webwalk/DirectNavigator.js';
import { QUEST_FOOD_ITEMS, carriedRations } from '../../food.js';
import type { QuestSnapshot } from '../../engine/types.js';
import { MEAL_GP, UP_ITEM, UP_LOC, UP_NPC, UP_TILE, held, insideWitchHouse } from './areas.js';
import { driveThroughBoxes, locById, walkTo } from './bridge.js';
import { chestForm } from './chest.js';
import { FOOD_TARGET } from './supplies.js';
export { ascendFromDwarves } from './pass.js';

async function talkTo(
    npcId: number, name: string, near: Tile, prefer: string[], log: (m: string) => void, rules: readonly LineRule[] = []
): Promise<boolean> {
    if (!(await walkTo(near, 2, log))) {
        return false;
    }
    const npc = await findSceneTarget(() => Npcs.query().where(n => n.id === npcId).within(12).nearest());
    if (!npc) {
        log(`no ${name} near (${near.x},${near.z})`);
        return false;
    }
    if ((await Reach.npcDialog({ name: npc.name ?? name, near, log })) !== 'done') {
        log(`no dialogue with ${name}`);
        return false;
    }
    return talkChoosingBy(npc.name ?? name, rules, prefer, log);
}

/** Down the wall tunnel into the dwarves' cave. */
export async function descendToDwarves(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(UP_TILE.TUNNEL_TO_DWARVES, 3, log))) {
        return false;
    }
    const tunnel = await findSceneTarget(() => locById(UP_LOC.TUNNEL_DOWN, null, 8));
    const op = tunnel?.actions()[0];
    if (!tunnel || !op || !(await tunnel.interact(op))) {
        log('no wall tunnel down to the dwarves');
        return false;
    }
    // Why: the first descent adds Koftik and opens his `~mesbox` greeting, which a chat driver cannot dismiss.
    return driveThroughBoxes(() => (Game.tile()?.z ?? 0) > 9700, [], log, 20_000);
}

/** Nilhoof points at the witch and moves the stage on. */
export const askNilhoof = (log: (m: string) => void): Promise<boolean> =>
    talkTo(UP_NPC.NILHOOF, 'Nilhoof', UP_TILE.NILHOOF, [], log);

export async function reclaimDoll(log: (m: string) => void): Promise<boolean> {
    const hasDoll = () => heldId(UP_ITEM.DOLL.id) > 0;
    if (hasDoll()) return true;
    if (Inventory.isFull()) {
        const vial = Inventory.items().find(item => item.name === 'Vial');
        const food = Inventory.items().find(item => item.actions().includes('Eat'));
        const freed = vial ? await vial.interact('Drop') : await food?.interact('Eat');
        if (!freed || !(await Execution.delayUntil(() => Inventory.free() > 0, 3000))) {
            log('need one free slot to reclaim the doll from Nilhoof');
            return false;
        }
    }
    await askNilhoof(log);
    return hasDoll();
}

/** Klank hands over a tinderbox, and the gauntlets once the doll is found. */
export const askKlank = (log: (m: string) => void): Promise<boolean> =>
    talkTo(UP_NPC.KLANK, 'Klank', UP_TILE.KLANK, ['What happened to them?', 'Take care Klank'], log);

// Why: both of Kamen's menus read "Okay then." and "No thanks.". The first offers his brew, which takes 3 Agility off an account with bridges to cross; the second sells the food.
const KAMEN_RULES: readonly LineRule[] = [
    { whenLine: 'want some?', choose: 'No thanks.' },
    { whenLine: 'good meal', choose: 'Okay then.' }
];

/** A meal is a meat pie, a stew and a loaf, each in its own slot. */
const MEAL_SLOTS = 3;
/** The food below which the way up to the demons and Iban is not begun without a visit to Kamen. */
const MEAL_FLOOR = 5;
const EMPTY_BOWL = 1923;

let kamenRefused = false;

/** True while Kamen would sell the pack the food it lacks. One visit that brings nothing is the last. */
export function mealsDue(snap: QuestSnapshot): boolean {
    return !kamenRefused && carriedRations(snap) < MEAL_FLOOR
        && held(snap, UP_ITEM.COINS) >= MEAL_GP && (snap.freeSlots ?? 0) >= MEAL_SLOTS;
}

/** Kamen sells food in the dwarves' camp, the only counter past the cave mouth. */
export async function buyMeals(log: (m: string) => void): Promise<boolean> {
    const food = (): number => QUEST_FOOD_ITEMS.reduce((sum, item) => sum + heldId(item.id), 0);
    const before = food();
    while (food() < FOOD_TARGET && heldId(UP_ITEM.COINS.id) >= MEAL_GP) {
        // Why: an eaten stew leaves its bowl, which holds the slot for nothing.
        for (const bowl of Inventory.items().filter(item => item.id === EMPTY_BOWL)) {
            await bowl.interact('Drop');
            await Execution.delayTicks(1);
        }
        const had = food();
        if (Inventory.free() < MEAL_SLOTS || !(await talkTo(UP_NPC.KAMEN, 'Kamen', UP_TILE.KAMEN, [], log, KAMEN_RULES))
            || !(await Execution.delayUntil(() => food() > had, 3000))) {
            break;
        }
    }
    // Why: the food is a help and not a gate, so a visit that brought none is not asked again and the quest goes on with what it has.
    if (food() === before) {
        kamenRefused = true;
        log('Kamen sold no food; going on with what the pack holds');
    }
    return true;
}

/** The soulless bite for 10 unless the gauntlets are on. */
export async function wearGauntlets(log: (m: string) => void): Promise<boolean> {
    if (heldId(UP_ITEM.GAUNTLETS.id) === 0) {
        return true;
    }
    if (!(await Equipment.equip(UP_ITEM.GAUNTLETS.name))) {
        log("could not wear Klank's gauntlets");
        return false;
    }
    return true;
}

/** Bag the witch's cat from the platform below her house. */
export async function catchCat(log: (m: string) => void): Promise<boolean> {
    if (heldId(UP_ITEM.WITCH_CAT.id) > 0) {
        return true;
    }
    if (!(await walkTo(UP_TILE.WITCH_CAT, 2, log))) {
        return false;
    }
    // Why: the cat wanders its platform, so the query reaches further than the walk radius, and it says what it found because a silent false alternates the step between fetching a cat and knocking with nothing.
    const cat = await findSceneTarget(() => Npcs.query().where(n => n.id === UP_NPC.WITCH_CAT).within(20).nearest());
    const op = cat?.actions()[0];
    if (!cat || !op) {
        const at = Game.tile();
        log(`no witches cat within twenty of (${at?.x},${at?.z}) — free slots ${Inventory.free()}`);
        return false;
    }
    if (!(await cat.interact(op))) {
        log(`'${op}' would not send at the cat`);
        return false;
    }
    return driveUntil(() => heldId(UP_ITEM.WITCH_CAT.id) > 0, [], log, 12_000);
}

// Why: knocking draws Kardia out only if the cat is already by the door; the door's op1 answers with 25% damage while she's inside.
// Why: the knock takes the cat and the journal never records it, so a snapshot reads "no cat, no doll" before and after the knock. Catching, knocking and opening the chest are one step, ending on the doll, which the journal does record.

/** Take the cat to Kardia's door, knock, and lift the doll from her chest while she is outside. */
export async function stealTheDoll(log: (m: string) => void): Promise<boolean> {
    for (let round = 0; round < 3; round++) {
        if (heldId(UP_ITEM.DOLL.id) > 0) {
            return true;
        }
        // Why: the cat first, because the chest is across the platforms and finding her still inside costs the trip twice. A cat that can't be caught is usually already at her door from an earlier round, so the chest is still tried.
        if (heldId(UP_ITEM.WITCH_CAT.id) === 0) {
            await catchCat(log);
        }
        if (heldId(UP_ITEM.WITCH_CAT.id) > 0 && !(await distractWitch(log))) {
            log('Kardia would not come to the door');
        }
        if (await lootWitchChest(log)) {
            return true;
        }
    }
    return heldId(UP_ITEM.DOLL.id) > 0;
}

// Why: from the door's own tile the knock draws no reply at all, no "You knock on the door...", no "I can't reach that!", so the op is dropped before the script. A wall is operated from a side and which side isn't knowable here, so every side gets a turn and reports the chat on one line, because the harness only surfaces a few log lines per poll.

/** Out of Kardia's house, which the navigator has no way out of. */
export async function leaveWitchHouse(log: (m: string) => void): Promise<boolean> {
    const mark = GameMessages.mark();
    for (let tries = 0; tries < 4 && insideWitchHouse(Game.tile()); tries++) {
        const shut = locById(UP_LOC.WITCH_DOOR, 'Open', 8);
        if (shut && !(await shut.interact('Open'))) {
            log("the way out of Kardia's house would not open");
        }
        await driveUntil(() => locById(UP_LOC.WITCH_DOOR, 'Open', 8) === null, [], log, 6_000);
        // Why: the collision pack still calls the door tile blocked, so the navigator won't click; a raw walk leaves the pathing to the server, which can see the opened door.
        await DirectNavigator.walkTo(UP_TILE.WITCH_DOOR_OUT, 0, 15_000);
    }
    if (!insideWitchHouse(Game.tile())) {
        return true;
    }
    const at = Game.tile();
    const said = GameMessages.since(mark).map(m => m.text).filter(t => !t.startsWith('get ')).slice(-3).join(' / ');
    log(`still shut in Kardia's house at (${at?.x},${at?.z}) — said: ${said || 'nothing'}`);
    return false;
}

/** Knock with the cat in the pack, which puts it down and takes her away from the chest. */
export async function distractWitch(log: (m: string) => void): Promise<boolean> {
    const gone = (): boolean => heldId(UP_ITEM.WITCH_CAT.id) === 0;
    const door = UP_TILE.WITCH_DOOR;
    const stands = [
        door,
        new Tile(door.x, door.z + 1, door.level),
        new Tile(door.x, door.z - 1, door.level),
        new Tile(door.x - 1, door.z, door.level),
        new Tile(door.x + 1, door.z, door.level)
    ];
    const tried: string[] = [];
    for (const stand of stands) {
        if (!(await walkTo(stand, 0, log))) {
            tried.push(`(${stand.x},${stand.z}) unreachable`);
            continue;
        }
        const loc = await findSceneTarget(() => locById(UP_LOC.WITCH_DOOR, null, 16));
        if (!loc) {
            tried.push(`(${stand.x},${stand.z}) no door`);
            continue;
        }
        const mark = GameMessages.mark();
        if (await loc.interact('Knock') && await driveUntil(gone, [], log, 8_000)) {
            return true;
        }
        // Why: `oplocu` reaches the same drop label with no op index to resolve.
        const cat = Inventory.items().find(item => item.id === UP_ITEM.WITCH_CAT.id);
        if (cat && await cat.useOn(loc) && await driveUntil(gone, [], log, 8_000)) {
            return true;
        }
        const said = GameMessages.since(mark).map(m => m.text).filter(t => !t.startsWith('get ')).slice(-2).join(' ');
        // Why: the drop sets a bit that's never cleared, so a later knock says she's busy with the cat. That's the distraction holding, and the cat respawns, so reading it as failure catches a second cat and knocks all day.
        if (said.includes('talking to her cat')) {
            return true;
        }
        tried.push(`(${stand.x},${stand.z}) ${said || 'silence'}`);
    }
    log(`the door would not take the cat — ${tried.join(' | ')}`);
    return false;
}

// Why: the second box at any stage past `^upass_spoken_nilhoof` is the chest saying the doll isn't coming, which is an answer.
const DOLL_GONE = /doll's gone/i;

/** Open the house and take the doll out of the chest. */
export async function lootWitchChest(log: (m: string) => void): Promise<boolean> {
    if (heldId(UP_ITEM.DOLL.id) > 0) {
        return true;
    }
    // Why: the chest is 2 locs and the first Open turns it into the other for 20 ticks, so a retry inside that window asks for the form standing there, see `chest.ts`.
    const form = chestForm((id, op) => locById(id, op, 10) !== null);
    // Why: `~mesbox` ends in `.if_openchat`, so the chest's box is a chat modal and `Modals.isOpen()` reads `main` alone and never sees it. Both modals count.
    const prompted = (): boolean =>
        heldId(UP_ITEM.DOLL.id) > 0 || ChatDialog.isOpen() || ChatDialog.canContinue() || Modals.isOpen();
    // Why: the chest is 2 tiles from the door on the other side of Kardia's wall, so a distance walk reports arrival from the street and the server refuses the click. `Reach.locOp` opens what stands in the way.
    const status = await Reach.locOp({
        name: 'Chest',
        id: form.id,
        op: form.op,
        near: UP_TILE.WITCH_CHEST,
        within: 10,
        expect: prompted,
        expectMs: 20_000,
        log
    });
    if (status === 'unreachable') {
        log("could not get inside Kardia's house");
        return false;
    }
    // Why: `@search_cavewitch_chest` is `~mesbox`, `p_pausebutton`, 3 ticks, `~mesbox`, `inv_add`, so the doll lands only once both boxes are clicked through, with nothing open in between. Only continue advances a `p_pausebutton`; `Player.closeModal` throws the suspended script away.
    // Why: at any stage past `^upass_spoken_nilhoof` the second box says the doll is gone and `~chatplayer` frames follow, so the chain is driven to its end and reported.
    let empty = false;
    const done = (): boolean => {
        if (ChatDialog.texts().some(text => DOLL_GONE.test(text))) {
            empty = true;
        }
        return heldId(UP_ITEM.DOLL.id) > 0
            || (empty && !ChatDialog.isOpen() && !ChatDialog.canContinue());
    };
    await driveThroughBoxes(done, [], log, 25_000);
    if (heldId(UP_ITEM.DOLL.id) > 0) {
        return true;
    }
    log(empty ? "Kardia's chest is empty — the doll has already been taken" : 'the chest gave up no doll');
    return false;
}

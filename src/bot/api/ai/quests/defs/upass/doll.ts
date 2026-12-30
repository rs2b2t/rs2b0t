import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Skills } from '../../../../skills/Skills.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { Reachability } from '../../../../../event/webwalk/geometry/Reachability.js';
import type { Npc } from '../../../../model/Npc.js';
import Tile from '../../../../../geometry/Tile.js';
import { driveBoxes, findSceneTarget, driveUntil, heldId, settleScene } from '../../exec/prompts.js';
import type { CustomStepProgress, QuestSnapshot } from '../../engine/types.js';
import { UP_AMULETS, UP_ITEM, UP_LOC, UP_NPC, UP_TILE, countHeld, insideIbanTemple, upassArea, type UpassItem } from './areas.js';
import { locById, walkTo } from './bridge.js';
import { askKlank } from './cavern.js';
import { recoverForFight, waitForFight } from './health.js';
import { BOW_IDS } from './supplies.js';

/** Rub an element into the doll. */
async function rubIntoDoll(element: UpassItem, log: (m: string) => void): Promise<boolean> {
    const held = Inventory.items().find(item => item.id === element.id);
    const doll = Inventory.items().find(item => item.id === UP_ITEM.DOLL.id);
    if (!held || !doll) {
        log(`missing ${held ? 'the doll' : element.name} to complete the doll`);
        return false;
    }
    if (!(await held.useOn(doll))) {
        return false;
    }
    return driveUntil(() => heldId(element.id) === 0, [], log, 20_000);
}

export const rubAshes = (log: (m: string) => void): Promise<boolean> => rubIntoDoll(UP_ITEM.ASHES, log);
export const rubShadow = (log: (m: string) => void): Promise<boolean> => rubIntoDoll(UP_ITEM.SHADOW, log);
export const rubDove = (log: (m: string) => void): Promise<boolean> => rubIntoDoll(UP_ITEM.DOVE, log);

/** Bucket under the dwarves' brew barrel. */
export async function fillBrew(log: (m: string) => void): Promise<boolean> {
    if (heldId(UP_ITEM.DWARF_BREW.id) > 0) {
        return true;
    }
    // Why: the barrel's south approach rotates west inside the hut.
    const tap = UP_TILE.BREW_BARREL.translate(-1, 0);
    if (!(await Traversal.walkResilient(tap, { radius: 0, sceneRadius: 0, attempts: 2, ...Traversal.pureWalk, log }))) {
        return false;
    }
    const here = Game.tile();
    if (!here || !tap.equals(here)) {
        log('could not reach the tap inside the dwarf hut');
        return false;
    }
    const barrel = await findSceneTarget(() => locById(UP_LOC.BREW_BARREL, null, 1));
    const bucket = Inventory.items().find(item => item.id === UP_ITEM.BUCKET.id);
    if (!barrel || !bucket) {
        log(`missing ${barrel ? 'an empty bucket' : 'the brew barrel'}`);
        return false;
    }
    if (!(await bucket.useOn(barrel))) {
        return false;
    }
    return driveUntil(() => heldId(UP_ITEM.DWARF_BREW.id) > 0, [], log, 12_000);
}

async function reserveDollSlot(element: UpassItem, log: (m: string) => void): Promise<boolean> {
    if (!Inventory.isFull()) return true;
    const spent = Inventory.first(UP_ITEM.RAILING.id) ?? Inventory.first(UP_ITEM.HISTORY.id);
    if (await spent?.interact('Drop') && await Execution.delayUntil(() => Inventory.free() > 0, 3000)) return true;
    log(`need one free slot for ${element.name}`);
    return false;
}

export async function takeGauntlets(log: (m: string) => void): Promise<boolean> {
    const received = () => heldId(UP_ITEM.GAUNTLETS.id) > 0;
    if (received()) return true;
    if (!(await reserveDollSlot(UP_ITEM.GAUNTLETS, log))) return false;
    if (!(await askKlank(log))) return false;
    if (await Execution.delayUntilTicks(received, 3)) return true;
    log('Klank dialogue ended without gauntlets in the pack');
    return false;
}

// Why: the tomb only takes the brew with the doll in hand and only burns once soaked, so the pour and the light are 2 uses of the same loc, in that order.

/** Pour the brew over Iban's tomb, then light it, and take the ashes. */
export async function burnTomb(log: (m: string) => void): Promise<boolean> {
    if (heldId(UP_ITEM.ASHES.id) > 0) {
        return true;
    }
    if (!(await walkTo(UP_TILE.IBAN_TOMB, 3, log))) {
        return false;
    }
    await settleScene();
    if (!(await reserveDollSlot(UP_ITEM.ASHES, log))) return false;
    if (heldId(UP_ITEM.DWARF_BREW.id) > 0) {
        const tomb = locById(UP_LOC.IBAN_TOMB_L, null, 8) ?? locById(UP_LOC.IBAN_TOMB_R, null, 8);
        const brew = Inventory.items().find(item => item.id === UP_ITEM.DWARF_BREW.id);
        if (!tomb || !brew) {
            log('no tomb to pour the brew over');
            return false;
        }
        if (!(await brew.useOn(tomb))) {
            return false;
        }
        if (!(await driveUntil(() => heldId(UP_ITEM.DWARF_BREW.id) === 0, [], log, 15_000))) {
            log('the tomb would not take the brew');
            return false;
        }
    }
    const tomb = locById(UP_LOC.IBAN_TOMB_L, null, 8) ?? locById(UP_LOC.IBAN_TOMB_R, null, 8);
    const tinderbox = Inventory.items().find(item => item.id === UP_ITEM.TINDERBOX.id);
    if (!tomb || !tinderbox) {
        log(`missing ${tomb ? 'a tinderbox' : 'the tomb'} to burn the corpse`);
        return false;
    }
    if (!(await tinderbox.useOn(tomb))) {
        return false;
    }
    return driveUntil(() => heldId(UP_ITEM.ASHES.id) > 0, [], log, 20_000);
}

// Why: a dead NPC leaves the scene, so "the target is gone" is the one completion signal that doesn't depend on a drop or a stale journal line.
async function killNpc(
    npcId: number, near: Tile, name: string, retreat: Tile, log: (m: string) => void, progress?: CustomStepProgress
): Promise<boolean> {
    const radius = 5;
    const here = Game.tile();
    // Why: After a pickup the next amulet can be across a bridge the retreat walk can't cross.
    const nearby = here && DEMONS.find(d => d.tile.distanceTo(here) <= radius);
    const minHp = await recoverForFight(name, nearby?.retreat ?? retreat, log, progress);
    if (minHp === null) return false;
    if (!(await walkTo(near, radius, log))) {
        return false;
    }
    await settleScene();
    if (EventSignal.pending() || Skills.effective('hitpoints') < minHp) return false;
    const find = (): Npc | null => Npcs.query().where(npc => npc.id === npcId).within(20).nearest();
    const target = find();
    if (!target) {
        log(`no ${name} near (${near.x},${near.z}) — already dead this spawn`);
        return true;
    }
    if (!(await target.interact('Attack'))) {
        log(`could not attack ${name}`);
        return false;
    }
    if (!(await waitForFight(npcId, 20, retreat, log))) return false;
    // Why: these all wander, so one absent poll can be "walked out of the query", and a false kill sends the leg looking for a drop that was never made. It has to still be gone a moment later.
    if (await Execution.delayUntilTicks(() => find() !== null, 3)) {
        log(`${name} only wandered out of range`);
        return false;
    }
    return true;
}

/** Kalrag's fluids smear onto the doll on her death, so the doll has to be in the pack. */
export async function killKalrag(log: (m: string) => void, progress?: CustomStepProgress): Promise<boolean> {
    if (heldId(UP_ITEM.DOLL.id) === 0) {
        log('no doll of Iban in the pack — killing Kalrag now would waste the blood');
        return false;
    }
    if (!(await killNpc(UP_NPC.KALRAG, UP_TILE.KALRAG, 'Kalrag', UP_TILE.KALRAG_OUT, log, progress))) {
        return false;
    }
    // Why: Kalrag's death turns every blessed spider near on the account at once (28 hitpoints in one tick have been seen), and each hit shuts the journal the next step opens first.
    if (!(await walkTo(UP_TILE.KALRAG_OUT, 4, log))) {
        log('Kalrag is dead, but the account is still in reach of the spiders');
    }
    return true;
}

const DEMONS: readonly { npc: number; amulet: UpassItem; tile: Tile; name: string; retreat: Tile }[] = [
    { npc: UP_NPC.DOOMION, amulet: UP_ITEM.AMULET_DOOMION, tile: UP_TILE.DOOMION, name: 'Doomion', retreat: UP_TILE.DOOMION_RETREAT },
    { npc: UP_NPC.HOLTHION, amulet: UP_ITEM.AMULET_HOLTHION, tile: UP_TILE.HOLTHION, name: 'Holthion', retreat: UP_TILE.HOLTHION_RETREAT },
    { npc: UP_NPC.OTHAINIAN, amulet: UP_ITEM.AMULET_OTHAINIAN, tile: UP_TILE.OTHAINIAN, name: 'Othainian', retreat: UP_TILE.OTHAINIAN_RETREAT }
];

export function amuletsHeld(snap: QuestSnapshot): number {
    return countHeld(snap, UP_AMULETS);
}

/** Kill whichever demon still owes an amulet, then take it off the floor. */
export async function killDemon(log: (m: string) => void, progress?: CustomStepProgress): Promise<boolean> {
    const owed = DEMONS.find(d => heldId(d.amulet.id) === 0);
    if (!owed) {
        return true;
    }
    if (!(await killNpc(owed.npc, owed.tile, owed.name, owed.retreat, log, progress))) {
        return false;
    }
    const drop = GroundItems.query().where(item => item.id === owed.amulet.id).within(10).nearest();
    if (!drop) {
        log(`${owed.name} died but left no amulet in reach`);
        return false;
    }
    if (!(await drop.interact('Take'))) {
        return false;
    }
    return driveUntil(() => heldId(owed.amulet.id) > 0, [], log, 10_000);
}

/** The 3 amulets unseal the chest that holds Iban's shadow. */
export async function openSealedChest(log: (m: string) => void): Promise<boolean> {
    if (heldId(UP_ITEM.SHADOW.id) > 0) {
        return true;
    }
    if (!(await walkTo(UP_TILE.SEALED_CHEST, 3, log))) {
        return false;
    }
    const chest = await findSceneTarget(() => locById(UP_LOC.SEALED_CHEST, null, 8));
    const op = chest?.actions()[0];
    if (!chest || !op || !(await chest.interact(op))) {
        log('no sealed chest on the demons platform');
        return false;
    }
    return driveUntil(() => heldId(UP_ITEM.SHADOW.id) > 0, [], log, 20_000);
}

// Why: the cage is an `aploc` whose script force-walks and returns in silence if you're more than 2 tiles from the loc's coordinate, so a radius of 3 satisfies the walk and fails the script. The approach is tight and the failure quotes the chat.

/** Search the soulless cages for Iban's dove; the gauntlets stop the bite. */
export async function searchCages(log: (m: string) => void): Promise<boolean> {
    if (heldId(UP_ITEM.DOVE.id) > 0) {
        return true;
    }
    if (!(await walkTo(UP_TILE.CAGE_DOVE, 1, log))) {
        return false;
    }
    const cage = await findSceneTarget(() => locById(UP_LOC.CAGE_DOVE, null, 8));
    const op = cage?.actions()[0];
    if (!cage || !op) {
        const at = Game.tile();
        log(`no soulless cage holding the dove within eight of (${at?.x},${at?.z})`);
        return false;
    }
    if (!(await reserveDollSlot(UP_ITEM.DOVE, log))) return false;
    const mark = GameMessages.mark();
    if (!(await cage.interact(op))) {
        log(`'${op}' would not send at the cage`);
        return false;
    }
    if (await driveUntil(() => heldId(UP_ITEM.DOVE.id) > 0, [], log, 20_000)) {
        return true;
    }
    const at = Game.tile();
    const said = GameMessages.since(mark).map(m => m.text).filter(t => !t.startsWith('get ')).slice(-3).join(' / ');
    log(`the cage gave no dove from (${at?.x},${at?.z}) — said: ${said || 'nothing'}`);
    return false;
}

// Why: the doors only open for the robes of Zamorak and nothing else on. The script counts worn slots and wants 2, so the armour comes off here and goes back on after the throw. The robes drop from Iban disciples: level 13, 20 hitpoints, a dozen on the approach.

// Why: 13 disciples line the approach and `nearest()` can pick one through the temple wall, where the attack sends and nothing happens. Take them by distance but only where a cardinal neighbour is standable, give each a short wait, and say what happened when none dies.

const ROBES = [UP_ITEM.ZAM_TOP, UP_ITEM.ZAM_BOTTOM];

function hasRobe(robe: UpassItem): boolean {
    return heldId(robe.id) > 0 || Equipment.items().some(item => item.id === robe.id);
}

/** Kill a disciple for both halves of the robe of Zamorak. */
async function robeFromDisciple(log: (m: string) => void): Promise<boolean> {
    if (ROBES.every(hasRobe)) {
        return true;
    }
    if (!(await walkTo(UP_TILE.DISCIPLE, 6, log))) {
        return false;
    }
    await settleScene();
    const standable = (npc: Npc): boolean => {
        const t = npc.tile();
        return [[1, 0], [-1, 0], [0, 1], [0, -1]]
            .some(([dx, dz]) => Reachability.canReach(new Tile(t.x + dx!, t.z + dz!, t.level),
                { adjacentOk: true, maxSteps: 600 }));
    };
    const tried: string[] = [];
    const failed = new Set<number>();
    for (let round = 0; round < 4 && !ROBES.every(hasRobe); round++) {
        const target = Npcs.query()
            .where(npc => npc.id === UP_NPC.DISCIPLE && !failed.has(npc.index))
            .within(20)
            .results()
            .filter(standable)
            .sort((a, b) => a.distance() - b.distance())[0];
        if (!target) {
            const at = Game.tile();
            log(`no Iban disciple in reach of (${at?.x},${at?.z}) — tried ${tried.join(' ') || 'none'}`);
            return false;
        }
        const where = target.tile();
        const mark = GameMessages.mark();
        // Why: disciples wander, so "no disciple on that tile" is satisfied by one walking away. The server index is the identity that dies.
        const slot = target.index;
        const gone = (): boolean => Npcs.query().where(npc => npc.index === slot).nearest() === null;
        if (await target.interact('Attack') && await driveUntil(gone, [], log, 45_000)) {
            for (const robe of ROBES) {
                if (hasRobe(robe)) continue;
                const drop = GroundItems.query().where(item => item.id === robe.id).within(10).nearest();
                if (drop && await drop.interact('Take')) {
                    await driveUntil(() => heldId(robe.id) > 0, [], log, 10_000);
                }
            }
            tried.push(`(${where.x},${where.z})dead`);
            continue;
        }
        failed.add(slot);
        const said = GameMessages.since(mark).map(m => m.text).filter(t => !t.startsWith('get ')).slice(-1).join('');
        tried.push(`(${where.x},${where.z})${said || 'nothing'}`);
    }
    if (ROBES.every(hasRobe)) {
        return true;
    }
    log(`no pair of robes off four disciples — ${tried.join(' | ')}`);
    return false;
}

// Why: the rope, spade, bucket, bow, arrows and the book from Kardia's chest are all used up by now. The pack reaches the temple with 4 or 5 free slots and the strip needs 6, so the spent kit goes on the floor.
const SPENT: readonly UpassItem[] = [
    UP_ITEM.ROPE, UP_ITEM.SPADE, UP_ITEM.BUCKET, UP_ITEM.SHORTBOW, UP_ITEM.BRONZE_ARROW, UP_ITEM.HISTORY
];

async function shedSpentKit(need: number, log: (m: string) => void): Promise<void> {
    const dropped: string[] = [];
    for (const spent of SPENT) {
        if (Inventory.free() >= need) {
            break;
        }
        const item = Inventory.items().find(i => i.id === spent.id || (spent.id === UP_ITEM.SHORTBOW.id && BOW_IDS.has(i.id)));
        const op = item?.actions().find(o => /drop/i.test(o));
        if (item && op && await item.interact(op)) {
            await Execution.delayTicks(1);
            dropped.push(spent.name);
        }
    }
    if (dropped.length > 0) {
        log(`dropped ${dropped.join(', ')} to make room for the robes`);
    }
}

async function wearOnlyRobes(log: (m: string) => void): Promise<boolean> {
    for (const robe of ROBES) {
        if (!(await Equipment.equipById(robe.id))) {
            log(`the ${robe.name} would not go on`);
            return false;
        }
    }
    const extra = Equipment.items().filter(item => !ROBES.some(robe => robe.id === item.id));
    await shedSpentKit(extra.length, log);
    for (const worn of extra) {
        const name = worn.name;
        if (name !== null && !(await Equipment.unequip(name))) {
            log(`could not take off ${name}`);
            return false;
        }
    }
    const on = Equipment.items();
    return on.length === ROBES.length && ROBES.every(robe => on.some(item => item.id === robe.id));
}

// Why: opening a door swaps the loc to its open variant and you stay put, so the walk inside is a second step and standing on the temple floor is the only proof.

/** Iban's temple doors, and the walk through them. */
export async function openIbanDoor(log: (m: string) => void, progress?: CustomStepProgress): Promise<boolean> {
    if (!insideIbanTemple(Game.tile())) {
        if (!(await robeFromDisciple(log)) || !(await wearOnlyRobes(log))) {
            return false;
        }
        if (!(await walkTo(UP_TILE.IBAN_DOOR, 3, log))) {
            return false;
        }
        const minHp = await recoverForFight('Iban', UP_TILE.IBAN_DOOR.translate(1, 0), log, progress);
        if (minHp === null) return false;
        const shut = await findSceneTarget(() => locById(UP_LOC.IBAN_DOOR_L, null, 8) ?? locById(UP_LOC.IBAN_DOOR_R, null, 8));
        const op = shut?.actions()[0];
        if (shut && op) {
            if (EventSignal.pending() || Skills.effective('hitpoints') < minHp) return false;
            if (!(await shut.interact(op))) {
                log("the doors on Iban's temple would not open");
                return false;
            }
            // Why: the script force-moves you a tile west as it opens, so the door is the entry. There's no walk after: the pack has no walkable floor in the temple at all, altar and Iban's tile included.
            await driveUntil(() => insideIbanTemple(Game.tile()), [], log, 12_000);
        }
    }
    if (insideIbanTemple(Game.tile())) {
        return true;
    }
    const at = Game.tile();
    log(`still outside the temple at (${at?.x},${at?.z})`);
    return false;
}

/** The doll into the pit of the damned. */
export async function throwDoll(log: (m: string) => void): Promise<boolean> {
    if (!insideIbanTemple(Game.tile())) {
        const at = Game.tile();
        log(`not in the temple to throw the doll — standing at (${at?.x},${at?.z})`);
        return false;
    }
    // Why: no walk first. The temple floor isn't in the collision pack, so any radius approach reports unreachable from where you stand; a use-on-loc leaves the pathing to the server, which can see the floor.
    const altar = await findSceneTarget(() => locById(UP_LOC.IBAN_ALTAR, null, 16));
    if (!altar) {
        log('missing the well of the damned');
        return false;
    }
    const mark = GameMessages.mark();
    const deadline = performance.now() + 30_000;
    while (performance.now() < deadline && insideIbanTemple(Game.tile())) {
        const doll = Inventory.first(UP_ITEM.DOLL.id);
        if (!doll || !(await doll.useOn(altar))) {
            log(doll ? 'the doll would not go on the well' : 'missing the doll of Iban');
            return false;
        }
        let last = Game.tile();
        let moved = Game.tick();
        const done = await driveBoxes(() => {
            const tile = Game.tile();
            const area = upassArea(tile);
            if (area === 'mainland' || (area === 'area2' && !Inventory.contains(UP_ITEM.DOLL.id))) return true;
            if (!tile || !insideIbanTemple(tile)) return false;
            if (!last || !Tile.from(tile).equals(last)) {
                last = tile;
                moved = Game.tick();
            }
            return Game.tick() - moved >= 3 && Inventory.contains(UP_ITEM.DOLL.id)
                && !GameMessages.sawSince(mark, /^You throw the doll of Iban into the pit/i);
        }, deadline - performance.now(), [], log);
        if (!done) break;
        if (!insideIbanTemple(Game.tile())) return upassArea(Game.tile()) === 'area2';
    }
    const said = GameMessages.since(mark).map(m => m.text).filter(t => !t.startsWith('get ')).slice(-3).join(' / ');
    log(`could not confirm the doll throw, heard ${said || 'nothing'}`);
    return false;
}

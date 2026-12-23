import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import type { Loc } from '../../../../model/Loc.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Traversal } from '../../../../walking/Traversal.js';
import type Tile from '../../../../../geometry/Tile.js';
import { EVIL_TOTEMS, FERTILE_SOILS, LQ_ID, LQ_LOC, LQ_LOC_ID, LQ_NPC } from './areas.js';
import { fight } from './fight.js';
import { enterJungle, talkGujuo } from './jungle.js';
import { clearBoxes, heldId, modalText, settleScene, useOnLoc } from './scene.js';

const PLANT_ATTEMPTS = 3;
const TREE_CHANGE_MS = 8000;

function nearestOf(tiles: readonly Tile[]): Tile {
    const here = Game.tile();
    if (!here) {
        return tiles[0]!;
    }
    return [...tiles].sort((a, b) => a.distanceTo(here) - b.distanceTo(here))[0]!;
}

function treeAt(id: number, soil: Tile): Loc | null {
    return Locs.query().within(6).where(loc => loc.id === id && loc.tile().equals(soil)).nearest();
}

async function useOnTree(itemId: number, treeId: number, soil: Tile): Promise<boolean> {
    const target = treeAt(treeId, soil);
    const item = Inventory.items().find(entry => entry.id === itemId);
    return !!item && !!target && item.useOn(target);
}

async function findSoil(log: (m: string) => void): Promise<Tile | null> {
    const here = Game.tile();
    if (!here) return null;
    const soils = [...FERTILE_SOILS].sort((a, b) => a.distanceTo(here) - b.distanceTo(here));
    for (const soil of soils) {
        if (!(await Traversal.walkResilient(soil.translate(-1, 0), { radius: 0, attempts: 2, timeoutMs: 180_000, log }))) continue;
        await settleScene();
        if (treeAt(LQ_LOC_ID.FERTILE_SOIL, soil)) return soil;
    }
    return null;
}

export async function growTotemPole(log: (m: string) => void): Promise<boolean> {
    if (heldId(LQ_ID.TOTEM_POLE) > 0) return true;
    if (!(await enterJungle(log))) return false;
    if (heldId(LQ_ID.RUNE_AXE) === 0 || heldId(LQ_ID.GOLD_BOWL_BLESSED_PURE) === 0) {
        log('planting needs a rune axe and a full blessed bowl in the pack');
        return false;
    }
    const soil = await findSoil(log);
    if (!soil) {
        log('could not find an open fertile soil patch');
        return false;
    }

    for (let attempt = 0; attempt < PLANT_ATTEMPTS; attempt++) {
        if (!(await useOnTree(LQ_ID.YOMMI_SEEDS_GERM, LQ_LOC_ID.FERTILE_SOIL, soil))) return false;
        const sprouted = () => treeAt(LQ_LOC_ID.YOMMI_SAPLING, soil) !== null;
        if (!(await Execution.delayUntil(() => sprouted() || modalText().includes('withers and dies'), TREE_CHANGE_MS))) {
            log('planting produced neither a sapling nor a withered seed');
            return false;
        }
        if (sprouted()) break;
        await clearBoxes();
        if (attempt + 1 === PLANT_ATTEMPTS || !heldId(LQ_ID.YOMMI_SEEDS_GERM)) {
            log('the planted seed withered before it could be watered');
            return false;
        }
    }

    for (const [item, target, next] of [
        [LQ_ID.GOLD_BOWL_BLESSED_PURE, LQ_LOC_ID.YOMMI_SAPLING, LQ_LOC_ID.YOMMI_ADULT],
        [LQ_ID.RUNE_AXE, LQ_LOC_ID.YOMMI_ADULT, LQ_LOC_ID.YOMMI_FELLED],
        [LQ_ID.RUNE_AXE, LQ_LOC_ID.YOMMI_FELLED, LQ_LOC_ID.YOMMI_TRIMMED],
        [LQ_ID.RUNE_AXE, LQ_LOC_ID.YOMMI_TRIMMED, LQ_LOC_ID.YOMMI_TOTEM]
    ] as const) {
        let changed = false;
        for (let attempt = 0; attempt < 2 && !changed; attempt++) {
            await useOnTree(item, target, soil);
            changed = await Execution.delayUntil(() => treeAt(next, soil) !== null, TREE_CHANGE_MS);
        }
        if (!changed) {
            log(`Yommi tree at ${soil} did not change from ${target} to ${next}`);
            return false;
        }
    }
    const carved = treeAt(LQ_LOC_ID.YOMMI_TOTEM, soil);
    if (!carved || !(await carved.interact('Lift'))) {
        log('the carved totem would not lift');
        return false;
    }
    return Execution.delayUntil(() => heldId(LQ_ID.TOTEM_POLE) > 0, 12_000);
}

const TOTEM_FIGHT_MS = 420_000;

// Why: the first time the new pole touches an evil one the demon comes out, and the second time, after he's dead, swaps them.

/** Put the new pole on an evil totem, fighting whatever comes out of it. */
export async function replaceEvilTotem(log: (m: string) => void): Promise<boolean> {
    if (heldId(LQ_ID.TOTEM_POLE) === 0) {
        return true;
    }
    if (!(await enterJungle(log))) {
        return false;
    }
    const totem = nearestOf(EVIL_TOTEMS);
    if (!(await Traversal.walkResilient(totem, { radius: 3, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    await settleScene();
    const enemyNear = (name: string): boolean => Npcs.query().name(name).action('Attack').within(14).exists();
    for (let attempt = 0; attempt < 6; attempt++) {
        if (heldId(LQ_ID.TOTEM_POLE) === 0) {
            return true;
        }
        if (!enemyNear(LQ_NPC.NEZIKCHENED)) {
            await useOnLoc(
                LQ_ID.TOTEM_POLE,
                { name: LQ_LOC.TOTEM_POLE, near: totem, within: 8, id: LQ_LOC_ID.EVIL_TOTEM },
                [],
                () => heldId(LQ_ID.TOTEM_POLE) === 0 || enemyNear(LQ_NPC.NEZIKCHENED),
                log
            );
            await clearBoxes();
        }
        if (heldId(LQ_ID.TOTEM_POLE) === 0) {
            return true;
        }
        // Why: with Viyeldi alive the demon comes alone; kill whatever is swinging.
        for (const name of [LQ_NPC.SAN_TOJALON, LQ_NPC.IRVIG_SENAY, LQ_NPC.RANALPH_DEVERE, LQ_NPC.NEZIKCHENED]) {
            if (enemyNear(name)) {
                await fight({ npc: name, done: () => !enemyNear(name), ms: TOTEM_FIGHT_MS }, log);
            }
        }
        await Execution.delayTicks(4);
    }
    log('the evil totem would not take the new pole');
    return false;
}

// Why: he offers the first line only once the gift is in neither the pack nor the bank, and it is the one that brings another.
export const GIFT_PREFER = ["I've lost the tribal gift you gave me.", 'Ok thanks for your help.', 'Do you have any news?'];

/** Gujuo's thanks for the swapped totem: the gilded pole the Guild wants. */
export const takeGildedTotem = talkGujuo(
    GIFT_PREFER,
    () => heldId(LQ_ID.GILDED_TOTEM) > 0,
    120_000
);

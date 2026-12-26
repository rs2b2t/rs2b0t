// docs/reference/quest-fight-model.md
import { itemName } from '#/bot/data/itemName.js';
import { Reachability } from '../../../../../event/webwalk/geometry/Reachability.js';
import Tile from '../../../../../geometry/Tile.js';
import { foodForms } from '../../../../combat/food.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import type { Npc } from '../../../../model/Npc.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { fightByHand } from '../../exec/openFight.js';
import { findSceneTarget, heldId, settleScene } from '../../exec/prompts.js';
import { foeByNpc } from '../../fight/melee.js';
import { armedSupplies, packedStyle, styleNow, upClose, type OpenFight } from '../../fight/style.js';
import { QUEST_RATIONS } from '../../food.js';
import { inGrotto, inSwamp, NS_ID, NS_NPC, NS_STAGE, NS_TILE } from './areas.js';
import { pickable } from './camp.js';

/** A Ghast, level 30, by hand with Protect from Melee flicked, or with Strikes within its reach. */
export const GHAST: OpenFight = { melee: { foe: foeByNpc(NS_NPC.GHAST)!, flick: true }, cast: [{ npc: NS_NPC.GHAST }] };
const GHASTS = 3;
/** Ticks before one ghast counts as stuck. */
const GUARD = 1000;
const SEARCH_RADIUS = 12;
const REACH_STEPS = 4096;

/** Where the pouch is filled and spent, by the camp and by the gate, each with a spot near it that no ghast follows to. */
const GROUNDS = [
    { pears: NS_TILE.CAMP_PEAR, hunt: NS_TILE.GHAST_HUNT, refuge: NS_TILE.STONES },
    { pears: NS_TILE.GATE_PEARS, hunt: NS_TILE.GATE_HUNT, refuge: NS_TILE.GATE }
];

/** The ground nearer to the account. */
function groundHere(): typeof GROUNDS[number] {
    const here = Game.tile();
    return here ? [...GROUNDS].sort((a, b) => a.hunt.distanceTo(here) - b.hunt.distanceTo(here))[0]! : GROUNDS[0]!;
}

/** Pear, stem and fungus all count; 3 of any of them fill a pouch. */
const POUCH_ITEMS: readonly number[] = [NS_ID.PEAR, NS_ID.STEM, NS_ID.FUNGI];

const harvestHeld = (): number => POUCH_ITEMS.reduce((sum, id) => sum + heldId(id), 0);

// Why: three pears put nine charges in the pouch, three stems six and three fungi three, and each attack of a ghast spends one, so only pears are sure to last for three ghasts.

/** Bloom and harvest until the pouch has 3 items to eat. */
export async function bloomWithSickle(log: (m: string) => void): Promise<boolean> {
    const { pears } = groundHere();
    for (let cycle = 0; cycle < 12 && harvestHeld() < 3; cycle++) {
        await Sustain.run();
        const ready = pickable();
        if (ready) {
            const before = harvestHeld();
            const loc = Locs.query().name(ready.name).action(ready.op).within(10).nearest();
            if (loc && (await loc.interact(ready.op))) {
                await Execution.delayUntil(() => harvestHeld() > before, 6000);
            }
            continue;
        }
        if (Skills.level('prayer') > 0 && Skills.effective('prayer') === 0) {
            log('no prayer points left, so the blessed sickle cannot bloom');
            return false;
        }
        if (!(await Traversal.walkResilient(pears, { radius: 0, attempts: 3, timeoutMs: 180_000, log }))) {
            return false;
        }
        const sickle = Inventory.items().find(i => i.id === NS_ID.SICKLE_BLESSED);
        if (!sickle) {
            log('no Silver sickle(b) held');
            return false;
        }
        if (!(await sickle.interact('Cast Bloom'))) {
            return false;
        }
        await Execution.delayUntil(() => pickable() !== null, 6000);
    }
    return harvestHeld() >= 3;
}

/** 3 blossomed items into the pouch. */
export async function fillPouch(log: (m: string) => void): Promise<boolean> {
    if (harvestHeld() < 3) {
        log(`only ${harvestHeld()} harvest item(s) held — the pouch takes three`);
        return false;
    }
    const pouch = Inventory.items().find(i => i.id === NS_ID.POUCH_EMPTY || i.id === NS_ID.POUCH);
    if (!pouch) {
        log('no druid pouch held');
        return false;
    }
    const before = heldId(NS_ID.POUCH);
    if (!(await pouch.interact('Fill'))) {
        return false;
    }
    return Execution.delayUntil(() => heldId(NS_ID.POUCH) > before, 6000);
}

const KEEP: readonly string[] = [...new Set(Object.values(NS_ID).map(id => itemName(id).toLowerCase())), ...QUEST_RATIONS.flatMap(foodForms)];

// Why: a ghast nobody has made visible rots a bite of food at three in ten of its attacks, so the pack holds what one ghast more than the quest wants would take.
// Why: every attack on an account with a charged pouch spends a charge, so one in the swamp goes out for food only when its pack loses to the next ghast.

/** The step that packs for the ghasts still to kill; null when the pack beats them. */
export function ghastSupplies(snap: QuestSnapshot, stage: number): QuestStep | null {
    const there = inSwamp(snap.tile) || inGrotto(snap.tile);
    if (there && packedStyle(snap, GHAST)) return null;
    const killed = Math.max(0, stage - NS_STAGE.ADDED_POUCH) / (NS_STAGE.KILLED_GHAST1 - NS_STAGE.ADDED_POUCH);
    return armedSupplies(snap, GHAST, undefined, KEEP, Array<OpenFight>(there ? 0 : GHASTS - killed).fill(GHAST));
}

/** The nearest ghast of a form that no other player fights: one on the account first, then one it can walk to, as they cross water too. */
function ghast(id: number): Npc | null {
    const forms = () => Npcs.query().where(npc => npc.id === id && !npc.targetsAnotherPlayer()).within(SEARCH_RADIUS);
    return forms().where(npc => npc.targetsMe()).nearest()
        ?? forms().where(npc => Reachability.canReach(npc.tile(), { adjacentOk: true, maxSteps: REACH_STEPS })).nearest();
}

// Why: `Attack` is refused outright below the pouch stage, and a ghast is invisible until a pouch charge is spent on it.
// Why: the pouch use is an `opnpcu` only refused while something else has you in combat, so the loop pops the ghast itself.

/** Spends a charge of the pouch on a ghast, unless one is visible already. */
async function showGhast(log: (m: string) => void): Promise<boolean> {
    if (ghast(NS_NPC.GHAST)) return true;
    if (heldId(NS_ID.POUCH) === 0) {
        log('no charged druid pouch, so nothing can make a ghast visible');
        return false;
    }
    const either = (): Npc | null => ghast(NS_NPC.GHAST) ?? ghast(NS_NPC.HIDDEN_GHAST);
    if (!either()) {
        if (!(await Traversal.walkResilient(groundHere().hunt, { radius: 3, attempts: 3, timeoutMs: 180_000, log }))) return false;
        await settleScene();
    }
    const hidden = await findSceneTarget(either, 10);
    if (!hidden) {
        log('no ghast in reach here yet');
        return false;
    }
    if (hidden.id === NS_NPC.GHAST) return true;
    const pouch = Inventory.items().find(item => item.id === NS_ID.POUCH);
    if (!pouch || !(await pouch.useOn(hidden))) return false;
    if (await Execution.delayUntil(() => ghast(NS_NPC.GHAST) !== null, 8000)) return true;
    log('the pouch charge did not make a ghast visible');
    return false;
}

/** Pops one invisible ghast with the pouch and kills what appears. */
export function killGhast(snap: QuestSnapshot): (log: (m: string) => void) => Promise<boolean> {
    const plan = styleNow(snap, GHAST) === 'cast' ? upClose(GHAST) : GHAST.melee;
    return async log => {
        if (!(await showGhast(log))) return false;
        const here = Game.tile();
        return here !== null && fightByHand(plan, NS_NPC.GHAST, { anchor: Tile.from(here), radius: SEARCH_RADIUS, guard: GUARD, retreat: groundHere().refuge }, log);
    };
}

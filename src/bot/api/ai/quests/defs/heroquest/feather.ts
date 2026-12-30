import { heldFood } from './state.js';
import { customStep, waitStep } from '../../engine/questSteps.js';
import { armourHeld, armourWorn, meleeArmourChoice } from '../../armour.js';
import { bestBanked, bestHeld } from '../../weapons.js';
import { Skills } from '../../../../skills/Skills.js';
import { pickaxeAt } from '../knightssword/supplies.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { itemName } from '../../../../../data/itemName.js';
import Tile from '../../../../../geometry/Tile.js';
import { fight } from '../trollstronghold/combat.js';
import { talkThrough } from '../../exec/primitives.js';
import { findSceneTarget } from '../../exec/prompts.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { HERO_ID, HERO_NAMED, HERO_NPC, HERO_SHOP, HERO_TILE, onEntrana } from './areas.js';
import { purchaseStep, type Purchasable } from './shops.js';
import { anywhere, bankedId, foodName, heldId, wornId } from './state.js';
import { foeByNpc, foeMaxHit } from '../../fight/melee.js';
import { FOOD_FLOAT, QUEST_FOOD_ITEMS, QUEST_RATIONS } from '../../food.js';

const RUNE_WEAPON: Purchasable = { id: 1303, name: 'Rune longsword', qty: 1, sources: [{ ...HERO_SHOP.SCAVVO, gp: 55_000 }] };

// Why: she has 104 hitpoints, and a fight begun on the usual float or less was left with two bites in the pack and no gloves.
/** Food for the Ice Queen, above the float most quests carry. */
const ICE_QUEEN_FOOD = 10;
const FIREBIRD_MS = 90_000;
const ICE_QUEEN_TICKS = 600;
const QUEEN = foeByNpc(HERO_NPC.ICE_QUEEN);
const PLANK_TRIES = 6;

const ENTRANA_TOOLS = [HERO_ID.ARMBAND, HERO_ID.DUSTY_KEY, HERO_ID.JAIL_KEY, HERO_ID.GRIP_KEYS, HERO_ID.LAVA_EEL];
const ENTRANA_ALLOWED = [...ENTRANA_TOOLS, ...QUEST_FOOD_ITEMS.map(item => item.id)];

function entranaDeposit(snap: QuestSnapshot): QuestStep | null {
    const keepIds = [HERO_ID.ICE_GLOVES, HERO_ID.COINS, ...ENTRANA_ALLOWED.filter(id => heldId(snap, id) > 0)];
    const keep = new Set(keepIds.map(id => itemName(id).toLowerCase()));
    keep.add(foodName().toLowerCase());
    if (![...snap.inv.keys()].some(name => !keep.has(name))) return null;
    return {
        kind: 'deposit', bank: HERO_TILE.DRAYNOR_BANK, exactKeep: true, keep: [...keep],
        keepIds, fullBankTools: ENTRANA_TOOLS
    };
}

// Why: The engine lowercases `inv` and `worn`, so compare normalized names or stripped equipment appears present.
function wearingAnythingElse(snap: QuestSnapshot): boolean {
    const gloves = HERO_NAMED.ICE_GLOVES.toLowerCase();
    return [...snap.worn].some(name => name !== gloves);
}

async function unequipAll(_log: (m: string) => void): Promise<boolean> {
    for (const item of Equipment.items()) {
        if (item.name === HERO_NAMED.ICE_GLOVES) {
            continue;
        }
        if (item.name && !(await Equipment.unequip(item.name))) {
            return false;
        }
    }
    return Equipment.items().every(item => item.name === HERO_NAMED.ICE_GLOVES);
}

export function combatKitStep(snap: QuestSnapshot): QuestStep | null {
    for (const slot of ['torso', 'legs', 'hat', 'lefthand'] as const) {
        const piece = meleeArmourChoice(snap, slot);
        if (!piece || armourWorn(snap, piece)) continue;
        if (armourHeld(snap, piece)) return { kind: 'equip', item: piece.name };
        return { kind: 'withdraw', items: [{ name: piece.name, id: piece.id, qty: 1 }] };
    }
    const owned = bestHeld(snap) ?? bestBanked(snap);
    if (owned) {
        if (armourWorn(snap, owned)) return null;
        if (armourHeld(snap, owned)) return { kind: 'equip', item: owned.name };
        return { kind: 'withdraw', items: [{ name: owned.name, id: owned.id, qty: 1 }] };
    }
    if ((snap.attack ?? Skills.level('attack')) < 40) {
        return purchaseStep(snap, { id: 1323, name: 'Iron scimitar', qty: 1,
            sources: [{ npc: 'Zeke', anchor: new Tile(3288, 3190, 0), gp: 250 }] });
    }
    return purchaseStep(snap, RUNE_WEAPON);
}

function iceQueen(): Npc | null {
    return Npcs.query().where(n => n.id === HERO_NPC.ICE_QUEEN).nearest();
}

function glovesOnFloor(): { interact(op: string): boolean | Promise<boolean> } | null {
    return GroundItems.query().where(g => g.id === HERO_ID.ICE_GLOVES).within(12).nearest();
}

/** Kill the Ice Queen and take the gloves she drops. */
export async function killIceQueen(log: (m: string) => void): Promise<boolean> {
    if (Inventory.countById(HERO_ID.ICE_GLOVES) > 0) {
        return true;
    }
    if (!(await Traversal.walkResilient(HERO_TILE.ICE_QUEEN, { radius: 3, attempts: 2, timeoutMs: 180_000, log }))) {
        log('could not reach the Ice Queen; the rockslide needs 50 Mining and a usable pickaxe');
        return false;
    }
    const won = await fight({
        what: 'Ice Queen',
        target: () => iceQueen(),
        won: () => iceQueen() === null || glovesOnFloor() !== null,
        protect: 'melee',
        retreat: {
            maxHit: QUEEN ? foeMaxHit(QUEEN) : 10,
            foodFloor: 1,
            foods: QUEST_RATIONS.map(name => name.toLowerCase()),
            leave: () => Traversal.walkResilient(HERO_TILE.ICE_QUEEN_EXIT, { radius: 2, attempts: 2, log })
        },
        guard: ICE_QUEEN_TICKS
    }, log);
    if (!won) {
        return false;
    }
    const drop = glovesOnFloor();
    if (!drop) {
        log('the Ice Queen is down but no ice gloves are on the floor');
        return false;
    }
    if (!(await drop.interact('Take'))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.countById(HERO_ID.ICE_GLOVES) > 0, 8_000);
}

// Why: every ferry lands on the deck at level 1 and the Gangplank loc is absent from the scene for a tick or 2 after the region change, so an early click leaves the bot aboard with `onEntrana` false.

/** Cross the gangplank off whatever deck the character is standing on. */
async function stepOffShip(log: (m: string) => void): Promise<boolean> {
    if (Game.tile()?.level === 0) {
        return true;
    }
    for (let attempt = 0; attempt < PLANK_TRIES; attempt++) {
        const plank = await findSceneTarget(() => Locs.query().name('Gangplank').action('Cross').within(12).nearest());
        if (plank && (await plank.interact('Cross'))
            && (await Execution.delayUntil(() => Game.tile()?.level === 0, 10_000))) {
            return true;
        }
    }
    log('still on the ship deck: no Gangplank offered Cross');
    return false;
}

export async function sailToEntrana(log: (m: string) => void): Promise<boolean> {
    if (!(await stepOffShip(log))) {
        return false;
    }
    if (onEntrana(Game.tile())) {
        return true;
    }
    if (!(await Traversal.walkResilient(HERO_TILE.PORT_SARIM_MONK, { radius: 3, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    if (!(await talkThrough('Monk of Entrana', ["Yes, okay, I'm ready to go."], log))) {
        return false;
    }
    const landed = await Execution.delayUntil(() => {
        const tile = Game.tile();
        return tile !== null && tile.x >= 2790 && tile.x <= 2880 && tile.z >= 3290 && tile.z <= 3440;
    }, 30_000);
    if (!landed || !(await stepOffShip(log))) {
        return false;
    }
    return onEntrana(Game.tile());
}

export async function sailFromEntrana(log: (m: string) => void): Promise<boolean> {
    if (!(await stepOffShip(log))) {
        return false;
    }
    if (!onEntrana(Game.tile())) {
        return true;
    }
    if (!(await Traversal.walkResilient(HERO_TILE.ENTRANA_DOCK, { radius: 3, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    if (!(await talkThrough('Monk of Entrana', ["Yes, I'm ready to go."], log))) {
        return false;
    }
    await Execution.delayUntil(() => !onEntrana(Game.tile()), 30_000);
    if (!(await stepOffShip(log))) {
        return false;
    }
    return !onEntrana(Game.tile());
}

// Why: the feather burns for hitpoints/8 + 1 and stays on the floor unless the gloves are worn, so the equip is part of the pickup.

/** Kill the level-2 firebird barehanded and take the feather with the gloves on. */
export async function takeFeather(log: (m: string) => void): Promise<boolean> {
    if (Inventory.countById(HERO_ID.FEATHER) > 0) {
        return true;
    }
    if (!(await Traversal.walkResilient(HERO_TILE.FIREBIRD, { radius: 4, attempts: 3, timeoutMs: 120_000, log }))) {
        return false;
    }
    if (!Equipment.contains(HERO_NAMED.ICE_GLOVES) && !(await Equipment.equip(HERO_NAMED.ICE_GLOVES))) {
        log('could not wear the ice gloves — the feather cannot be picked up without them');
        return false;
    }
    const feather = (): { interact(op: string): boolean | Promise<boolean> } | null =>
        GroundItems.query().where(g => g.id === HERO_ID.FEATHER).within(12).nearest();
    const bird = (): Npc | null => Npcs.query().where(n => n.id === HERO_NPC.FIREBIRD).nearest();

    const deadline = performance.now() + FIREBIRD_MS;
    while (performance.now() < deadline && feather() === null) {
        const target = bird();
        if (target && !Game.inCombat()) {
            await target.interact('Attack');
        }
        await Sustain.run();
        await Execution.delayTicks(2);
    }
    const drop = feather();
    if (!drop) {
        log('no fire feather on the floor after the firebird fight');
        return false;
    }
    if (!(await drop.interact('Take'))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.countById(HERO_ID.FEATHER) > 0, 8_000);
}

/** The feather chain: gloves from the Ice Queen, then a stripped trip to Entrana. */
export function featherStep(snap: QuestSnapshot): QuestStep | null {
    // Why: the island has one way off it and no walkable route home, so a bot standing on it owes the ferry before anything else, a finished feather included.
    if (onEntrana(snap.tile)) {
        if (anywhere(snap, HERO_ID.FEATHER) > 0) {
            return customStep('sail back from Entrana', sailFromEntrana);
        }
        return customStep('take the firebird feather', takeFeather);
    }
    if (anywhere(snap, HERO_ID.FEATHER) > 0) {
        return null;
    }
    if (heldId(snap, HERO_ID.ICE_GLOVES) === 0 && !wornId(snap, HERO_ID.ICE_GLOVES)) {
        if (bankedId(snap, HERO_ID.ICE_GLOVES) > 0) {
            return { kind: 'withdraw', items: [{ name: HERO_NAMED.ICE_GLOVES, qty: 1, id: HERO_ID.ICE_GLOVES }] };
        }
        const mining = Skills.level('mining');
        if (mining < 50) return waitStep('50 Mining is required to clear the Ice Queen rockslide');
        const kit = combatKitStep(snap);
        if (kit) {
            return kit;
        }
        const pickaxe = pickaxeAt(snap, mining);
        if (pickaxe) return pickaxe;
        const food = heldFood(snap);
        const banked = snap.bank?.get(foodName().toLowerCase()) ?? 0;
        // Why: a withdrawal adds to what the pack holds, so only the shortfall is asked for, and a bank with none left does not hold back a pack that has the usual float.
        if (food < FOOD_FLOAT || food < ICE_QUEEN_FOOD && banked > 0) {
            return { kind: 'withdraw', items: [{ name: foodName(), qty: ICE_QUEEN_FOOD - food }] };
        }
        return customStep('kill the Ice Queen for her gloves', killIceQueen);
    }
    const deposit = entranaDeposit(snap);
    if (deposit) return deposit;
    if (wearingAnythingElse(snap)) {
        return customStep('strip the Entrana-restricted equipment', unequipAll);
    }
    return customStep('sail from Port Sarim to Entrana', sailToEntrana);
}

export const ENTRANA_LANDING = new Tile(2834, 3331, 1);

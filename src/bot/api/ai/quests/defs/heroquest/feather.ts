import { customStep, waitStep } from '../../engine/questSteps.js';
import { kitStep, meleeKit } from '../../kit.js';
import { MELEE_WEAPONS } from '../../weapons.js';
import { dropOf, outOfFood, runOpenFight, takeDrop, type FightGround } from '../../exec/openFight.js';
import { COVERS } from '../../fight/covers.js';
import { foeByNpc } from '../../fight/melee.js';
import { fightStyle, kittedSupplies, type FightStyle, type OpenFight } from '../../fight/style.js';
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
import { talkThrough } from '../../exec/primitives.js';
import { findSceneTarget } from '../../exec/prompts.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { HERO_ID, HERO_NAMED, HERO_NPC, HERO_SHOP, HERO_TILE, onEntrana } from './areas.js';
import { purchaseStep, type Purchasable } from './shops.js';
import { anywhere, bankedId, foodName, heldId, wornId, heldFood } from './state.js';
import { carriedRations, FOOD_FLOAT, QUEST_FOOD_ITEMS, rationLoadout } from '../../food.js';
import { questPickaxes } from '../../pickaxe.js';

const RUNE_WEAPON: Purchasable = { id: 1303, name: 'Rune longsword', qty: 1, sources: [{ ...HERO_SHOP.SCAVVO, gp: 55_000 }] };

const FOOD_TARGET = FOOD_FLOAT;
const FIREBIRD_MS = 90_000;
const PLANK_TRIES = 6;

// Why: the ice warriors round her hunt five tiles and keep within three of their spawns, so the stand north of the hall is out of their sight; by hand they join in, as the lair is multi-combat.
const ICE_QUEEN_FIGHT: OpenFight = {
    melee: { foe: foeByNpc(HERO_NPC.ICE_QUEEN)!, flick: true },
    cast: [{ npc: HERO_NPC.ICE_QUEEN }],
    cover: COVERS.iceQueen
};
// Why: the way up passes her ice warriors, so an account with neither food nor prayer leaves while it still has the hitpoints for it.
const ICE_QUEEN_GROUND: FightGround = {
    anchor: HERO_TILE.ICE_QUEEN, radius: 3, guard: 2000, retreat: HERO_TILE.ICE_QUEEN_EXIT,
    leave: reading => reading.race.taken > 0 ? outOfFood(reading) : null
};

/** Everything Entrana's monks allow: the gloves carry no `armour_*` category, coins and food never did. */
function entranaKeep(): string[] {
    return [HERO_NAMED.ICE_GLOVES.toLowerCase(), 'coins', foodName().toLowerCase()];
}
const ENTRANA_TOOLS = [HERO_ID.ARMBAND, HERO_ID.DUSTY_KEY, HERO_ID.JAIL_KEY, HERO_ID.GRIP_KEYS, HERO_ID.LAVA_EEL];
const ENTRANA_ALLOWED = [...ENTRANA_TOOLS, ...QUEST_FOOD_ITEMS.map(item => item.id)];

function entranaDeposit(snap: QuestSnapshot): QuestStep | null {
    const keepIds = [HERO_ID.ICE_GLOVES, HERO_ID.COINS, ...ENTRANA_ALLOWED.filter(id => heldId(snap, id) > 0)];
    const keep = new Set(keepIds.map(id => itemName(id).toLowerCase()));
    for (const name of entranaKeep()) keep.add(name);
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

/** The step that arms the account for a fight by hand, with a bought weapon where it owns none. */
export function combatKitStep(snap: QuestSnapshot): QuestStep | null {
    const kit = meleeKit(snap);
    const next = kitStep(snap, kit);
    if (next || kit.some(piece => MELEE_WEAPONS.some(weapon => weapon.id === piece.id))) return next;
    if ((snap.attack ?? Skills.level('attack')) < 40) {
        return purchaseStep(snap, { id: 1323, name: 'Iron scimitar', qty: 1,
            sources: [{ npc: 'Zeke', anchor: new Tile(3288, 3190, 0), gp: 250 }] });
    }
    return purchaseStep(snap, RUNE_WEAPON);
}

/** Kill the Ice Queen and take the gloves she drops. */
export async function killIceQueen(style: FightStyle, log: (m: string) => void): Promise<boolean> {
    if (Inventory.countById(HERO_ID.ICE_GLOVES) > 0) {
        return true;
    }
    return (dropOf(HERO_ID.ICE_GLOVES) !== null || await runOpenFight(ICE_QUEEN_FIGHT, style, ICE_QUEEN_GROUND, log))
        && takeDrop(HERO_ID.ICE_GLOVES, log);
}

/** The kit, pickaxe, food and runes the Ice Queen takes, then the fight. */
function iceQueenStep(snap: QuestSnapshot, mining: number): QuestStep {
    const kit = kittedSupplies(snap, ICE_QUEEN_FIGHT, undefined, [foodName(), ...questPickaxes.map(({ name }) => name)].map(name => name.toLowerCase()));
    if (kit) return kit;
    const style = fightStyle(snap, ICE_QUEEN_FIGHT);
    const armed = style === 'melee' ? combatKitStep(snap) : null;
    if (armed) return armed;
    const pickaxe = pickaxeAt(snap, mining);
    if (pickaxe) return pickaxe;
    const missing = FOOD_TARGET - Math.max(heldFood(snap), carriedRations(snap));
    if (missing > 0) {
        if (!snap.bankKnown) return { kind: 'scanBank' };
        const food = rationLoadout(missing, item => bankedId(snap, item.id));
        if (food.reduce((sum, portion) => sum + portion.qty, 0) < missing) {
            return { kind: 'wait', reason: 'restock food for the Ice Queen', prepareFood: { item: foodName(), count: FOOD_TARGET } };
        }
        return { kind: 'withdraw', items: food.map(({ item, qty }) => ({ ...item, qty })) };
    }
    return customStep(`${style === 'cast' ? 'shoot' : 'kill'} the Ice Queen for her gloves`, log => killIceQueen(style, log));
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
        return iceQueenStep(snap, mining);
    }
    const deposit = entranaDeposit(snap);
    if (deposit) return deposit;
    if (wearingAnythingElse(snap)) {
        return customStep('strip the Entrana-restricted equipment', unequipAll);
    }
    return customStep('sail from Port Sarim to Entrana', sailToEntrana);
}

export const ENTRANA_LANDING = new Tile(2834, 3331, 1);

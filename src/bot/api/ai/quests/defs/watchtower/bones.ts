import { foodCount } from '../../../../combat/food.js';
import { dragonShieldWorn, replaceMissingDragonShield } from '../../../../acquisition/DragonShield.js';
import { isEdibleFood, type FoodChoice } from '../../../../combat/food.js';
import { Fight, Retreat, type CombatHost } from '../../../../combat/hunting/combat.js';
import { foodHealAmount } from '../../../../combat/food.js';
import { bodyOrigin } from '../../../../combat/hunting/logic.js';
import { TAVERLEY_BLUE, type DragonSite } from '../../../../combat/hunting/sites.js';
import { acquireKey, bankRoutine, inCell, leaveCell, enterLair, leaveLair } from '../../../../combat/hunting/supply.js';
import { Banking } from '../../../../bank/Banking.js';
import { Bank } from '../../../../bank/Bank.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import Tile from '../../../../../geometry/Tile.js';
import { customStep } from '../../engine/questSteps.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { JAILER_FIGHT } from '../../exec/jailer.js';
import { dropOf, shootHerd, takeDrop } from '../../exec/openFight.js';
import type { CastFoe } from '../../fight/casts.js';
import { bodyGap, COVERS } from '../../fight/covers.js';
import { foeByNpc } from '../../fight/melee.js';
import { leastFood, wearing, type PlannedFight } from '../../fight/plan.js';
import { stillShooting } from '../../fight/style.js';
import { QuestFood } from '../../food.js';
import { meleeKit } from '../../kit.js';
import { strikesFor } from '../../strike.js';
import { atCover } from '../../strikeCombat.js';
import { questDone, wieldable } from '../../weapons.js';
import { unlockDragonShield } from '../dragonslayer/index.js';
import { DS_ID } from '../dragonslayer/areas.js';
import { fetchDustyKey } from '../scorpcatcher/dungeon.js';
import { WT_ITEM } from './areas.js';
import { edibleNames, strikeKeep } from './loadout.js';
import { banked, held, sourceFood, withdrawFrom } from './supplies.js';

const rations = (food: FoodChoice): number => foodCount(Inventory.items(), food);

export const DRAGON_FOOD_COUNT = 12;

const FOOD = 12;
const BLUE_DRAGON = 55;
const DUSTY_KEY = { id: TAVERLEY_BLUE.keyItem!.id, name: TAVERLEY_BLUE.keyItem!.name };
/** Food for the walk through the dungeon where the dragon itself lands nothing. */
const WALK_FOOD = 6;
/** How far north of its entrance the map keeps a dungeon. */
const DUNGEON_Z = 6400;
const SHOOT_GUARD = 1500;
const [POCKET] = COVERS.blueDragon.stands;

/** The dragon met by hand behind the shield, which leaves 5 of the breath. It breathes only at what it can bite, so in the pocket nothing lands. */
const BY_HAND: PlannedFight = { foe: foeByNpc(BLUE_DRAGON, { max: 5, share: 1 / 4, lands: 'sure' })!, flick: true };

// Why: the grown dragons hunt from four tiles; played on the packed ground none of them gets a blow in on an account that goes round by this tile, and the straight way past them takes one or two.
const LAIR: DragonSite = { ...TAVERLEY_BLUE, approach: [new Tile(2911, 9811, 0)] };

const bonesHeld = (): boolean => Inventory.countById(WT_ITEM.DRAGON_BONES.id) > 0;
let bankPending = false;

export function dragonBankPending(): boolean {
    return bankPending;
}

export async function refreshDragonBank(log: (message: string) => void): Promise<boolean> {
    if (EventSignal.pending() || Skills.effective('hitpoints') <= 0) return false;
    if (!(await Banking.open({ stand: TAVERLEY_BLUE.bank, log }))) return false;
    await Bank.depositAllMatching((_name, id) => id !== WT_ITEM.DRAGON_BONES.id, log);
    if (Inventory.items().some(item => item.id !== WT_ITEM.DRAGON_BONES.id)) return false;
    bankPending = false;
    return true;
}

export function inDragonLair(tile: QuestSnapshot['tile']): boolean {
    return TAVERLEY_BLUE.inArea(tile ?? null)
        || !!tile && tile.level === 0 && tile.x >= 2928 && tile.x <= 2934 && tile.z >= 9683 && tile.z <= 9689;
}

function dragonHost(food: FoodChoice, log: (message: string) => void, foodTarget = DRAGON_FOOD_COUNT): CombatHost {
    const primary = typeof food === 'string' ? food : QuestFood.name || 'Lobster';
    let weapon = '';
    let spot = 0;
    const hp = (): number => Skills.effective('hitpoints') / Math.max(1, Skills.level('hitpoints'));
    return {
        log, setStatus: () => {}, parkFor: log, countBankTrip: () => {},
        style: () => 'melee', foodName: () => primary, foodForms: typeof food === 'string' ? undefined : food,
        foodWithdraw: () => foodTarget,
        weaponName: () => weapon, ammoName: () => '', spellName: () => '',
        keepExtra: () => [WT_ITEM.DRAGON_BONES.name], leaveByWalk: () => false,
        pickWeapon: available => {
            const names = new Set(available.map(name => name.toLowerCase()));
            weapon = wieldable(Skills.level('attack'), questDone).find(item => names.has(item.name.toLowerCase()))?.name ?? '';
        },
        get died() { return Skills.effective('hitpoints') <= 0; },
        targetIdx: null, countKill: () => Execution.noteProgress(), countBurial: () => {},
        hpFraction: hp, panicHp: () => 0.35, retreatHp: () => 0.5,
        hasFood: () => rations(food) > 0,
        needEat: () => hp() < 0.65 && rations(food) > 0,
        eatOnce: async () => {
            const item = Inventory.items().find(i => isEdibleFood(i, food));
            if (!item) return false;
            const before = Inventory.countById(item.id);
            return await item.interact('Eat')
                && await Execution.delayUntil(() => Inventory.countById(item.id) < before, 3000);
        },
        replaceMissingShield: () => replaceMissingDragonShield(TAVERLEY_BLUE.bank, primary, log, log, unlockDragonShield),
        shieldReady: dragonShieldWorn,
        buryBones: () => false, boneName: () => WT_ITEM.DRAGON_BONES.name,
        safespotIndex: () => spot, setSafespotIndex: index => { spot = index; }
    };
}

// Why: without the shield the breath takes 50, more than a low account has, and Duke Horacio keeps it for those Oziach has told of it.
/** Whether the account takes the dragon by hand: behind a shield it has or may ask for, on the food the hunt carries. */
function takesDragonByHand(snap: QuestSnapshot): boolean {
    if (!snap.attack) return true;
    const shielded = Boolean(snap.wornIds?.has(DS_ID.SHIELD)) || held(snap, DS_ID.SHIELD) + banked(snap, DS_ID.SHIELD) > 0 || questDone('Dragon Slayer');
    const dressed = wearing(snap, [...meleeKit(snap, 'lefthand').map(({ name }) => name), 'Dragonfire shield']);
    return shielded && leastFood(dressed, [BY_HAND], foodHealAmount(QuestFood.name || 'Lobster'), FOOD) !== null;
}

const SHOOT: QuestStep = customStep('shoot a blue dragon for Dragon bones', shootDragonBones);

/** The step in the lair while a shoot that was broken off can go on; null when it is time to leave. */
export function shootOn(snap: QuestSnapshot): QuestStep | null {
    const wanted = held(snap, WT_ITEM.DRAGON_BONES.id) === 0 && !takesDragonByHand(snap);
    return wanted && stillShooting(snap, COVERS.blueDragon) ? SHOOT : null;
}

/** The next step toward the bones of a blue dragon: by hand, or with Strikes from the pocket, packed along with those for the Jailer and for `next`. */
export function dragonBonesStep(snap: QuestSnapshot, next: readonly CastFoe[]): QuestStep {
    if (takesDragonByHand(snap)) {
        const food = [QuestFood.name || 'Lobster', 'Lobster', 'Swordfish', 'Tuna']
            .find(name => (snap.inv.get(name.toLowerCase()) ?? 0) + (snap.bank?.get(name.toLowerCase()) ?? 0) >= FOOD)
            ?? (QuestFood.name || 'Lobster');
        return customStep('kill a blue dragon for Dragon bones', log => huntDragonBones(food, log));
    }
    const keyed = held(snap, DUSTY_KEY.id) > 0;
    if (!keyed && banked(snap, DUSTY_KEY.id) > 0) return withdrawFrom([{ ...DUSTY_KEY, qty: 1 }]);
    const foes = [...(keyed ? [] : JAILER_FIGHT.cast), { npc: BLUE_DRAGON }, ...next];
    const packing = strikesFor(snap, foes, strikeKeep());
    if (packing) return packing;
    const larder = (snap.tile?.z ?? 0) < DUNGEON_Z ? sourceFood(snap, WALK_FOOD, 'for the way to the blue dragons') : null;
    return larder ?? (keyed ? SHOOT : customStep("fetch Velrak's dusty key", log => fetchDustyKey(log, 'cast')));
}

const gapTo = (npc: Npc, tile: { x: number; z: number }): number => bodyGap(bodyOrigin(npc.networkTile(), npc.size), npc.size, tile);

/** Ticks the other dragons are given to wander off, well under the 60 the fallen one takes to come back. */
const CLEAR_TICKS = 40;
/** Tiles kept from them: they hunt from four. */
const CLEAR_GAP = 5;

/** Whether every dragon left is out of reach of the bones. */
export function bonesClear(): boolean {
    const bones = dropOf(WT_ITEM.DRAGON_BONES.id);
    return bones !== null && Npcs.all().every(npc => npc.id !== BLUE_DRAGON || gapTo(npc, bones.tile()) >= CLEAR_GAP);
}

/** Shoots a dragon from the pocket, runs out for its bones when the others are away, and leaves. */
async function shootDragonBones(log: (message: string) => void): Promise<boolean> {
    if (bonesHeld()) return leaveDragonLair(log);
    const walk = (tile: Tile) => Traversal.walkResilient(tile, { radius: 0, attempts: 3, timeoutMs: 60_000, log });
    if (!(await enterLair(dragonHost(QuestFood.name || 'Lobster', log), LAIR))) return false;
    if (!atCover(POCKET) && !(await walk(POCKET))) return false;
    if (!(await shootHerd(COVERS.blueDragon, WT_ITEM.DRAGON_BONES.id, { what: 'Blue dragon', guard: SHOOT_GUARD }, log))) return false;
    await Execution.delayUntilTicks(bonesClear, CLEAR_TICKS);
    if (!(await takeDrop(WT_ITEM.DRAGON_BONES.id, log))) return false;
    return await walk(POCKET) && await walk(LAIR.approach[0]!) && leaveDragonLair(log);
}

export async function leaveDragonLair(log: (message: string) => void): Promise<boolean> {
    const host = dragonHost(edibleNames(), log);
    if (EventSignal.pending() || host.died) return false;
    if (inCell() && !(await leaveCell(host))) return false;
    return leaveLair(host, TAVERLEY_BLUE);
}

export async function huntDragonBones(
    food: FoodChoice, log: (message: string) => void, onBankedRetreat?: () => void, foodTarget?: number
): Promise<boolean> {
    const host = dragonHost(food, log, foodTarget);
    const lowFood = (remaining = rations(food)): boolean => remaining < 3;
    if (EventSignal.pending() || host.died) return false;
    if (bonesHeld()) return leaveDragonLair(log);
    if (inCell() && !(await leaveCell(host))) return false;
    let foodAtEntry: number | null = null;
    bankPending = true;
    try {
        await bankRoutine(host, TAVERLEY_BLUE, { withdrawFood: true, depositInventory: true, healTo: 0.9 });
        if (EventSignal.pending() || host.died) return false;
        if (!host.shieldReady?.() || !host.weaponName() || !Equipment.contains(host.weaponName())) {
            log('need a Dragonfire shield and a usable one-handed weapon for the dragon-bone hunt');
            return false;
        }
        if (rations(food) < DRAGON_FOOD_COUNT) {
            log(`need ${DRAGON_FOOD_COUNT} ${typeof food === 'string' ? food : 'rations'} for the dragon-bone hunt`);
            return false;
        }
        if (await acquireKey(host, TAVERLEY_BLUE) !== 'held' || EventSignal.pending() || host.died) return false;
        if (!host.shieldReady?.() || !host.hasFood()) return false;
        Game.setAutoRetaliate(false);
        if (!Game.setCombatStyle('strength')) return false;
        if (!(await enterLair(host, TAVERLEY_BLUE))) {
            const here = Game.tile();
            const { gate, keyItem } = TAVERLEY_BLUE;
            if (!here || !gate || gate.outside.distanceTo(here) > 3 || !keyItem || !Inventory.countById(keyItem.id)) return false;
            if (EventSignal.pending() || host.died || !host.shieldReady?.() || lowFood() || host.needEat()) return false;
            if (!(await enterLair(host, TAVERLEY_BLUE))) return false;
        }
        foodAtEntry = rations(food);
        const fight = new Fight(host, TAVERLEY_BLUE);
        const retreat = new Retreat(host, TAVERLEY_BLUE);
        const deadline = performance.now() + 300_000;
        for (let pass = 0; pass < 500 && performance.now() < deadline && !bonesHeld(); pass++) {
            if (EventSignal.pending() || host.died) return false;
            await Sustain.run();
            if (EventSignal.pending() || host.died) return false;
            if (!TAVERLEY_BLUE.inArea(Game.tile())) break;
            if (retreat.validate()) await retreat.execute();
            if (host.needEat() && !(await host.eatOnce())) break;
            const remaining = rations(food);
            if (!host.shieldReady?.() || !remaining || host.hpFraction() < host.panicHp()) break;
            const leaving = lowFood(remaining);
            if (leaving && (host.needEat() || Inventory.isFull())) break;
            if (!fight.blocksLoot()) {
                const drop = GroundItems.query().where(item => item.id === WT_ITEM.DRAGON_BONES.id).within(leaving ? 1 : 12).nearest();
                if (drop) {
                    if (Inventory.isFull() && !(await host.eatOnce())) break;
                    const pickupMs = Math.max(6000, (drop.distance() + 2) * 600);
                    if (!(await drop.interact('Take')) || !(await Execution.delayUntil(bonesHeld, pickupMs))) break;
                    Execution.noteProgress();
                    continue;
                }
            }
            if (leaving) break;
            if (fight.validate()) await fight.execute();
            else if (!(await Traversal.walkResilient(TAVERLEY_BLUE.meleeAnchor, { radius: 2, attempts: 2, timeoutMs: 30_000, log }))) break;
            await Execution.delayTicks(1);
        }
    } finally {
        const inLair = TAVERLEY_BLUE.inArea(Game.tile());
        const entered = foodAtEntry !== null;
        const displaced = entered && !inLair;
        const startingFood = inLair ? foodAtEntry ?? rations(food) : null;
        if (!displaced && !EventSignal.pending() && !host.died && await leaveDragonLair(log)) {
            const foodAfterExit = rations(food);
            const retreat = startingFood !== null && (lowFood(foodAfterExit) || foodAfterExit < startingFood);
            const banked = await refreshDragonBank(log);
            if (retreat && banked) {
                Execution.noteProgress();
                if (entered && !bonesHeld()) onBankedRetreat?.();
            }
        }
    }
    return bonesHeld() && !bankPending && !TAVERLEY_BLUE.inArea(Game.tile());
}

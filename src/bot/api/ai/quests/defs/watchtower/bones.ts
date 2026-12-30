import { dragonShieldWorn, replaceMissingDragonShield } from '../../../../acquisition/DragonShield.js';
import { foodCount, isEdibleFood, type FoodChoice } from '../../../../combat/food.js';
import { Fight, Retreat, type CombatHost } from '../../../../combat/hunting/combat.js';
import { TAVERLEY_BLUE } from '../../../../combat/hunting/sites.js';
import { acquireKey, bankRoutine, inCell, leaveCell, enterLair, leaveLair } from '../../../../combat/hunting/supply.js';
import { Banking } from '../../../../bank/Banking.js';
import { Bank } from '../../../../bank/Bank.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import Tile from '../../../../../geometry/Tile.js';
import type { QuestSnapshot } from '../../engine/types.js';
import { runFightStep } from '../../exec/fight.js';
import { QuestFood } from '../../food.js';
import { questDone, wieldable } from '../../weapons.js';
import { unlockDragonShield } from '../dragonslayer/index.js';
import { WT_ITEM } from './areas.js';
import { edibleNames } from './loadout.js';

export const DRAGON_FOOD_COUNT = 12;
const rations = (food: FoodChoice): number => foodCount(Inventory.items(), food);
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

const BAT = { npc: 'Bat', npcId: 412 } as const;

/** Amid the level 6 bats north of the Digsite, short of the Wilderness. */
export const BAT_FIELD = new Tile(3365, 3484, 0);
const BAT_RADIUS = 16;
const BAT_KILLS = 3;

/** Kill one of the Digsite's bats for the bones every bat drops. */
export async function huntBatBones(log: (message: string) => void): Promise<boolean> {
    const held = (): boolean => Inventory.countById(WT_ITEM.BAT_BONES.id) > 0;
    const drop = () => GroundItems.query().where(item => item.id === WT_ITEM.BAT_BONES.id).within(BAT_RADIUS).nearest();
    for (let kill = 0; kill < BAT_KILLS && !held(); kill++) {
        if (!drop() && !(await runFightStep({ kind: 'fight', ...BAT, anchor: BAT_FIELD, radius: BAT_RADIUS }, log))) return false;
        await Execution.delayUntilTicks(() => drop() !== null, 5);
        const bones = drop();
        if (bones && await bones.interact('Take')) await Execution.delayUntil(held, 10_000);
    }
    return held();
}

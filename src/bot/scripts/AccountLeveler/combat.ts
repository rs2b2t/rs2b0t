import { COMBAT_CAMPS, type CombatCamp } from './combatCamps.js';
export { COMBAT_CAMPS, type CombatCamp } from './combatCamps.js';
import { earlyMeleeStep, isMeleeSkill } from './priority.js';
import { LEVELER_REGULAR_BONE_LIMIT } from '../AutoFighter/AutoFighterData.js';
import { spotCrowded } from './crowding.js';
import { meleeBoosts } from './trainingPotions.js';
import Tile from '../../geometry/Tile.js';
import { equipmentPrice, meleeEquipment, rangedArmour, rangedBow } from './equipment.js';
import { dragonMeleeStyle } from '../../api/combat/dragonStyle.js';
import type { MeleeCombatStyle } from '../../api/combat/CombatStyle.js';
import { dragonTeleport } from './dragonTravel.js';
import { purchaseBudget, supplyOffer } from './offers.js';
import { canCatch, isSupplyCatch, consumableBatch, FISH } from './catalog.js';
import { magicEquipment } from './magic.js';
import { combatLevel, TARGET_TIERS, trainingTier } from './combatProgression.js';
import { DROP_DB } from '../../data/dropdb.js';
import { SECONDARY_LOOT } from './loot.js';
import { requirementKey, stockOf, type ActivityPlan, type LevelerSnapshot, type Requirement, type SessionMemory } from './types.js';

const babyDragon = (target: string) => target === 'Baby blue dragon' || target === 'Baby red dragon';



export function scimitarFor(attack: number): string {
    return attack >= 20 ? 'Mithril scimitar' : attack >= 5 ? 'Steel scimitar' : 'Iron scimitar';
}

export function foodFor(s: LevelerSnapshot, count = 24): string {
    const canPrepare = (fish: typeof FISH[number]) => s.levels.cooking >= fish.cooking
        && (stockOf(s, 'Raw ' + fish.food) >= 28 || (isSupplyCatch(s.levels.fishing, fish) && canCatch(s, fish)));
    const shark = FISH.find(fish => fish.food === 'Shark')!;
    if (stockOf(s, 'Shark') >= count || canPrepare(shark)) return 'Shark';
    for (const food of ['Swordfish', 'Lobster', 'Salmon', 'Trout', 'Shrimps']) if (stockOf(s, food) >= count) return food;
    const lobster = FISH.find(fish => fish.food === 'Lobster')!;
    if (canPrepare(lobster)) return 'Lobster';
    return canPrepare(FISH[1]) ? 'Trout' : 'Shrimps';
}

function supplyCost(s: LevelerSnapshot, camp: CombatCamp): number {
    let cost = 0;
    for (const need of camp.supplies ?? []) {
        const missing = need.count - stockOf(s, requirementKey(need));
        if (missing <= 0) continue;
        if (s.unavailableItems?.includes(need.item.toLowerCase())) return Infinity;
        const offer = supplyOffer(need.item);
        if (!offer) return Infinity;
        cost += purchaseBudget(offer, missing);
    }
    return cost;
}

function canSupplyFood(s: LevelerSnapshot, food?: string): boolean {
    if (!food || foodFor(s) === 'Shark' || stockOf(s, food) >= 24) return true;
    const fish = FISH.find(fish => fish.food === food);
    return !!fish && s.levels.cooking >= fish.cooking && (stockOf(s, `Raw ${food}`) >= 28 || isSupplyCatch(s.levels.fishing, fish) && canCatch(s, fish));
}

function combatStyle(objective: string) {
    return objective === 'magic' ? 'mage' : objective === 'ranged' ? 'range' : 'melee';
}

function pick<T>(choices: T[], random: () => number): T {
    return choices[Math.min(choices.length - 1, Math.floor(Math.max(0, random()) * choices.length))];
}

function selectCamp(s: LevelerSnapshot, objective: string, memory: SessionMemory, random: () => number, candidates: readonly CombatCamp[], rotateTarget: boolean, resource?: string, preferredTarget?: string): CombatCamp | null {
    const style = combatStyle(objective);
    const offence = style === 'mage' ? s.levels.magic : style === 'range' ? s.levels.ranged : Math.min(s.levels.attack, s.levels.strength);
    const level = combatLevel(s.levels);
    const deathWalk = style === 'melee' && level < 15;
    const tier = (camp: CombatCamp) => camp.trainingTier ?? TARGET_TIERS[camp.target] ?? 0;
    let camps = candidates.filter(c => s.levels.hitpoints >= c.hp && offence >= c.offence && s.levels.defence >= c.defence
        && level >= (c.minCombat ?? 0)
        && (!c.styles || c.styles.includes(style))
        && (style !== 'range' || tier(c) <= 2
            || c.ranged && offence >= c.ranged.level && s.levels.defence >= c.ranged.defence && s.levels.hitpoints >= c.ranged.hp)
        && (c.quests ?? []).every(quest => s.quests[quest])
        && Object.entries(c.skills ?? {}).every(([skill, required]) => (s.levels[skill] ?? 1) >= required)
        && stockOf(s, 'Coins') >= (c.coins ?? (c.x < 2840 ? 200 : 0)) + supplyCost(s, c)
        && canSupplyFood(s, c.food) && (objective !== 'prayer' || c.prayer !== false)
        && (objective !== 'prayer' || resource || s.levels.prayer < LEVELER_REGULAR_BONE_LIMIT
            || babyDragon(c.target) || DROP_DB[c.target]?.includes('Big bones'))
        && (!deathWalk || c.offence <= 15 && c.defence <= 15 && c.x >= 2840 && c.z < 3520 && !c.wilderness)
        && (!c.wilderness || s.wilderness) && (memory.cooldowns[c.id] ?? 0) <= s.now && !spotCrowded(c, memory, s.now)
        && (!resource?.startsWith('#') || c.herbs && DROP_DB[c.target]?.includes('Herb')) && (resource !== 'Air talisman' || c.talisman)
        && (resource !== 'Cowhide' || c.target === 'Cow') && (resource !== 'Unicorn horn' || c.target === 'Unicorn')
        && (resource !== 'Uncut diamond' || DROP_DB[c.target]?.includes('Uncut diamond')));
    if (resource?.startsWith('#') && !preferredTarget && camps.length) {
        const best = Math.max(...camps.map(c => c.herbPriority ?? 0));
        camps = camps.filter(c => (c.herbPriority ?? 0) === best);
    }
    const preferred = camps.filter(camp => camp.target === preferredTarget);
    if (preferredTarget && !preferred.length) return null;
    if (preferred.length) camps = preferred;
    if (level >= 15 && !resource && !preferredTarget && camps.length) {
        camps = camps.filter(camp => tier(camp) <= trainingTier(s.levels));
        const priority = (camp: CombatCamp) => style === 'range' ? camp.ranged?.level ?? tier(camp) : tier(camp);
        const best = Math.max(...camps.map(priority));
        camps = camps.filter(camp => priority(camp) === best || style !== 'range' && camp.target === 'Guard');
    }
    if (!camps.length) return null;
    const recentCamps = memory.recent.flatMap(id => COMBAT_CAMPS.filter(camp => camp.id === id));
    if (rotateTarget) {
        const targets = [...new Set(camps.map(camp => camp.target))];
        const recentTargets = recentCamps.slice(-3).map(camp => camp.target);
        const oldest = Math.min(...targets.map(target => recentTargets.lastIndexOf(target)));
        const target = pick(targets.filter(target => recentTargets.lastIndexOf(target) === oldest), random);
        camps = camps.filter(camp => camp.target === target);
    }
    const fresh = camps.filter(c => !memory.recent.slice(-3).includes(c.id));
    if (fresh.length) camps = fresh;
    const regions = [...new Set(camps.map(camp => camp.region))];
    const recentRegions = recentCamps.map(camp => camp.region);
    const visits = (region: string) => recentRegions.filter(recent => recent === region).length;
    const leastVisited = Math.min(...regions.map(visits));
    const freshRegions = regions.filter(region => visits(region) === leastVisited);
    const region = pick(freshRegions, random);
    camps = camps.filter(camp => camp.region === region);
    return pick(camps, random);
}

export function combatPlan(s: LevelerSnapshot, objective: string, memory: SessionMemory, random: () => number, resource?: string, preferredTarget?: string): ActivityPlan | null {
    const rotateTarget = !resource && !preferredTarget && combatLevel(s.levels) < 15
        && ['attack', 'strength', 'defence', 'hitpoints', 'ranged', 'magic', 'prayer'].includes(objective);
    const camp = selectCamp(s, objective, memory, random, COMBAT_CAMPS, rotateTarget, resource, preferredTarget);
    if (!camp) return null;
    const style = combatStyle(objective);
    const deathWalk = style === 'melee' && combatLevel(s.levels) < 15;
    const preferredFood = foodFor(s);
    const food = deathWalk ? undefined : preferredFood === 'Shark' ? preferredFood : camp.food ?? preferredFood;
    const needs: Requirement[] = food ? [{ item: food, count: 24, carry: 12, equip: false }] : [];
    const coins = Math.max(camp.coins ?? 0, stockOf(s, 'Coins') >= 200 ? 200 : 0);
    if (coins) needs.push({ item: 'Coins', count: coins, carry: coins });
    needs.push(...(camp.supplies ?? []).map(need => ({ ...need })));
    const gearSnapshot = { ...s, stock: { ...s.stock, coins: Math.max(0, stockOf(s, 'Coins') - Math.max(0, coins - 200) - supplyCost(s, camp)) } };
    const magic = style === 'mage' ? magicEquipment(gearSnapshot) : null;
    const ammo = consumableBatch(gearSnapshot, [{ item: 'Bronze arrow', count: 1 }], 300)[0];
    let weapon: string | undefined;
    if (style === 'melee') {
        const gear = meleeEquipment(gearSnapshot);
        weapon = gear[0]?.item;
        needs.push(...gear);
    } else if (style === 'range') {
        const missingAmmo = Math.max(0, ammo.count - (s.stock['bronze arrow'] ?? 0));
        const ammoBudget = missingAmmo ? purchaseBudget(supplyOffer('Bronze arrow')!, missingAmmo) : 0;
        const ranged = { ...gearSnapshot, stock: { ...gearSnapshot.stock, coins: gearSnapshot.stock.coins - ammoBudget } };
        const bow = rangedBow(ranged);
        needs.push(bow);
        const bowPrice = equipmentPrice(ranged, bow);
        if (Number.isFinite(bowPrice)) ranged.stock.coins -= bowPrice;
        needs.push(...rangedArmour(ranged));
        needs.push({ ...ammo, equip: true });
    } else {
        needs.push(...magic!.needs);
    }
    const earlyStep = style === 'melee' && !s.supplierOnly ? earlyMeleeStep(s.levels, s.target) : undefined;
    const step = s.oneDefence && earlyStep?.skill === 'defence' ? undefined : earlyStep;
    const trained = s.oneDefence ? ['attack', 'strength'] : ['attack', 'strength', 'defence'];
    const meleeStyle = isMeleeSkill(objective) && !(s.oneDefence && objective === 'defence') ? objective
        : step?.skill ?? trained.sort((a, b) => s.levels[a] - s.levels[b])[0];
    const escape = camp.target === 'Baby blue dragon' ? dragonTeleport(s, 'blue') : camp.target === 'Baby red dragon' ? dragonTeleport(s, 'red') : null;
    for (const need of escape?.needs ?? []) {
        const existing = needs.find(item => item.item === need.item);
        if (existing) { existing.count += need.count; existing.carry = (existing.carry ?? 0) + need.carry!; }
        else needs.push(need);
    }
    const boosts = style === 'melee' && !deathWalk ? meleeBoosts(s, needs) : {};
    return {
        id: camp.id, label: `${camp.target} at ${camp.id.replaceAll('-', ' ')}${deathWalk ? ' (death walk)' : ''}`, objective,
        ...(step && step.skill === meleeStyle ? { meleeMilestone: step.level } : {}),
        script: 'AutoFighter', needs, combat: true, starterCombatSkill: rotateTarget ? objective : undefined, deathWalk, wilderness: camp.wilderness, food,
        travel: new Tile(camp.x, camp.z, camp.level ?? 0),
        output: resource ? { item: resource, count: resource === '#199' ? 14 : 1 } : undefined,
        settings: {
            ...boosts,
            target: camp.target, spot: 'Custom coordinates', coordinates: new Tile(camp.x, camp.z, camp.level ?? 0), leashRadius: camp.leashRadius ?? 12,
            travelCoins: coins, travelItems: (camp.supplies ?? []).filter(need => !need.equip).map(need => need.item),
            combatStyle: style, meleeStyle: s.oneDefence ? meleeStyle : dragonMeleeStyle(meleeStyle as MeleeCombatStyle, weapon, [camp.target]), rangeStyle: 'rapid', spell: magic?.spell ?? 'Wind Strike', runesWithdraw: magic?.casts ?? 150,
            ...(escape ? { bankTeleport: escape.name } : {}),
            ammo: ammo.item, ammoWithdraw: ammo.carry, useSpecial: style !== 'mage', solveClues: camp.target === 'Guard',
            banking: 'Auto', food: food ?? 'Shrimps', foodWithdraw: deathWalk ? 0 : 12, panicHp: deathWalk ? 0 : 15, buryBones: s.levels.prayer < LEVELER_REGULAR_BONE_LIMIT, buryBigBones: true,
            buryBabyDragonBones: babyDragon(camp.target),
            loot: ['Air talisman', ...SECONDARY_LOOT, ...(style === 'range' ? [ammo.item] : []), ...(camp.target === 'Guard' ? ['Clue scroll'] : []), ...(resource && !resource.startsWith('#') ? [resource] : [])], avoidHerbs: [], loadout: '', bankAtLootSlots: 27
        }
    };
}

const islandRegions = new Set(['crandor', 'karamja', 'brimhaven']);

function transferFare(from: CombatCamp, to: CombatCamp): number {
    if (islandRegions.has(from.region)) return 30;
    if (islandRegions.has(to.region)) return 60;
    return (to.x < 2840) !== (from.x < 2840) ? 60 : 0;
}

export function alternateCombatCamp(s: LevelerSnapshot, plan: ActivityPlan, memory: SessionMemory, random: () => number,
    held: (item: string) => number, worn: (item: string) => number): ActivityPlan | null {
    const original = COMBAT_CAMPS.find(camp => camp.id === plan.id);
    if (!original || !plan.travel || !plan.combat || plan.food && !held(plan.food)) return null;
    if (plan.needs.some(need => need.equip && !worn(requirementKey(need)))) return null;
    const coins = held('Coins');
    const rotateTarget = !!plan.starterCombatSkill && !plan.output && combatLevel(s.levels) < 15;
    const candidates = COMBAT_CAMPS.filter(camp => camp.id !== original.id
        && !!camp.wilderness === !!original.wilderness && (!camp.food || camp.food === plan.food || plan.food === 'Shark')
        && coins >= Math.max(camp.coins ?? 0, transferFare(original, camp))
        && (camp.supplies ?? []).every(need => (need.equip ? worn : held)(requirementKey(need)) >= (need.carry ?? need.count)));
    const skill = plan.settings.combatStyle === 'mage' ? 'magic' : plan.settings.combatStyle === 'range' ? 'ranged' : plan.starterCombatSkill ?? plan.objective;
    const history = rotateTarget ? { ...memory, recent: [...memory.recent, original.id] } : memory;
    const resource = plan.output?.item === 'Herb' ? requirementKey(plan.output) : plan.output?.item;
    const camp = selectCamp(s, skill, history, random, candidates, rotateTarget, resource, rotateTarget || resource?.startsWith('#') ? undefined : original.target);
    if (!camp) return null;
    const travel = new Tile(camp.x, camp.z, camp.level ?? 0);
    const travelCoins = Math.max(camp.coins ?? 0, Number(plan.settings.travelCoins) > 0 ? 200 : 0);
    const needs = plan.needs.filter(need => need.item !== 'Coins' && !original.supplies?.some(item => item.item === need.item));
    if (travelCoins) needs.push({ item: 'Coins', count: travelCoins, carry: travelCoins });
    needs.push(...(camp.supplies ?? []));
    return { ...plan, id: camp.id, label: `${camp.target} at ${camp.id.replaceAll('-', ' ')}${plan.deathWalk ? ' (death walk)' : ''}`, travel, needs,
        settings: { ...plan.settings, target: camp.target, coordinates: travel, leashRadius: camp.leashRadius ?? 12, travelCoins,
            travelItems: (camp.supplies ?? []).filter(need => !need.equip).map(need => need.item) } };
}

import { ARDY_BANK } from '../BrimhavenAgility/BrimhavenAgilityLogic.js';
import { MINER_FOOD_LIMIT } from '../GatheringBot/MinerLogic.js';
import { RUNES } from '../../data/runeCraftLocations.js';
import { bankTile } from '../../api/bank/BankLocations.js';
import { FISH_RECIPES } from '../../data/fishingMethods.js';
import { crowdBlocked } from './crowding.js';
import { cookLocation } from '../../api/cooking/CookLocations.js';
import { FIRE_SPOTS } from '../../api/firemaking/Firemaking.js';
import { FISHING_LOCATIONS } from '../../data/fishingLocations.js';
import type { GatheringLocation } from '../../data/gatheringLocations.js';
import { MINING_LOCATIONS } from '../../data/miningLocations.js';
import { resolveDangerZones, tileInDangerZones } from '../../event/webwalk/data/dangerZones.js';
import { wildernessLevelAt } from '../../event/webwalk/wilderness.js';
import { combatLevel } from './combatProgression.js';
import { WOODCUTTING_LOCATIONS } from '../../data/woodcuttingLocations.js';
import Tile from '../../geometry/Tile.js';
import { stockOf, type ActivityPlan, type LevelerSnapshot, type SessionMemory } from './types.js';

interface Site { name: string; settings: Record<string, unknown>; travel: Tile; members?: boolean; fallback?: boolean; wilderness?: boolean }

function travelFood(s: LevelerSnapshot, count = 12): string | undefined {
    return ['Shark', 'Swordfish', 'Lobster', 'Salmon', 'Trout', 'Shrimps'].find(food => stockOf(s, food) >= count);
}

// Why: a 1 Defence account can never meet a Defence 20 floor, and without the waiver every Catherby, Seers and Ardougne supply site stays closed to it for good.
export function membersTravelReady(s: LevelerSnapshot): boolean {
    return (s.oneDefence ? ['attack', 'strength'] : ['attack', 'strength', 'defence']).every(skill => s.levels[skill] >= 20)
        && s.levels.hitpoints >= 25 && stockOf(s, 'Coins') >= 200;
}

export function membersReady(s: LevelerSnapshot, count = 12): boolean {
    return membersTravelReady(s) && travelFood(s, count) !== undefined;
}

function gather(name: string, locations: readonly GatheringLocation[], members = false): Site & { spot: Tile } {
    const location = locations.find(location => location.name === name)!;
    return { name, settings: { location: name }, travel: location.bankStand, spot: location.spot, members };
}

function miningSites(plan: ActivityPlan, s: LevelerSnapshot): Site[] {
    const rocks = plan.settings.rocks;
    if (!Array.isArray(rocks) || !rocks.length) return [];
    const preferred = rocks.includes('Coal') ? [String(plan.settings.location)] :
        [...(rocks.includes('Iron') ? ['Fight Arena Mine'] : []), 'Southeast Varrock Mine', 'Rimmington Mine'];
    const food = travelFood(s, MINER_FOOD_LIMIT);
    const combat = combatLevel(s.levels);
    const sites: Site[] = [];
    for (const mine of MINING_LOCATIONS) {
        if (!mine.verified || !rocks.every(ore => mine.resources?.includes(String(ore).toLowerCase()))) continue;
        if (mine.name === 'Crafting Guild') continue;
        const wilderness = wildernessLevelAt(mine.spot) > 0;
        const desert = mine.name.startsWith('Desert Mining Camp');
        if (wilderness && !s.wilderness || mine.name === 'Mining Guild' && !(s.levels.mining >= 60)
            || mine.name === 'Heroes Guild' && !s.quests["Hero's Quest"]
            || mine.name === 'Grand Tree Mine' && !s.quests['The Grand Tree']
            || desert && !(s.quests['The Tourist Trap'] || s.quests['Tourist Trap'])) continue;
        const belowRecommended = combat < (mine.recommendedCombat ?? 0);
        if (belowRecommended && mine.name === 'Edgeville Dungeon Mine') continue;
        const needsFood = desert || wilderness || belowRecommended;
        if (needsFood && !food) continue;
        const members = desert || ['Fight Arena Mine', 'Heroes Guild', 'Coal Trucks'].includes(mine.name);
        sites.push({ name: mine.name, travel: mine.bankStand, members, wilderness, fallback: !preferred.includes(mine.name),
            settings: { location: mine.name, ...(mine.name === 'North Brimhaven Mine' ? { withdrawCoins: 200 } : {}),
                ...(needsFood ? { food, foodWithdraw: MINER_FOOD_LIMIT } : {}) } });
    }
    return sites.sort((a, b) => preferred.indexOf(a.name) - preferred.indexOf(b.name));
}

function sites(plan: ActivityPlan, s: LevelerSnapshot): Site[] {
    switch (plan.script) {
        case 'Woodcutter': {
            if (plan.settings.treeName === 'Magic tree') return [gather("Sorcerer's Tower", WOODCUTTING_LOCATIONS, true)];
            if (plan.settings.treeName === 'Maple tree') return [gather('Seers Maples', WOODCUTTING_LOCATIONS, true)];
            if (plan.settings.treeName === 'Yew') return [gather('Edgeville Yews', WOODCUTTING_LOCATIONS), gather('Seers Yews (cemetery)', WOODCUTTING_LOCATIONS, true)];
            const suffix = ({ Tree: '(trees)', Oak: 'Oaks', Willow: 'Willows' } as Record<string, string>)[String(plan.settings.treeName)];
            if (!suffix) return [];
            if (process.env.RS2B0T_TARGET === 'nextgen' && combatLevel(s.levels) < 15 && suffix !== 'Willows') {
                return [gather(`North Draynor ${suffix}`, WOODCUTTING_LOCATIONS)];
            }
            const camps = [gather(`Seers ${suffix}`, WOODCUTTING_LOCATIONS, true), gather(`Draynor ${suffix}`, WOODCUTTING_LOCATIONS)];
            if (plan.settings.treeName !== 'Oak') return camps;
            camps.push({ ...gather('S Falador Oaks', WOODCUTTING_LOCATIONS), fallback: true });
            const zones = resolveDangerZones(undefined, { includeAutomatic: true, combatLevel: combatLevel(s.levels) });
            return camps.filter(({ spot }) => !tileInDangerZones(spot.x, spot.z, spot.level, zones));
        }
        case 'Fisher': {
            if (String(plan.settings.fishMethod).startsWith('Fly fishing')) return [gather('Seers (fly fishing)', FISHING_LOCATIONS, true), gather('Barbarian Village', FISHING_LOCATIONS)];
            const fish = FISH_RECIPES.find(f => f.method === plan.settings.fishMethod);
            if (fish?.location === 'Catherby') {
                return FISHING_LOCATIONS.filter(site => site.verified && site.resources?.includes(fish.food.toLowerCase())
                    && (site.name === 'Catherby' || site.name === 'Fishing Guild' && s.levels.fishing >= 68))
                    .map(site => gather(site.name, FISHING_LOCATIONS, true));
            }
            if (process.env.RS2B0T_TARGET === 'nextgen' && combatLevel(s.levels) < 15 && fish?.food === 'Shrimps') {
                return [gather('Al Kharid', FISHING_LOCATIONS)];
            }
            return [gather('Draynor Village', FISHING_LOCATIONS)];
        }
        case 'Miner': return miningSites(plan, s);
        case 'CookBot':
            return ['Catherby', 'Seers', 'Draynor'].map(name => ({ name, settings: { location: name }, travel: cookLocation(name)!.bank.tile, members: name !== 'Draynor' }));
        case 'Firemaker':
            return ['Seers', 'Varrock East', 'Varrock West', 'Draynor'].map(name => ({ name, settings: { location: name }, travel: Tile.from(FIRE_SPOTS[name].bank), members: name === 'Seers' }));
        case 'SmelterBot':
            return [
                { name: 'Ardougne', settings: { bankStand: new Tile(2655, 3283, 0), furnaceStand: new Tile(2600, 3310, 0) }, travel: new Tile(2655, 3283, 0), members: true },
                { name: 'Al Kharid', settings: { bankStand: new Tile(3269, 3167, 0), furnaceStand: new Tile(3275, 3185, 0) }, travel: new Tile(3269, 3167, 0) }
            ];
        case 'SmithingBot': return [{ name: 'Varrock West', settings: {}, travel: new Tile(3185, 3440, 0) }];
        case 'TannerBot': return [{ name: 'Al Kharid', settings: {}, travel: new Tile(3269, 3167, 0) }];
        case 'RuneCrafter': {
            const name = RUNES[String(plan.settings.rune).replace(/s$/, '')].bank;
            return [{ name, settings: {}, travel: bankTile(name) }];
        }
        case 'EssMiner': return [{ name: 'Varrock East', settings: {}, travel: new Tile(3251, 3420, 0) }];
        case 'BrimhavenAgility': return [{ name: 'Ardougne', settings: {}, travel: Tile.from(ARDY_BANK) }];
        case 'EdgevilleMonkeyBars': return [{ name: 'Edgeville', settings: {}, travel: new Tile(3094, 3493, 0) }];
        case 'AIOQuester': return [{ name: 'Varrock East', settings: {}, travel: new Tile(3253, 3420, 0) }];
        default: return [];
    }
}

function travelFoodCount(plan: ActivityPlan, amount = 0): number {
    return plan.script === 'Miner' || plan.script === 'EssMiner' ? MINER_FOOD_LIMIT : Math.max(12, amount);
}

function transit(plan: ActivityPlan, food: string | undefined, carryFare: boolean): ActivityPlan {
    const coins = plan.needs.find(need => need.item === 'Coins');
    const meals = plan.needs.find(need => need.item === food || need.item === plan.food);
    const needs = plan.needs.filter(need => (!carryFare || need.item !== 'Coins') && (!food || (need.item !== food && need.item !== plan.food)));
    const carriedFood = food ? [{ item: food, count: travelFoodCount(plan, meals?.count), carry: travelFoodCount(plan, meals?.carry) }] : [];
    const fare = { item: 'Coins', count: Math.max(200, coins?.count ?? 0), carry: Math.max(200, coins?.carry ?? 0) };
    return { ...plan, ...(food ? { food } : {}), needs: [...needs, ...carriedFood, ...(carryFare ? [fare] : [])],
        settings: { ...plan.settings, ...(food && typeof plan.settings.food === 'string' ? { food } : {}) } };
}

export function locateMethod(s: LevelerSnapshot, plan: ActivityPlan, memory: SessionMemory, random: () => number, onBlocked?: (reason: string) => void): ActivityPlan | null {
    if (plan.script === 'JiveCrafting') return {
        ...transit(plan, undefined, stockOf(s, 'Coins') >= 200), travel: new Tile(3269, 3167, 0)
    };
    if (plan.script === 'GnomeCourse' || plan.script === 'FlaxAIO') return {
        ...plan, travel: plan.script === 'GnomeCourse' ? new Tile(2474, 3436, 0) : new Tile(2725, 3493, 0),
        needs: [...plan.needs, { item: 'Coins', count: 200, carry: 200 }]
    };
    const coastalFishing = plan.script === 'Fisher' && FISH_RECIPES.some(f => f.location === 'Catherby' && f.method === plan.settings.fishMethod) && membersTravelReady(s);
    const ready = membersReady(s, travelFoodCount(plan)) || coastalFishing;
    const options = sites(plan, s);
    if (!options.length) return plan.script === 'Miner' ? null : plan;
    const eligible = options.filter(site => !site.members || ready);
    const sitesWithIds = eligible.map(site => {
        const original = !site.members && (site.settings.location === plan.settings.location || plan.script === 'SmelterBot');
        return { site, id: original ? plan.id : `${plan.id}-${site.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replace(/-$/, '')}` };
    });
    const candidates = sitesWithIds.filter(({ site }) => !crowdBlocked({ ...plan, travel: site.travel, settings: { ...plan.settings, ...site.settings } }, memory, s.now));
    if (!candidates.length) {
        if (eligible.length) onBlocked?.(`crowd cooldown at ${eligible.map(site => site.name).join(', ')}`);
        return null;
    }
    const active = candidates.filter(candidate => (memory.cooldowns[candidate.id] ?? 0) <= s.now);
    const available = active.length ? active : candidates;
    const preferred = available.filter(candidate => !candidate.site.fallback);
    const pool = preferred.length ? preferred : available;
    const fresh = pool.filter(candidate => !memory.recent.slice(-3).includes(candidate.id));
    const choices = fresh.length ? fresh : pool;
    const chosen = choices[Math.min(choices.length - 1, Math.floor(Math.max(0, random()) * choices.length))];
    const located = { ...plan, id: chosen.id, label: `${plan.label} at ${chosen.site.name}`, travel: chosen.site.travel,
        ...(chosen.site.wilderness ? { wilderness: true } : {}),
        settings: { ...plan.settings, ...chosen.site.settings } };
    const carryFare = stockOf(s, 'Coins') >= 200;
    const food = typeof chosen.site.settings.food === 'string' ? chosen.site.settings.food : plan.food ?? travelFood(s, travelFoodCount(plan));
    if (!carryFare && !chosen.site.settings.food) return located;
    const trip = transit(located, food, carryFare);
    if (coastalFishing && food && !plan.food) {
        const meals = trip.needs.find(need => need.item === food);
        if (meals) meals.minimum = 1;
    }
    if (plan.script === 'Miner' && food && !plan.food && !chosen.site.members && !chosen.site.settings.food) trip.optionalTravelFood = true;
    return trip;
}

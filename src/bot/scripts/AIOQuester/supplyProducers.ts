import { FC_ID } from '../../api/ai/quests/defs/familycrest/areas.js';
import { OBS_TILE } from '../../api/ai/quests/defs/observatory/areas.js';
import { FC_TILE } from '../../api/ai/quests/defs/fishingcontest/areas.js';
import { decantPrayerPlan } from './decantPrayerActivity.js';
import { STAND } from '../../api/thieving/cakeStallData.js';
import Tile from '../../geometry/Tile.js';
import { gatheringTool } from '../AccountLeveler/equipment.js';
import { RUNE_AXE_ID, SEERS_MARKET_STAND } from '../AccountLeveler/market.js';
import { shoppingReserve } from '../AccountLeveler/offers.js';
import { combatPlan, foodFor } from '../AccountLeveler/combat.js';
import { pickpocketPlan } from '../AccountLeveler/thievingRecovery.js';
import { stockOf, type ActivityPlan, type LevelerSnapshot, type Requirement, type SessionMemory } from '../AccountLeveler/types.js';
import { ARENA_ENTRANCE, TICKET_NAME, TRIP_COINS } from '../BrimhavenAgility/BrimhavenAgilityLogic.js';

const GLASS_RECIPES = new Map<string, string[]>([
    ['unpowered orb', ['Glassblowing pipe', 'Molten glass']],
    ['molten glass', ['Bucket of sand', 'Soda ash']],
    ['soda ash', ['Seaweed']]
]);

/** Coins the account is sent out to earn at most; a level 1 thief takes about two hours over them. */
const COIN_RUN_LIMIT = 30_000;

/** Coins to earn before the target is chosen again, about two hundred pockets at each level. */
function coinLeg(thieving: number): number {
    return thieving < 10 ? 500 : thieving < 25 ? 2000 : 5000;
}

/** Pickpocketing towards `count` Coins, or null when that takes too long. */
export function coinRun(s: LevelerSnapshot, count: number): ActivityPlan | null {
    const held = stockOf(s, 'Coins');
    if (count - held > COIN_RUN_LIMIT) return null;
    return { ...pickpocketPlan(s, 'thieving'), id: 'quest-coins', label: 'Pickpocket quest coins',
        output: { item: 'Coins', count: Math.min(count, held + coinLeg(s.levels.thieving)) } };
}

/** What a Rune axe is worth to a shop; the Seers Market quotes no less. */


export function questSupplyProducer(s: LevelerSnapshot, need: Requirement, memory: SessionMemory, random: () => number, reserved: readonly Requirement[]): ActivityPlan | null {
    const ingredients = GLASS_RECIPES.get(need.item.toLowerCase());
    if (ingredients) {
        return { id: `quest-glass-${need.item.toLowerCase()}`, label: `Make ${need.item}`, objective: 'supplies', script: 'QuestGlassSupply',
            settings: { item: need.item }, output: { item: need.item, count: stockOf(s, need.item) + 1 },
            needs: ingredients.map(item => ({ item, count: 1, carry: 1 })) };
    }
    switch (need.item.toLowerCase()) {
        case 'leather':
            if (need.count !== 1) return null;
            return { id: 'quest-leather', label: 'Tan a cowhide for the bellows', objective: 'supplies', script: 'TannerBot',
                travel: new Tile(3269, 3167, 0), settings: { hideType: 'Soft leather', hidesPerTrip: 1, buyThread: false, coinsPerTrip: 100 },
                output: { item: 'Leather', count: 1 }, needs: [{ item: 'Cowhide', count: 1, carry: 0 }, { item: 'Coins', count: 100, carry: 100 }] };
        case 'cowhide':
            if (need.count !== 1 || !reserved.some(item => item.item.toLowerCase() === 'leather')) return null;
            return combatPlan({ ...s, preferOwnedMelee: true }, 'attack', memory, random, 'Cowhide');
        case 'ruby': {
            const coins = stockOf(s, 'Coins');
            const reserve = Math.max(shoppingReserve(coins), ...reserved.filter(r => r.id === 995 || r.item.toLowerCase() === 'coins').map(r => r.count));
            if (!s.seersWorld || need.count > 2 || coins <= reserve) return null;
            return { id: 'quest-rubies', label: 'Buy rubies at Seers Market', objective: 'supplies', script: '',
                settings: { reserve }, travel: SEERS_MARKET_STAND, needs: [], output: { item: 'Ruby', id: FC_ID.RUBY, count: need.count } };
        }
        case 'coins': return coinRun(s, need.count);
        case 'rune axe':
            if (!s.seersWorld || need.count !== 1) return null;
            return { id: 'quest-rune-axe', label: 'Buy a Rune axe at Seers Market', objective: 'supplies', script: '',
                settings: {}, travel: SEERS_MARKET_STAND, needs: [], output: { item: 'Rune axe', id: RUNE_AXE_ID, count: 1 } };
        case 'prayer potion(4)': return decantPrayerPlan(s, need, reserved);
        case 'prayer potion(3)':
        case 'agility potion(3)': {
            const prayer = need.item.toLowerCase() === 'prayer potion(3)';
            const herb = prayer ? 'Ranarr weed' : 'Toadflax';
            const secondary = prayer ? 'Snape grass' : "Toad's legs";
            const unfinishedId = prayer ? 99 : 3002;
            const missing = need.count - stockOf(s, need.item);
            const unfinished = Math.min(missing, stockOf(s, `#${unfinishedId}`));
            const herbs = missing - unfinished;
            return { id: prayer ? 'quest-prayer-potions' : 'quest-agility-potions', label: `Brew ${need.item}`, objective: 'herblore', script: 'PotionMaker',
                settings: { herb, secondary, outputId: prayer ? 139 : 3034, outputCount: need.count }, output: { item: need.item, count: need.count },
                needs: [
                    ...herbs > 0 ? [{ item: herb, count: herbs, carry: 0 }, { item: 'Vial of water', count: herbs, carry: 0 }] : [],
                    ...unfinished > 0 ? [{ item: 'Unfinished potion', id: unfinishedId, count: unfinished, carry: 0 }] : [],
                    { item: secondary, count: missing, carry: 0 }
                ] };
        }
        case 'snape grass': {
            const food = foodFor(s, 6);
            return { id: 'quest-snape-grass', label: 'Gather snape grass', objective: 'supplies', script: 'HerbloreSecondaries',
                food, settings: { secondary: 'Snape grass', food, foodWithdraw: 6 },
                needs: [{ item: food, count: 6, carry: 6 }], output: { item: 'Snape grass', count: need.count } };
        }
        case 'toadflax': {
            const tickets = (need.count - stockOf(s, 'Toadflax')) * 3;
            return { id: 'quest-toadflax', label: 'Trade Brimhaven tickets for Toadflax', objective: 'supplies', script: 'QuestToadflax',
                settings: {}, travel: Tile.from(ARENA_ENTRANCE), output: { item: 'Toadflax', count: need.count },
                needs: [{ item: TICKET_NAME, count: tickets, carry: tickets }, { item: 'Coins', count: 60, carry: 60 }] };
        }
        case 'agility arena ticket':
            return { id: 'quest-arena-tickets', label: 'Earn Brimhaven Agility tickets', objective: 'agility', script: 'QuestArenaTickets',
                settings: { count: need.count, food: 'Lobster', foodWithdraw: 12, bankAtTickets: need.count, stealRestock: false },
                food: 'Lobster', output: { item: TICKET_NAME, count: need.count },
                needs: [{ item: 'Coins', count: TRIP_COINS, carry: TRIP_COINS }, { item: 'Lobster', count: 12, carry: 12 }] };
        case "toad's legs":
            return { id: 'quest-toad-legs', label: 'Gather swamp toad legs', objective: 'supplies', script: 'HerbloreSecondaries',
                settings: { secondary: "Toad's legs", foodWithdraw: 0 }, needs: [], output: { item: "Toad's legs", count: need.count } };
        case 'cake':
            return { id: 'quest-cakes', label: 'Steal quest cakes', objective: 'thieving', script: 'QuestCakeSupply',
                settings: { count: need.count }, needs: [], travel: STAND, output: { item: 'Cake', count: need.count } };
        case 'lockpick': {
            const food = foodFor(s, 6);
            return { id: 'quest-lockpick', label: 'Collect a lockpick in Yanille Agility Dungeon', objective: 'supplies', script: 'QuestGroundSupply',
                travel: new Tile(2615, 9571, 0), food, settings: { item: 'Lockpick' }, output: { item: 'Lockpick', count: need.count },
                needs: [{ item: 'Knife', count: 1, carry: 1 }, { item: food, count: 6, carry: 6 }] };
        }
        case 'gold bar':
            return { id: 'quest-gold-bar', label: 'Smelt quest gold', objective: 'smithing', script: 'SmelterBot', travel: new Tile(3269, 3167, 0), settings: { bar: 'Gold' },
                output: { item: 'Gold bar', count: need.count }, needs: [{ item: 'Gold ore', count: need.count - stockOf(s, need.item), carry: 0 }] };
        case 'gold ore':
            return { id: 'quest-gold-ore', label: 'Mine quest gold at North Brimhaven', objective: 'mining', script: 'Miner',
                settings: { rocks: ['Gold'], location: 'North Brimhaven Mine', withdrawCoins: 60, bank: true, toolAcquire: 'Off', forgetfulBank: false },
                output: { item: 'Gold ore', count: need.count }, needs: [gatheringTool(s, 'pickaxe'), { item: 'Coins', count: 60, carry: 60 }] };
        case 'glassblowing pipe':
        case 'bucket of sand': {
            const pipe = need.item.toLowerCase() === 'glassblowing pipe';
            const item = pipe ? 'Glassblowing pipe' : 'Bucket of sand';
            return { id: pipe ? 'quest-glass-pipe' : 'quest-sand', label: `Collect ${item}`, objective: 'supplies', script: 'QuestGroundSupply',
                travel: pipe ? new Tile(2652, 3454, 0) : OBS_TILE.SAND_SPAWN, settings: { item }, needs: [], output: { item, count: need.count } };
        }
        case 'spade':
            return { id: 'quest-spade', label: 'Collect a spade in Ardougne', objective: 'supplies', script: 'QuestGroundSupply',
                settings: { item: 'Spade' }, needs: [], travel: FC_TILE.SPADE_ARDOUGNE, output: { item: 'Spade', count: need.count } };
        case 'seaweed':
            return { id: 'quest-seaweed', label: 'Gather coastal seaweed', objective: 'supplies', script: 'QuestGroundSupply',
                settings: { item: 'Seaweed' }, needs: [], travel: OBS_TILE.SEAWEED_SPAWN, output: { item: 'Seaweed', count: need.count } };
        case 'bat bones': {
            const plan = combatPlan({ ...s, preferOwnedMelee: true }, 'attack', memory, random);
            if (!plan) return null;
            if (plan.deathWalk) {
                const food = foodFor(s, 12);
                plan.deathWalk = false;
                plan.food = food;
                plan.needs.push({ item: food, count: 12, carry: 12 });
                Object.assign(plan.settings, { food, foodWithdraw: 12, panicHp: 15 });
            }
            const tile = new Tile(2589, 3478, 0);
            return { ...plan, id: 'quest-bat-bones', label: 'Gather Giant bat bones', travel: tile,
                output: { item: 'Bat bones', count: need.count },
                settings: { ...plan.settings, target: 'Giant bat', coordinates: tile,
                    loot: ['Bat bones'], buryBones: false, buryBigBones: false } };
        }
        default: return null;
    }
}

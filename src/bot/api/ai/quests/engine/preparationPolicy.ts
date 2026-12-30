import { HD_STAGE } from '../defs/horror/areas.js';
import { isBossFood } from '../defs/horror/food.js';
import { HD_FLAG } from '../defs/horror/journal.js';
import { NAIL_SMITHING, NAILS_NEEDED } from '../defs/horror/supplies.js';
import { questPickaxes } from '../pickaxe.js';
import { Skills } from '../../../skills/Skills.js';
import { IKOV_BOWS, IKOV_OBJ } from '../defs/ikov/areas.js';
import { PASS_ARROW_TARGET } from '../defs/upass/areas.js';
import { canBuyPassSupplies } from '../defs/upass/supplies.js';
import { IKOV_STAGE } from '../defs/ikov/journal.js';
import { FOOD_OPTIONS, foodHealAmount } from '../../../combat/food.js';
import { FOOD_FLOAT, QUEST_RATIONS, rationLoadout } from '../food.js';
import { steelBarsForNails } from '../nails.js';
import { FISH_RECIPES } from '../../../../data/fishingMethods.js';
import { ITEMS_BY_NAME } from '../../../../data/itemIndex.js';
import { UNTRADEABLE_IDS } from '../../../../data/untradeable.js';
import type { QuestPreparationRequest } from './preparationTypes.js';
import type { QuestModule, QuestProgress, QuestSnapshot } from './types.js';
import { FOOD_TARGET as TB_FOOD_TARGET, TB_MAIN } from '../defs/tbwt/areas.js';
import { TOURIST_TRAP_FOOD_TARGET } from '../defs/touristtrapSupplies.js';
import { SOA_STAGE } from '../defs/shieldofarrav/journal.js';
import { DP_FLAG } from '../defs/deathplateau/journal.js';

type Supply = { item: string; count: number };
const supplies = (...items: (string | [string, number])[]): Supply[] => items.map(item =>
    typeof item === 'string' ? { item, count: 1 } : { item: item[0], count: item[1] });

const SUPPLIES: Readonly<Record<string, readonly Supply[]>> = {
    elemental_workshop: supplies('Hammer', 'Thread'),
    priestperil: supplies('Bronze pickaxe'),
    death: supplies(['Bread', 10], ['Trout', 10], 'Iron bar'),
    itwatchtower: supplies('Guam leaf', 'Bat bones', 'Gold bar'),
    tbwt: supplies('Small fishing net', 'Seaweed'),
    upass: supplies(['Bronze arrow', PASS_ARROW_TARGET], 'Tinderbox', 'Spade', 'Bucket'),
    regicide: supplies('Spade'),
    // Why: the magic gate eats an orb and its runes on every descent, and the quest goes down twice.
    legends: supplies('Rune axe', 'Lockpick', ['Unpowered orb', 2], ['Cosmic rune', 6], ['Prayer potion(4)', 3])
};
const FOOD_COUNTS: Readonly<Record<string, number>> = {
    squire: 8, haunted: 8, hunt: 8, blackarmgang: 8, gobdip: 8, demon: 8,
    blackknight: 8, druid: 8, zanaris: 8, itwatchtower: 8, junglepotion: 8,
    tbwt: TB_FOOD_TARGET, zombiequeen: 8, elemental_workshop: 8, troll: 8, eadgar: 8,
    biohazard: 8, crest: 10, horror: 8, chompybird: 6, upass: 8,
    regicide: 8, viking: 8, hero: 8, legends: 9
};
const PASS_FOOD: Readonly<Record<string, string>> = { upass: 'Lobster', regicide: 'Shark' };
const MIXED_FOOD_KITS = new Set(['upass', 'regicide', 'legends', 'ikov', 'elemental_workshop', 'crest', 'horror', 'itwatchtower']);
const MATERIAL_FOOD: Readonly<Record<string, readonly string[]>> = {
    squire: ['redberry pie', 'half a redberry pie'], death: ['bread', 'trout'], crest: ['tuna', 'bass', 'salmon', 'shrimps', 'swordfish'],
    tbwt: ['banana', 'sliced banana', 'raw karambwan', 'karambwan', 'cooked karambwan', 'poorly cooked karambwan'],
    regicide: ['cooked rabbit']
};
const FISH = [
    ['Swordfish', 50, 45], ['Bass', 46, 43], ['Tuna', 35, 30], ['Salmon', 30, 25], ['Shrimps', 1, 1]
] as const;
const PROTECT = { melee: 43, missiles: 40, magic: 37 };
const ORDINARY_SUPPLIES = new Set(['coins', ...Object.values(SUPPLIES).flat().map(item => item.item.toLowerCase())]);

function ordinaryItem(name: string): boolean {
    if (ORDINARY_SUPPLIES.has(name.toLowerCase())) return true;
    const matches = ITEMS_BY_NAME.get(name.toLowerCase()) ?? [];
    return matches.length === 1 && !UNTRADEABLE_IDS.includes(matches[0]!.id);
}

function allowedFood(id: string, name: string): boolean {
    return !(MATERIAL_FOOD[id] ?? []).includes(name.toLowerCase()) && (id !== 'horror' || isBossFood(name));
}

export function questFoodRequest(module: QuestModule, configured: string | null, stock: ReadonlyMap<string, number> = new Map()): QuestPreparationRequest['food'] {
    const id = module.record.id;
    if (id === 'desertrescue' && !configured?.trim()) return undefined;
    const count = id === 'desertrescue' ? TOURIST_TRAP_FOOD_TARGET : FOOD_COUNTS[id] ?? module.food ?? (module.sustain ? FOOD_FLOAT : 0);
    if (count <= 0) return undefined;
    const mixedKit = MIXED_FOOD_KITS.has(id);
    const preferred = configured?.trim();
    const candidates = mixedKit ? QUEST_RATIONS : [...FOOD_OPTIONS, ...(module.sustain?.foods ?? []), ...(preferred ? [preferred] : [])];
    const allowed = candidates.filter(name => allowedFood(id, name));
    const fallback = PASS_FOOD[id] ?? allowed.find(name => name.toLowerCase() === preferred?.toLowerCase())
        ?? (mixedKit ? 'Lobster' : module.sustain?.foods.find(name => allowed.includes(name)) ?? 'Trout');
    const stocked = allowed.filter(name => (stock.get(name.toLowerCase()) ?? 0) > 0)
        .sort((a, b) => foodHealAmount(b) - foodHealAmount(a));
    const full = stocked.find(name => (stock.get(name.toLowerCase()) ?? 0) >= count);
    if (id === 'waterfall' && !full) return undefined;
    const item = full ?? stocked.find(name => FISH_RECIPES.some(recipe => recipe.food === name)) ?? fallback;
    return { item, count };
}

export function questPreparationRequest(
    module: QuestModule,
    foodName: string | null,
    status: QuestSnapshot['journal'],
    stock: ReadonlyMap<string, number> = new Map(),
    stockIds?: ReadonlyMap<number, number>,
    progress?: QuestProgress
): QuestPreparationRequest | null {
    if (status === 'unknown' || status === 'complete') return null;
    const id = module.record.id;
    if (id === 'desertrescue' && status === 'inProgress') return null;
    if (id === 'blackarmgang' && (progress?.stage === SOA_STAGE.PHOENIX_JOINED || progress?.stage === SOA_STAGE.BLACKARM_JOINED)) return null;
    const levels = new Map<string, number>();
    const skill = (name: string, level: number): void => { levels.set(name, Math.max(levels.get(name) ?? 0, level)); };
    const count = (name: string): number => stock.get(name.toLowerCase()) ?? 0;
    const has = (...names: string[]): boolean => names.some(name => count(name) > 0);
    for (const requirement of module.record.requirements.skills ?? []) skill(requirement.skill, requirement.level);
    if (module.pray && id !== 'troll') skill('prayer', PROTECT[module.pray.protect]);
    if (id === 'upass') skill('ranged', 25);
    const items: Supply[] = [];
    if (status === 'notStarted') {
        const required = module.record.items.filter(item => item.kind === 'mustHave' && ordinaryItem(item.name))
            .map(item => ({ item: item.name, count: item.qty }));
        for (const supply of [...SUPPLIES[id] ?? [], ...required]) {
            if (id === 'upass' && supply.item === 'Bucket' && !has('Bucket') && canBuyPassSupplies(count)) continue;
            if (id === 'tbwt' && supply.item.startsWith('Agility potion')) continue;
            if (supply.item === 'Bronze pickaxe') {
                const mining = Math.max(1, Skills.effective('mining'));
                const attack = id === 'desertrescue' ? Math.max(1, Skills.level('attack')) : Infinity;
                if (questPickaxes.some(p => p.level <= mining && p.attackLevel <= attack
                    && (stockIds ? (stockIds.get(p.id) ?? 0) : count(p.name)) > 0)) continue;
            }
            if (supply.item.endsWith('potion(4)')) {
                const base = supply.item.slice(0, -3);
                const doses = [1, 2, 3, 4].reduce((total, dose) => total + count(`${base}(${dose})`) * dose, 0);
                if (doses >= supply.count * 4) continue;
            }
            const existing = items.find(item => item.item.toLowerCase() === supply.item.toLowerCase());
            if (existing) existing.count = Math.max(existing.count, supply.count);
            else items.push({ ...supply });
        }
        if (id === 'squire' && count('Iron bar') < 2) {
            skill('smithing', 15);
            if (count('Iron ore') < 2 - count('Iron bar')) skill('mining', 15);
        }
        if (id === 'elemental_workshop' && count('Coal') < 4) skill('mining', 30);
        if (id === 'druidspirit' && !has('Silver sickle', 'Silver sickle(b)', 'Silver bar')) {
            skill('smithing', 20);
            if (!has('Silver ore')) skill('mining', 20);
        }
        if (id === 'chompybird') skill('crafting', 5);
        if (id === 'tbwt') skill('firemaking', 30);
        if (id === 'regicide' && count('Coal') < 12) skill('mining', 30);
        if (id === 'dragon') {
            if (!has('Unfired bowl')) skill('crafting', 8);
            if (count('Nails') < 12) {
                skill('smithing', 34);
                const bars = Math.max(0, steelBarsForNails(12 - count('Nails')) - count('Steel bar'));
                if (count('Iron ore') < bars) skill('mining', 15);
                if (count('Coal') < bars * 2) skill('mining', 30);
            }
        }
        if (id === 'crest') {
            for (const [fish, fishing, cooking] of FISH) {
                if (has(fish)) continue;
                skill('cooking', cooking);
                if (!has(`Raw ${fish}`)) skill('fishing', fishing);
            }
        }
        if (id === 'hero') {
            if (!has('Ice gloves', 'Fire feather')) skill('mining', 50);
            if (!has('Lava eel')) skill('cooking', 53);
            if (!has('Lava eel', 'Raw lava eel')) {
                skill('fishing', 53);
                if (!has('Oily fishing rod', 'Blamish oil')) skill('herblore', 25);
            }
        }
    }
    if (id === 'horror' && count('Nails') < NAILS_NEEDED
        && (status === 'notStarted' || (progress?.stage === HD_STAGE.STARTED && !progress.flags.has(HD_FLAG.BRIDGE)))) {
        skill('smithing', NAIL_SMITHING);
    }
    if (id === 'ikov' && (status === 'notStarted' || (progress && progress.stage < IKOV_STAGE.KILLED_WARRIOR))) {
        const bow = IKOV_BOWS.find(({ id, name }) => stockIds ? (stockIds.get(id) ?? 0) > 0 : has(name));
        if (bow) {
            skill('ranged', bow.ranged);
        } else {
            skill('fletching', 65);
            const stave = stockIds ? (stockIds.get(IKOV_OBJ.UNSTRUNG_YEW_SHORTBOW) ?? 0) > 0 : has('Yew shortbow (u)');
            if (!stave && !has('Yew logs')) skill('woodcutting', 60);
            if (!has('Bow string')) skill('crafting', 10);
        }
    }
    if (id === 'death' && status === 'inProgress' && progress && !has('Secret way map')
        && ![DP_FLAG.SUPPLIES, DP_FLAG.GOT_MAP, DP_FLAG.SCOUTED].some(flag => progress.flags.has(flag))) {
        items.push(...SUPPLIES.death.filter(item => item.item !== 'Iron bar' || !has('Spiked boots')));
    }
    if (id === 'tbwt' && !progress?.flags.has('agility') && (progress?.stage ?? 0) < TB_MAIN.ALL_BROTHERS) {
        const doses = [1, 2, 3, 4].reduce((total, dose) => total + count(`Agility potion(${dose})`) * dose, 0);
        if (doses < 4) items.push({ item: 'Agility potion(3)', count: count('Agility potion(3)') + Math.ceil((4 - doses) / 3) });
    }
    const food = id === 'waterfall' || id === 'haunted' || id === 'prince' ? undefined : questFoodRequest(module, foodName, stock);
    if (food && MIXED_FOOD_KITS.has(id) && count(food.item) < food.count) {
        const portions = rationLoadout(food.count, item => allowedFood(id, item.name) ? count(item.name) : 0);
        const [best, ...rest] = portions;
        if (best && portions.reduce((total, portion) => total + portion.qty, 0) === food.count) {
            food.item = best.item.name;
            food.count = best.qty;
            items.push(...rest.map(({ item, qty }) => ({ item: item.name, count: qty })));
        }
    }
    const skills = [...levels].map(([name, level]) => ({ skill: name, level }));
    return {
        ...(skills.length ? { skills } : {}),
        ...(items.length ? { items } : {}),
        ...(food ? { food } : {})
    };
}

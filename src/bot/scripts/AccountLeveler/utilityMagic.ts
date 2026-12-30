import { ALCH_ITEMS, CUSTOM_ALCH_KEY, DEFAULT_ALCH_ITEMS, HIGH_ALCH_LEVEL, HIGH_ALCH_FIRES, customAlchItem, type AlchItem } from '../../api/magic/alchemy.js';
import { FIRE_STAFF, NATURE_RUNE, pickFireStaff } from '../../api/magic/fireStaves.js';
import { superheatBatchSize, MAGIC_REQUIRED, SUPERHEAT_FIRES } from '../../api/magic/superheat.js';
import { oreQuantities, RECIPES } from '../../data/smelting.js';
import { stringPlanFor } from '../BankFletcher/BankFletcherLogic.js';
import { MARKET_LOT } from './marketLots.js';
import { purchaseBudget, shoppingReserve, supplyOffer } from './offers.js';
import { bankedStockOf, requirementKey, stockOf, type ActivityPlan, type LevelerSnapshot, type Requirement } from './types.js';

const material = 'Magic logs';
const bow = stringPlanFor('String long bow', material)!;
const unstrung = { item: 'Magic longbow (u)', id: bow.unstrungId };
const logs = { item: material, id: 1513 };
const strings = { item: bow.stringName, id: bow.stringId };
const marketItems = ALCH_ITEMS.filter(item => DEFAULT_ALCH_ITEMS.includes(item.key) && !item.key.startsWith('black_dragonhide_'))
    .sort((a, b) => Number(b.id === bow.strungId) - Number(a.id === bow.strungId));
const bankItems = [...marketItems, ...['maple_longbow', 'iron_platebody', 'hardleather_body'].map(key => customAlchItem(key)!)];
const cashItems = [
    'steel_platebody', 'black_platebody', 'mithril_platebody', 'adamant_platebody',
    'yew_longbow', 'magic_longbow', 'dragonhide_body', 'blue_dragonhide_body', 'red_dragonhide_body',
    'battlestaff', 'air_battlestaff', 'earth_battlestaff', 'fire_battlestaff', 'water_battlestaff',
    'rune_dagger', 'rune_sword', 'rune_longsword', 'rune_2h_sword', 'rune_mace', 'rune_battleaxe',
    'rune_warhammer', 'rune_med_helm', 'rune_sq_shield'
].map(key => customAlchItem(key)!).sort((a, b) => b.alchValue - a.alchValue);
const staffBudget = purchaseBudget(supplyOffer(FIRE_STAFF)!, 1);

export function isAlchemySupply(id: number): boolean {
    return id === unstrung.id || marketItems.some(item => item.id === id);
}

function fodder(item: AlchItem): Requirement {
    const ambiguous = item.key.includes('dragonhide') || item.key.endsWith('_longbow');
    return { item: item.name, count: 1, ...(ambiguous ? { id: item.id } : {}) };
}

function marketOrder(s: LevelerSnapshot, objective: string, reserve: number, purpose: string, output: { item: string; id: number }): ActivityPlan | null {
    const spendable = stockOf(s, 'Coins') - reserve;
    const count = MARKET_LOT;
    if (count > spendable || s.marketItem?.({ ...output, count }) !== output.id) return null;
    return { id: 'seers-market-' + output.id, label: 'Buy ' + output.item + ' for ' + purpose, objective, script: 'SeersMarket',
        settings: { reserve }, needs: [], output: { ...output, count } };
}

function steelOrder(s: LevelerSnapshot, objective: string, reserve: number, casts: number): ActivityPlan | null {
    if (!casts || !s.marketItem) return null;
    const iron = stockOf(s, 'Iron ore');
    const coal = stockOf(s, 'Coal');
    const bars = Math.min(100, casts, iron || Infinity, Math.floor(coal / 2) || Infinity);
    const inputs = [
        { item: NATURE_RUNE, id: 561, count: bars - stockOf(s, NATURE_RUNE) },
        { item: 'Iron ore', id: 440, count: bars - iron },
        { item: 'Coal', id: 453, count: bars * 2 - coal }
    ];
    let next: ActivityPlan | null = null;
    for (const input of inputs) {
        if (input.count <= 0) continue;
        const order = marketOrder(s, objective, reserve, 'steel superheating', input);
        if (!order) return null;
        next ??= order;
    }
    return next;
}

function longbowPlan(s: LevelerSnapshot, objective: string, reserve: number, casts: number): ActivityPlan | null {
    const ready = stockOf(s, '#' + bow.strungId);
    const bows = stockOf(s, '#' + bow.unstrungId);
    const wood = stockOf(s, material);
    const stringCount = stockOf(s, bow.stringName);
    const spendable = stockOf(s, 'Coins') - reserve;
    const order = (input: { item: string; id: number }) =>
        marketOrder(s, objective, reserve, 'magic longbows', input);
    const limit = Math.min(100, casts);
    const count = Math.min(limit, bows || wood || limit, stringCount || limit);
    const stringOrder = stringCount ? null : order(strings);
    const natures = stockOf(s, NATURE_RUNE);
    if (ready && !natures) return order({ item: NATURE_RUNE, id: 561 });
    if (!stringCount && !stringOrder) return null;
    const canCut = stockOf(s, 'Knife') > 0 || !s.unavailableItems?.includes('knife') && spendable >= purchaseBudget(supplyOffer('Knife')!, 1);
    if (!bows && (!wood || !canCut)) {
        const source = order(unstrung) ?? (canCut ? order(logs) : null);
        if (!source || natures) return source;
    }
    if (!natures) return order({ item: NATURE_RUNE, id: 561 });
    if (stringOrder) return stringOrder;
    const mode = bows ? 'string' : 'cut';
    const output = bows ? { item: bow.displayName, id: bow.strungId } : unstrung;
    return { id: mode + '-magic-longbows', label: mode + ' magic longbows', objective, script: 'BankFletcher',
        settings: { mode, material, product: 'Long bow' },
        needs: bows ? [{ ...unstrung, count }, { item: bow.stringName, count }]
            : [{ item: 'Knife', count: 1, carry: 1 }, { item: material, count }],
        output: { ...output, count: stockOf(s, '#' + output.id) + count } };
}

function fireStaff(s: LevelerSnapshot) {
    return pickFireStaff(name => stockOf(s, name) > 0
        && (name === FIRE_STAFF || s.levels.attack >= (name.startsWith('Mystic') ? 40 : 30)));
}

function spellFuel(s: LevelerSnapshot, perCast: number, staff: string | undefined, buyStaff = false) {
    const fires = stockOf(s, 'Fire rune');
    const useFireRunes = !staff && fires >= perCast;
    const capacity = useFireRunes ? Math.floor(fires / perCast) : staff || buyStaff ? Infinity : 0;
    const casts = Math.min(stockOf(s, NATURE_RUNE), capacity);
    const needs = (count: number): Requirement[] => [{ item: NATURE_RUNE, count }, useFireRunes
        ? { item: 'Fire rune', count: perCast * count }
        : { item: staff ?? FIRE_STAFF, count: 1, carry: 1, equip: true }];
    return { capacity, casts, useFireRunes, needs };
}

function highAlchemy(item: AlchItem, count: number, fuel: ReturnType<typeof spellFuel>, objective: string, id = 'high-alchemy'): ActivityPlan {
    const selection = ALCH_ITEMS.includes(item) ? { items: [item.key] } : { items: [CUSTOM_ALCH_KEY], customItem: item.key };
    return { id, label: 'High alchemy on ' + item.label, objective, script: 'Alcher',
        settings: { spell: 'High', ...selection, alchs: count, useFireRunes: fuel.useFireRunes },
        needs: [...fuel.needs(count), { ...fodder(item), count }] };
}

export function cashAlchPlan(s: LevelerSnapshot, cooldowns: Record<string, number>, goal: number): ActivityPlan | null {
    const missing = goal - stockOf(s, 'Coins');
    if (!s.bankReady || !(s.levels.magic >= HIGH_ALCH_LEVEL) || missing <= 0) return null;
    const staff = fireStaff(s);
    const fuel = spellFuel(s, HIGH_ALCH_FIRES, staff);
    if (!fuel.casts) return null;
    for (const item of cashItems) {
        const id = 'cash-alch-' + item.key;
        if (cooldowns[id] > s.now) continue;
        const key = requirementKey(fodder(item));
        const reserve = item.key === 'fire_battlestaff' && (!staff || staff === item.name) ? 1 : 0;
        const count = Math.min(bankedStockOf(s, key), stockOf(s, key) - reserve, fuel.casts, Math.ceil(missing / item.alchValue), 1000);
        if (count > 0) return highAlchemy(item, count, fuel, 'economy', id);
    }
    return null;
}

export function utilityMagicPlan(s: LevelerSnapshot, objective: string): ActivityPlan | null {
    const natures = stockOf(s, NATURE_RUNE);
    const alchemy = (objective === 'magic' || objective === 'fletching') && s.levels.magic >= HIGH_ALCH_LEVEL;
    const longbows = alchemy && s.levels.fletching >= bow.level;
    if (s.levels.magic < MAGIC_REQUIRED || objective === 'fletching' && !longbows) return null;
    const staff = fireStaff(s);
    const coins = stockOf(s, 'Coins');
    const reserve = shoppingReserve(coins);
    const buyStaff = coins - reserve >= staffBudget && !s.unavailableItems?.includes(FIRE_STAFF.toLowerCase());
    const alch = spellFuel(s, HIGH_ALCH_FIRES, staff, buyStaff);
    const keep = reserve + (!staff && !alch.useFireRunes ? staffBudget : 0);
    if (alchemy && alch.casts) {
        for (const item of bankItems) {
            if (objective === 'fletching' && item.id !== bow.strungId) continue;
            const need = fodder(item);
            const count = Math.min(alch.casts, stockOf(s, requirementKey(need)), 100);
            if (!count) continue;
            return highAlchemy(item, count, alch, objective);
        }
    }
    if (longbows) {
        const casts = natures ? alch.casts : alch.capacity;
        const plan = casts ? longbowPlan(s, objective, keep, casts) : null;
        if (plan) return plan;
    }
    if (objective === 'fletching') return null;
    const heat = spellFuel(s, SUPERHEAT_FIRES, staff, buyStaff);
    for (const recipe of RECIPES.toReversed()) {
        if (s.levels.smithing < recipe.level) continue;
        const count = superheatBatchSize(recipe, heat.casts, heat.useFireRunes, ore => stockOf(s, ore));
        if (!count && recipe.bar === 'Steel') {
            const budget = reserve + (!staff && !heat.useFireRunes ? staffBudget : 0);
            const order = steelOrder(s, objective, budget, natures ? heat.casts : heat.capacity);
            if (order) return order;
        }
        if (!count) continue;
        return { id: 'superheat-' + recipe.bar.toLowerCase(), label: 'Superheat ' + recipe.bar + ' bars', objective, script: 'Superheater',
            settings: { bar: recipe.bar, useFireRunes: heat.useFireRunes, goldsmithGauntlets: recipe.bar === 'Gold' && stockOf(s, 'Goldsmith gauntlet') > 0 },
            needs: [...heat.needs(count), ...oreQuantities(recipe, count).map(({ ore, count }) => ({ item: ore, count }))] };
    }
    if (!alchemy || !alch.casts || !s.marketItem) return null;
    for (const item of marketItems) {
        const order = marketOrder(s, objective, keep, 'high alchemy', { item: item.name, id: item.id });
        if (order) return order;
    }
    return null;
}

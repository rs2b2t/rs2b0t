import { retainGearAndFood, unnotedCounts, type PackItem } from '../../engine/retainLoadout.js';
import { foodForms } from '../../../../combat/food.js';
import { QUEST_RATIONS, QuestFood, questFoodNames } from '../../food.js';
import { flagValue, hasFlag, type QuestSnapshot } from '../../engine/types.js';
import { FOOD_TARGET, KARAMBWAN_BAIT, TB_ID, TB_LUBUFU, TB_MAIN, TB_POTIONS, TB_SPEARS, TB_TAMAYU, TB_TIADECHE, TB_TINSAY } from './areas.js';
import { TB_FLAG } from './journal.js';
import { BANK_SLOTS } from '../../engine/room.js';

export const TOADFLAX = 2998, SWAMP_TOAD = 2150, TOAD_LEGS = 2152, VIAL = 229, WATER_VIAL = 227;
const UNFINISHED_TOADFLAX = 3002;

export function canResumeAgilityBatch(pack: readonly PackItem[], bank: ReadonlyMap<number, number>): boolean {
    const count = pack.length;
    if (count !== 2 || pack.some(item => item.id !== TOADFLAX || item.count !== 1 || item.noted)) return false;
    const toads = bank.get(SWAMP_TOAD) ?? 0;
    return bank.size === BANK_SLOTS && toads > 0 && toads <= count && (bank.get(VIAL) ?? 0) >= count
        && bank.has(TB_ID.NET) && bank.has(TB_ID.SEAWEED) && !bank.has(TOADFLAX) && !bank.has(TOAD_LEGS)
        && !bank.has(UNFINISHED_TOADFLAX) && !TB_POTIONS.some(potion => bank.has(potion.id));
}

export const TB_FOODS = QUEST_RATIONS;
export function foodNames(configured = QuestFood.name): string[] {
    const forbidden = new Set(['banana', 'sliced banana', 'raw karambwan', 'karambwan', 'cooked karambwan', 'poorly cooked karambwan']);
    return questFoodNames(TB_FOODS, configured).filter(name => !forbidden.has(name.toLowerCase()));
}
const foodFormsForQuest = (configured = QuestFood.name): string[] => [...new Set(foodNames(configured).flatMap(foodForms))];

export function loadout(snap: QuestSnapshot) {
    const stage = (flag: string): number => flagValue(snap.progress, flag) ?? 0;
    const held = (id: number): number => snap.invIds?.get(id) ?? 0;
    const lubufu = stage(TB_FLAG.LUBUFU);
    const tiadeche = stage(TB_FLAG.TIADECHE);
    const tamayu = stage(TB_FLAG.TAMAYU);
    const tinsay = stage(TB_FLAG.TINSAY);
    const phase = (snap.progress?.stage ?? snap.stage ?? 0) >= TB_MAIN.ALL_BROTHERS ? 'reward'
        : lubufu < TB_LUBUFU.COMPLETE ? 'lubufu'
            : tiadeche < TB_TIADECHE.REQUEST_MANUAL ? 'tiadeche'
                : tamayu < TB_TAMAYU.COMPLETE ? 'tamayu'
                    : tinsay < TB_TINSAY.GIVEN_RUM ? 'rum'
                        : tinsay < TB_TINSAY.GIVEN_SANDWICH ? 'sandwich'
                            : tinsay < TB_TINSAY.COMPLETE ? 'bones' : 'manual';
    const spear = phase === 'tamayu' && !hasFlag(snap.progress, TB_FLAG.SPEAR);
    const potions = phase === 'tamayu' && !hasFlag(snap.progress, TB_FLAG.AGILITY);
    const poisoned = TB_SPEARS.some(s => held(s.kpId) > 0);
    const poison = held(TB_ID.KARAMBWAN_POISON_PASTE) > 0;
    const fish = held(TB_ID.RAW_KARAMBWAN) + held(TB_ID.POORLY_COOKED_KARAMBWAN) > 0;
    const fishing = spear && !poisoned && !poison && !fish;
    const bankedFish = [TB_ID.RAW_KARAMBWAN, TB_ID.POORLY_COOKED_KARAMBWAN, TB_ID.KARAMBWAN_POISON_PASTE].some(id => (snap.bankIds?.get(id) ?? 0) > 0);
    const tools: number[] = [];
    if ((phase === 'lubufu' && lubufu < TB_LUBUFU.GIVEN_KARAMBWANJI) || (phase === 'tiadeche' && tiadeche < TB_TIADECHE.CAUGHT && !held(TB_ID.VESSEL_LOADED) && !held(TB_ID.RAW_KARAMBWANJI)) || (fishing && !bankedFish && held(TB_ID.RAW_KARAMBWANJI) < KARAMBWAN_BAIT)
        || (phase === 'bones' && ![TB_ID.RAW_KARAMBWANJI, TB_ID.KARAMBWANJI_PASTE, TB_ID.PASTY_JOGRE_BONES, TB_ID.MARINATED_JOGRE_BONES].some(id => held(id)))) tools.push(TB_ID.NET);
    if (phase === 'rum' && !held(TB_ID.SLICED_BANANA) && !held(TB_ID.RUM_SLICED)) tools.push(TB_ID.KNIFE);
    if ((spear && !poisoned && !poison) || (phase === 'bones' && ![TB_ID.KARAMBWANJI_PASTE, TB_ID.PASTY_JOGRE_BONES, TB_ID.MARINATED_JOGRE_BONES].some(id => held(id)))) tools.push(TB_ID.PESTLE);
    if (phase === 'bones' && ![TB_ID.BURNT_JOGRE_BONES, TB_ID.PASTY_JOGRE_BONES, TB_ID.MARINATED_JOGRE_BONES].some(id => held(id))) tools.push(TB_ID.TINDERBOX);
    if (phase === 'sandwich' && !held(TB_ID.SANDWICH)) tools.push(TB_ID.SEAWEED);
    const caps = new Map<number, number>([[TB_ID.COINS, Infinity], ...tools.map(id => [id, 1] as [number, number])]);
    const keep = (ids: number[], qty = 1): void => { for (const id of ids) caps.set(id, qty); };
    if (tiadeche < TB_TIADECHE.COMPLETE) keep([TB_ID.VESSEL, TB_ID.VESSEL_LOADED, TB_ID.CRAFTING_MANUAL]);
    if (phase === 'lubufu') caps.set(TB_ID.RAW_KARAMBWANJI, Math.max(0, TB_LUBUFU.GIVEN_KARAMBWANJI - Math.max(lubufu, TB_LUBUFU.FETCH_KARAMBWANJI)));
    else if (phase === 'tiadeche' || phase === 'bones') caps.set(TB_ID.RAW_KARAMBWANJI, 1);
    else if (fishing) caps.set(TB_ID.RAW_KARAMBWANJI, KARAMBWAN_BAIT);
    if (tamayu < TB_TAMAYU.COMPLETE && !hasFlag(snap.progress, TB_FLAG.SPEAR)) {
        keep([TB_ID.RAW_KARAMBWAN], 2);
        keep([TB_ID.POORLY_COOKED_KARAMBWAN, TB_ID.KARAMBWAN_POISON_PASTE]);
        if (spear) {
            const selected = TB_SPEARS.find(s => held(s.kpId))?.kpId ?? TB_SPEARS.find(s => held(s.id))?.id;
            if (selected) keep([selected]);
        }
    }
    if (potions) {
        let remaining = 4;
        for (const potion of TB_POTIONS) {
            const qty = Math.min(held(potion.id), Math.ceil(remaining / potion.doses));
            if (qty > 0) caps.set(potion.id, qty);
            remaining = Math.max(0, remaining - qty * potion.doses);
        }
    }
    if (tinsay < TB_TINSAY.GIVEN_RUM) keep([TB_ID.BANANA, TB_ID.SLICED_BANANA, TB_ID.RUM, TB_ID.RUM_SLICED]);
    if (tinsay < TB_TINSAY.GIVEN_SANDWICH) keep([TB_ID.MONKEY_CORPSE, TB_ID.MONKEY_SKIN, TB_ID.SANDWICH]);
    if (tinsay < TB_TINSAY.COMPLETE) keep([TB_ID.JOGRE_BONES, TB_ID.BURNT_JOGRE_BONES, TB_ID.PASTY_JOGRE_BONES, TB_ID.MARINATED_JOGRE_BONES, TB_ID.KARAMBWANJI_PASTE]);
    const catchHeld = held(TB_ID.RAW_KARAMBWANJI);
    const deliverCatch = phase === 'lubufu' && lubufu >= TB_LUBUFU.FETCH_KARAMBWANJI && lubufu < TB_LUBUFU.GIVEN_KARAMBWANJI
        && catchHeld > 0 && (catchHeld >= TB_LUBUFU.GIVEN_KARAMBWANJI - lubufu || (snap.freeSlots ?? 28) <= 1);
    const compact = (phase === 'rum' && (held(TB_ID.RUM_SLICED) > 0 || (held(TB_ID.SLICED_BANANA) > 0 && held(TB_ID.RUM) > 0) || (held(TB_ID.BANANA) > 0 && held(TB_ID.KNIFE) > 0)))
        || (phase === 'sandwich' && (held(TB_ID.SANDWICH) > 0 || (held(TB_ID.MONKEY_SKIN) > 0 && held(TB_ID.SEAWEED) > 0)))
        || (phase === 'bones' && held(TB_ID.MARINATED_JOGRE_BONES) > 0)
        || (phase === 'tamayu' && tamayu >= TB_TAMAYU.WATCHED_CUTSCENE && (potions ? TB_POTIONS.some(p => held(p.id)) : poisoned));
    const holds = (...ids: number[]): boolean => ids.some(id => held(id) > 0);
    const spearOwned = TB_SPEARS.some(s => [s.id, s.kpId].some(id => holds(id) || (snap.bankIds?.get(id) ?? 0) > 0));
    const hunt: 'jogre' | 'monkey' | 'spear' | null = phase === 'bones' && !holds(TB_ID.JOGRE_BONES, TB_ID.BURNT_JOGRE_BONES, TB_ID.PASTY_JOGRE_BONES, TB_ID.MARINATED_JOGRE_BONES) ? 'jogre'
        : phase === 'sandwich' && tinsay === TB_TINSAY.FETCH_SANDWICH && !holds(TB_ID.MONKEY_CORPSE, TB_ID.MONKEY_SKIN, TB_ID.SANDWICH) ? 'monkey'
            : spear && poison && !spearOwned ? 'spear' : null;
    const minFree = deliverCatch || compact ? 0 : fishing && !bankedFish
        ? Math.max(1, KARAMBWAN_BAIT - catchHeld) + (held(TB_ID.VESSEL) || held(TB_ID.VESSEL_LOADED) ? 0 : 1) + 2
        : phase === 'rum' || phase === 'sandwich' || phase === 'bones' ? 2 : 1;
    return { phase, tools, caps, food: FOOD_TARGET, minFree, spear, potions, hunt, deliverCatch, compact };
}

export type { PackItem } from '../../engine/retainLoadout.js';

export function retainLoadout(snap: QuestSnapshot, inventory: PackItem[], configured: string | null) {
    const ids = unnotedCounts(inventory);
    const plan = loadout({ ...snap, invIds: ids });
    return retainGearAndFood(snap, inventory, ids, {
        caps: plan.caps, foods: new Set(foodFormsForQuest(configured)), foodLimit: plan.food, reserve: plan.minFree,
        excludeGear: id => TB_SPEARS.some(spear => spear.id === id || spear.kpId === id)
    });
}

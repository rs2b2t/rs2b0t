import { foodForms, foodHealAmount, shouldEatToUseFood } from '../../api/combat/food.js';
import { ArravConfig, type ArravGangSetting } from '../../api/ai/quests/defs/shieldofarrav/config.js';
import { HeroConfig } from '../../api/ai/quests/defs/heroquest/config.js';
import { LEGENDS_REWARD_OPTIONS, LegendsConfig, type LegendsReward } from '../../api/ai/quests/defs/legends/config.js';
import { DAERO_TRAINING_OPTIONS, MonkeyMadnessConfig } from '../../api/ai/quests/defs/monkeymadness/config.js';
import type { QuestSustain } from '../../api/ai/quests/engine/types.js';

export interface ResolvedSustainPolicy {
    foods: readonly string[];
}

interface SustainInventoryItem {
    name: string | null | undefined;
    actions(): readonly string[];
}

export interface SustainSelection<T extends SustainInventoryItem> {
    item: T;
    action: string;
}

// Tourist Trap can leave Baker's-stall Cakes in the pack even when general food
// is Lobster. Keep implicit eligibility narrow so edible quest items stay safe.
const OPPORTUNISTIC_FOODS = new Set(foodForms('Cake'));

/** Pick the explicit inventory operation that consumes a supported food/drink. */
export function resolveConsumeAction(actions: readonly string[]): string | null {
    for (const wanted of ['Eat', 'Drink']) {
        const action = actions.find(candidate => candidate.toLowerCase() === wanted.toLowerCase());
        if (action) return action;
    }
    return null;
}

// Why: a fitting heal wins across the pack before the low-HP safety floor is considered, so a large food in an earlier slot cannot veto a later Cake bite that fits.

/** Selects one eligible item and its consume operation. */
export function selectSustainConsumable<T extends SustainInventoryItem>(
    items: readonly T[],
    foods: readonly string[],
    hp: number,
    maxHp: number
): SustainSelection<T> | null {
    const allowed = new Set(foods.map(food => food.trim().toLowerCase()).filter(Boolean));
    const candidates: Array<SustainSelection<T> & { heal: number; policyFood: boolean }> = [];

    for (const item of items) {
        const name = item.name?.trim().toLowerCase() ?? '';
        const policyFood = allowed.has(name);
        if (!policyFood && !OPPORTUNISTIC_FOODS.has(name)) {
            continue;
        }
        const action = resolveConsumeAction(item.actions());
        if (!action) {
            continue;
        }
        candidates.push({ item, action, heal: foodHealAmount(name), policyFood });
    }

    candidates.sort((a, b) => b.heal - a.heal);
    const fitting = hp > 0 && maxHp > 0
        ? candidates.find(candidate => hp + candidate.heal <= maxHp)
        : undefined;
    const emergency = (candidate: { heal: number }): boolean =>
        shouldEatToUseFood({ hp, maxHp, heal: candidate.heal, foodCount: 1 });
    // The emergency floor belongs only to explicitly configured/quest food;
    // opportunistic Cakes are eligible solely when their full bite fits.
    const selected = fitting
        ?? candidates.find(candidate => candidate.policyFood && emergency(candidate));
    return selected ? { item: selected.item, action: selected.action } : null;
}

// Why: each food expands to every form it is eaten down through, so a bitten cake is still recognised as food.
// Why: the eat threshold is food-heal based (see food.ts, #465).

/** Merges the user's general food choice with the active quest's survival policy. */
export function resolveSustainPolicy(
    configuredFood: string | null,
    quest?: QuestSustain
): ResolvedSustainPolicy {
    const foods: string[] = [];
    const seen = new Set<string>();
    for (const candidate of [...(quest?.foods ?? []), configuredFood]) {
        const food = candidate?.trim();
        if (!food) {
            continue;
        }
        for (const form of foodForms(food)) {
            if (seen.has(form)) {
                continue;
            }
            seen.add(form);
            foods.push(form);
        }
    }
    return { foods };
}

/** The gang settings the panel offers, and the only values `resolveGang` accepts. */
export const ARRAV_GANG_OPTIONS: readonly ArravGangSetting[] = ['random', 'phoenix', 'blackarm'];

/** Push the panel settings onto the module config; an unknown gang falls back to random and the target is clamped. */
export function applyArravSettings(raw: { gang: string; partner: string; certs: number }): void {
    ArravConfig.gang = ARRAV_GANG_OPTIONS.find(g => g === raw.gang) ?? 'random';
    ArravConfig.partner = raw.partner.trim();
    ArravConfig.certTarget = Math.max(1, Math.floor(Number.isFinite(raw.certs) ? raw.certs : 2));
}

// Why: the gang is Shield of Arrav's, deliberately. Grip refuses a Black Arm attacker and Katrine
// refuses a Phoenix candlestick, so the branch a character walks is the gang it already joined.

/** Push the panel setting onto the Hero's Quest config. */
export function applyHeroSettings(raw: { partner: string }): void {
    HeroConfig.partner = raw.partner.trim();
}

// Why: an unknown skill falls back to Prayer rather than sending the run at a menu option Radimus does not offer, which would page the four menus round for ever.

/** Push the panel setting onto the Legends Quest config. */
export function applyLegendsSettings(raw: { reward: string }): void {
    LegendsConfig.reward = LEGENDS_REWARD_OPTIONS.find(s => s === raw.reward) as LegendsReward ?? 'Prayer';
}

/** Push the panel setting onto the Monkey Madness config; an unknown training is left with Daero. */
export function applyMonkeyMadnessSettings(raw: { training: string }): void {
    MonkeyMadnessConfig.training = DAERO_TRAINING_OPTIONS.find(s => s === raw.training) ?? 'Leave it';
}

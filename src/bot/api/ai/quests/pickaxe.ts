import tiers from '../../acquisition/pickaxes.json';
import { Bank } from '../../bank/Bank.js';
import { Equipment } from '../../equipment/Equipment.js';
import { Inventory } from '../../inventory/Inventory.js';
import { Skills } from '../../skills/Skills.js';
import type { QuestSnapshot } from './engine/types.js';

export const questPickaxes = tiers;

type Pickaxe = typeof tiers[number];
type Options = { mining?: number; wield?: boolean; carriedOnly?: boolean };

function choose(mining: number, attack: number, carried: (p: Pickaxe) => boolean, banked: (p: Pickaxe) => boolean) {
    for (const p of tiers) {
        if (p.level > mining || p.attackLevel > attack) continue;
        if (carried(p)) return { ...p, carried: true };
        if (banked(p)) return { ...p, carried: false };
    }
    return null;
}

export function questPickaxe(snap: QuestSnapshot, options: Options = {}) {
    return choose(Math.max(1, options.mining ?? snap.mining ?? Skills.effective('mining')),
        options.wield ? Math.max(1, snap.attack ?? Skills.level('attack')) : Infinity,
        p => ((snap.invIds ? snap.invIds.get(p.id) : snap.inv.get(p.name.toLowerCase())) ?? 0) > 0 ||
            (snap.wornIds?.has(p.id) ?? snap.worn.has(p.name.toLowerCase())),
        p => !options.carriedOnly && !!snap.bankKnown && ((snap.bankIds ? snap.bankIds.get(p.id) : snap.bank?.get(p.name.toLowerCase())) ?? 0) > 0);
}

export function liveQuestPickaxe(options: Options = {}) {
    return choose(Math.max(1, Skills.effective('mining')), options.wield ? Math.max(1, Skills.level('attack')) : Infinity,
        p => Inventory.countById(p.id) > 0 || Equipment.contains(p.name),
        p => !options.carriedOnly && Bank.ready() && Bank.countById(p.id) > 0);
}

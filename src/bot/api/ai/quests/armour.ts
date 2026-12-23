import { selectRuneLegs } from '../../../data/runeLegs.js';
import { ITEM_BONUS_DB } from '../../../data/itembonusdb.js';
import { ITEMS_BY_OBJ } from '../../../data/itemIndex.js';
import { ITEM_DB } from '../../../data/itemdb.js';
import { Skills } from '../../skills/Skills.js';
import type { QuestSnapshot } from './engine/types.js';
import { questDone } from './weapons.js';

const TIERS = [
    ['Rune', 40], ['Adamant', 30], ['Mithril', 20], ['Black', 10],
    ['Steel', 5], ['Iron', 1], ['Bronze', 1]
] as const;

const SHAPES = {
    torso: ['chainbody', 'platebody'],
    legs: ['platelegs', 'plateskirt'],
    hat: ['full helm', 'med helm'],
    lefthand: ['kiteshield', 'sq shield']
} as const;

export type ArmourSlot = keyof typeof SHAPES;

const METAL_ARMOUR = TIERS.flatMap(([tier, defence]) =>
    Object.values(SHAPES).flatMap(shapes => shapes.flatMap(shape => {
        const item = ITEMS_BY_OBJ.get(`${tier.toLowerCase()}_${shape.replace(' ', '_')}`);
        return item ? [{ ...item, defence, ranged: 0 }] : [];
    })));

const RANGED_ARMOUR = [
    ['studded_body', 20, 20], ['hardleather_body', 10, 0], ['leather_armour', 0, 1],
    ['studded_chaps', 0, 20], ['leather_chaps', 0, 1], ['coif', 0, 20], ['leather_cowl', 0, 1]
] as const;

export const QUEST_ARMOUR = [...METAL_ARMOUR, ...RANGED_ARMOUR.flatMap(([obj, defence, ranged]) => {
    const item = ITEMS_BY_OBJ.get(obj);
    return item ? [{ id: item.id, name: item.name, slot: item.slot, defence, ranged }] : [];
})];

export function armourWorn(snap: QuestSnapshot, item: { readonly id: number; readonly name: string }): boolean {
    return Boolean(snap.wornIds?.has(item.id) || snap.worn.has(item.name.toLowerCase()));
}

export function armourHeld(snap: QuestSnapshot, item: { readonly id: number; readonly name: string }): boolean {
    return (snap.invIds?.get(item.id) ?? snap.inv.get(item.name.toLowerCase()) ?? 0) > 0;
}

export function questRuneLegs(snap: QuestSnapshot, preferred: string) {
    return selectRuneLegs(preferred, item => {
        if (armourWorn(snap, item)) return 3;
        if (armourHeld(snap, item)) return 2;
        const banked = snap.bankIds?.get(item.id) ?? snap.bank?.get(item.name.toLowerCase()) ?? 0;
        return snap.bankKnown && banked > 0 ? 1 : 0;
    });
}

export function armourChoice(snap: QuestSnapshot, slot: ArmourSlot | 'front') {
    const equipped = ITEM_DB.find(item => item.slot === slot && armourWorn(snap, item));
    if (equipped) {
        return equipped;
    }
    const defence = Skills.level('defence');
    const ranged = snap.ranged ?? Skills.level('ranged');
    const usable = QUEST_ARMOUR.filter(item => item.slot === slot && item.defence <= defence
        && item.ranged <= ranged
        && (item.name !== 'Rune platebody' || questDone('Dragon Slayer')));
    return usable.find(item => armourHeld(snap, item))
        ?? (snap.bankKnown ? usable.find(item =>
            (snap.bankIds?.get(item.id) ?? snap.bank?.get(item.name.toLowerCase()) ?? 0) > 0) : undefined)
        ?? null;
}

function protection(id: number): number {
    const bonus = ITEM_BONUS_DB[id];
    return bonus ? bonus.stabDefence + bonus.slashDefence + bonus.crushDefence : 0;
}

const MELEE_PIECES = ITEM_DB.flatMap(item => {
    if (item.obj === 'antidragonbreathshield') return [{ ...item, defence: 1, quest: undefined }];
    const base = METAL_ARMOUR.find(piece => item.obj === piece.obj || item.obj.startsWith(piece.obj + '_'));
    const dragon = ['dragon_chainbody', 'dragon_platelegs', 'dragon_med_helm', 'dragon_sq_shield'].includes(item.obj);
    if (!item.slot || (!base && !dragon)) return [];
    const quest = base?.obj === 'rune_platebody' ? 'Dragon Slayer' : item.obj === 'dragon_sq_shield' ? 'Legends Quest' : undefined;
    return [{ ...item, defence: base?.defence ?? 60, quest }];
});

export function rankedMeleeArmour(defence: number, completed: (quest: string) => boolean) {
    return MELEE_PIECES.filter(item => item.defence <= defence && (!item.quest || completed(item.quest)))
        .sort((a, b) => protection(b.id) - protection(a.id));
}

export function meleeArmourChoice(snap: QuestSnapshot, slot: ArmourSlot) {
    const defence = snap.defence ?? Skills.level('defence');
    let best = ITEM_DB.find(item => item.slot === slot && armourWorn(snap, item));
    let score = best ? protection(best.id) : -1;
    let priority = best ? 3 : 0;
    for (const item of MELEE_PIECES) {
        if (item.slot !== slot || item.defence > defence) continue;
        const carried = armourHeld(snap, item);
        const banked = snap.bankKnown && (snap.bankIds?.get(item.id) ?? snap.bank?.get(item.name.toLowerCase()) ?? 0) > 0;
        if (!carried && !banked) continue;
        const value = protection(item.id);
        const location = carried ? 2 : 1;
        if (value < score || (value === score && location <= priority) || (item.quest && !questDone(item.quest))) continue;
        best = item;
        score = value;
        priority = location;
    }
    return best ?? null;
}

export const MELEE_ARMOUR_IDS = MELEE_PIECES.map(item => item.id);

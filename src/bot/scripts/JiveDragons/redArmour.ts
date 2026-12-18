import { ITEM_DB } from '../../data/itemdb.js';

type RedArmourSlot = 'hat' | 'torso' | 'legs';

export interface RedArmourGroup {
    slot: RedArmourSlot;
    candidates: readonly { id: number; name: string; plain: boolean }[];
}

const slots = [
    { slot: 'hat', shapes: [['full_helm'], ['med_helm']] },
    { slot: 'torso', shapes: [['platebody'], ['chainbody']] },
    { slot: 'legs', shapes: [['platelegs', 'plateskirt']] }
] as const;

const tiers = [{ metal: 'rune', level: 40 }, { metal: 'adamant', level: 30 }];

const armour = slots.map(({ slot, shapes }) => ({
    slot,
    pieces: tiers.flatMap(({ metal, level }) => shapes.flatMap(group => {
        const bases = group.map(shape => metal + '_' + shape);
        const plain = ITEM_DB.filter(item => bases.includes(item.obj));
        const variants = ITEM_DB.filter(item => bases.some(base => item.obj.startsWith(base + '_')));
        const needsQuest = bases.includes('rune_platebody');
        return [...plain, ...variants].map(({ id, name, obj }) => ({ id, name, level, needsQuest, plain: bases.includes(obj) }));
    }))
}));

const slotById = new Map(armour.flatMap(({ slot, pieces }) => pieces.map(({ id }) => [id, slot] as const)));
const runePlatebodies = new Set(armour.flatMap(({ pieces }) => pieces.filter(piece => piece.needsQuest).map(piece => piece.id)));

export function requiresDragonSlayer(id: number): boolean {
    return runePlatebodies.has(id);
}

export function redArmourGroups(defence: number, dragonSlayerDone: boolean): RedArmourGroup[] {
    return armour.map(({ slot, pieces }) => ({
        slot,
        candidates: pieces.filter(item => defence >= item.level && (!item.needsQuest || dragonSlayerDone))
    }));
}

export function redArmourGroupFor(id: number): RedArmourSlot | undefined {
    return slotById.get(id);
}

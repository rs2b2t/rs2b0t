// docs/reference/quest-same-area.md
import { PC_ITEM } from '../defs/plaguecity/areas.js';
import { PA_ITEM } from '../defs/princeali/areas.js';
import { questPickaxes } from '../pickaxe.js';

export interface AreaQuest {
    /** The most pack slots the quest fills at once, coins and food aside. */
    slots: number;
    /** What the module itself looks for in the bank on the way, drawn with the first bank visit instead. */
    kit?: readonly string[];
    /** Quest items neither the record nor the module's tools name, so another quest's deposit leaves them in the pack. */
    items?: readonly string[];
    /** Set for a quest that empties the pack and takes everything off at the bank, so it has to see what the others left in there. */
    bare?: true;
}

const PRAYER_POTIONS = ['Prayer potion(4)', 'Prayer potion(3)', 'Prayer potion(2)', 'Prayer potion(1)'];

/** Every quest a group may name. */
export const AREA_QUESTS: Readonly<Record<string, AreaQuest>> = {
    cook: { slots: 4 },
    sheep: { slots: 21 },
    runemysteries: { slots: 1 },
    priest: { slots: 1 },
    hetty: { slots: 5 },
    haunted: { slots: 7, kit: ['Spade'] },
    vampire: { slots: 4, kit: ['Beer'] },
    romeojuliet: { slots: 1, items: ['Message', 'Cadava potion'] },
    fluffs: { slots: 3 },
    // Why: Traiborn's 25 bones fill the pack, so in practice this one runs when the others of its group are done.
    demon: { slots: 26 },
    hunt: { slots: 12 },
    gobdip: { slots: 10 },
    druid: { slots: 4 },
    ball: { slots: 11, items: PRAYER_POTIONS },
    blackknight: { slots: 3 },
    prince: { slots: 20, items: [...Object.values(PA_ITEM), ...questPickaxes].map(item => item.name) },
    sheepherder: { slots: 5 },
    drunkmonk: { slots: 3, kit: ['Jug', 'Logs'] },
    hazeelcult: { slots: 1 },
    cog: { slots: 3, kit: ['Bucket'] },
    tree: { slots: 8 },
    // Why: Glarial's tomb turns away anyone who carries a weapon or armour, so an axe of another quest must not stay hidden from this one.
    waterfall: { slots: 8, bare: true },
    elena: { slots: 11, items: Object.values(PC_ITEM).map(item => item.name) },
    arena: { slots: 8, items: PRAYER_POTIONS }
};

/** Quests worked at the same time, in the order their things go into the pack while there is room. */
export interface AreaGroup {
    /** The persisted setting value. */
    id: string;
    quests: readonly string[];
}

// Why: a combination is listed only once an account has finished all of it in one interleaved go; how near the quests look on the map proves nothing about their kits.
export const AREA_GROUPS: readonly AreaGroup[] = [
    { id: 'lumbridge', quests: ['runemysteries', 'priest', 'cook', 'sheep'] },
    { id: 'lumbridge-draynor', quests: ['haunted', 'vampire', 'runemysteries', 'priest', 'cook', 'hetty', 'sheep'] },
    { id: 'lumbridge-draynor-varrock', quests: ['haunted', 'vampire', 'runemysteries', 'priest', 'cook', 'hetty', 'romeojuliet', 'sheep'] },
    { id: 'lumbridge-varrock', quests: ['runemysteries', 'priest', 'cook', 'sheep', 'hetty', 'fluffs'] },
    { id: 'varrock', quests: ['runemysteries', 'romeojuliet', 'fluffs', 'vampire', 'demon'] },
    { id: 'varrock-falador', quests: ['runemysteries', 'fluffs', 'vampire', 'hunt', 'demon'] },
    { id: 'varrock-karamja', quests: ['runemysteries', 'romeojuliet', 'fluffs', 'vampire', 'hunt'] },
    { id: 'varrock-alkharid', quests: ['fluffs', 'gobdip', 'hunt', 'prince'] },
    { id: 'falador', quests: ['druid', 'blackknight', 'gobdip', 'ball'] },
    { id: 'ardougne', quests: ['sheepherder', 'drunkmonk', 'hazeelcult'] },
    { id: 'ardougne-south', quests: ['cog', 'tree'] },
    { id: 'ardougne-khazard', quests: ['elena', 'arena'] },
    { id: 'ardougne-waterfall', quests: ['arena', 'tree', 'waterfall'] }
];

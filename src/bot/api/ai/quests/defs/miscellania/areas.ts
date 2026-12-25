import Tile from '../../../../../geometry/Tile.js';
import type { WorldTile } from '../../../../../adapter/ClientAdapter.js';

export const MISC_ID = {
    COINS: 995,
    IRON_BAR: 2351,
    AWFUL_ANTHEM: 3894,
    GOOD_ANTHEM: 3895,
    TREATY: 3896,
    NIB: 3897,
    PEN: 3898,
    /** `flowers_waterfall_quest_mixed`, the flower girl's posy. */
    POSY: 2472,
    GOLD_BAR: 2357,
    RING_MOULD: 1592,
    GOLD_RING: 1635
} as const;

export const MISC_NAME = {
    COINS: 'Coins',
    IRON_BAR: 'Iron bar',
    TREATY: 'Treaty',
    NIB: 'Giant nib',
    PEN: 'Giant pen',
    POSY: 'Flowers',
    GOLD_BAR: 'Gold bar',
    RING_MOULD: 'Ring mould',
    GOLD_RING: 'Gold ring',
    SHORTBOW: 'Shortbow'
} as const;

/** Every log `opheldu,misc_giant_nib` turns into the pen: normal, oak, willow, maple, yew, magic, achey. */
export const LOG_IDS: readonly number[] = [1511, 1521, 1519, 1517, 1515, 1513, 2862];

/** The 12 bows Princess Astrid takes as the second gift, plain shortbow first. */
export const BOW_IDS: readonly number[] = [841, 839, 843, 845, 849, 847, 853, 851, 857, 855, 861, 859];

/** The cakes Prince Brand takes as the second gift. */
export const CAKE_IDS: readonly number[] = [1891, 1897, 1893, 1899, 1895, 1901];

/** Rings Astrid accepts: gold, sapphire, emerald, ruby, diamond and the ring of life. */
export const RINGS_ASTRID: readonly number[] = [1635, 1637, 1639, 1641, 1643, 2570];
/** Brand also takes a dragonstone ring and a ring of recoil. */
export const RINGS_BRAND: readonly number[] = [...RINGS_ASTRID, 1645, 2572];

/** Transmitted varps; the varbits are content `quest_misc.varbit`. */
export const MISC_VARP = {
    QUEST: 359,
    /** approval bits 18-24, affection bits 25-31 */
    BITS_1: 361,
    /** granted audience bit 30 */
    BITS_2: 362,
    /** courting talk, gift and emote flags, bits 16-28 */
    BITS_3: 363
} as const;

/** Bits of `misc_varbit_3`: the 3 talks of each courting stage, the 2 gifts and the 2 emotes. */
export const COURT_BIT = {
    TALKS: [[16, 17, 18], [19, 20, 21], [22, 23, 24]] as const,
    S1_GIVE: 25,
    S2_GIVE: 26,
    S1_EMOTE: 27,
    S3_EMOTE: 28
} as const;

/** `controls:com_18`, `controls:com_24` and `controls:com_45`. */
export const EMOTE = { DANCE: 166, CLAP: 172, BLOW_KISS: 11100 } as const;

/** `MISC_APPROVAL_75_PERCENT`: the king hands over the regency at this approval. */
export const APPROVAL_REGENT = 96;
/** Posies go a little past the gate: each buys a point only half the time, and Ghrim rounds the percentage. */
export const APPROVAL_TARGET = 98;
/** `MISC_APPROVAL_25_PERCENT`, set by the king's offer. */
export const APPROVAL_START = 32;
export const AFFECTION_DONE = 40;
/** The ring is only taken above `misc_affection_s3_step3`, with every stage-3 talk and the kiss done. */
export const AFFECTION_RING = 34;
export const POSY_PRICE = 15;
/** Enough posies for the approval from the start, with slack for the ones that buy nothing. */
export const KIT_COINS = (APPROVAL_TARGET - APPROVAL_START + 10) * POSY_PRICE;

export const MISC_TILE = {
    KING: new Tile(2501, 3859, 1),
    GHRIM: new Tile(2499, 3857, 1),
    BRAND: new Tile(2502, 3852, 1),
    ASTRID: new Tile(2502, 3868, 1),
    GUARD: new Tile(2505, 3856, 1),
    SIGRID: new Tile(2612, 3877, 1),
    DERRIK: new Tile(2551, 3897, 0),
    FLOWER_GIRL: new Tile(2514, 3866, 0),
    /** Where the longship puts the account down on Etceteria. */
    DOCK: new Tile(2580, 3845, 0),
    ISLAND_SAILOR: new Tile(2581, 3847, 0),
    RELLEKKA_SAILOR: new Tile(2629, 3693, 0),
    /** Inside each royal's emote zone (`misc_quest_handle_emote`), which only counts with the royal within 10. */
    BRAND_ROOM: new Tile(2500, 3852, 1),
    ASTRID_ROOM: new Tile(2500, 3868, 1),
    /** East Ardougne, for the gold ring. */
    FURNACE: new Tile(2601, 3309, 0),
    /** Hickton's Archery Emporium in Catherby. */
    HICKTON: new Tile(2822, 3442, 0)
} as const;

// Why: the island has no stair edges in the baked graph, so the castle stairs are climbed by hand; these are their ground-floor tiles.

/** Miscellania castle's two spiral staircases and Etceteria's one. */
export const STAIRS: readonly Tile[] = [new Tile(2505, 3848, 0), new Tile(2505, 3871, 0), new Tile(2613, 3867, 0)];

/** Miscellania and Etceteria, both islands. */
export function onIsland(t: WorldTile | null | undefined): boolean {
    return !!t && t.x >= 2496 && t.x <= 2623 && t.z >= 3840 && t.z <= 3903;
}

/** Inside a royal's emote zone on the first floor. */
export function inRoyalRoom(t: WorldTile | null | undefined, female: boolean): boolean {
    if (!t || t.level !== 1) {
        return false;
    }
    if (female) {
        return (t.x >= 2498 && t.x <= 2502 && t.z >= 3849 && t.z <= 3854) || (t.x >= 2503 && t.x <= 2504 && t.z >= 3851 && t.z <= 3854);
    }
    return (t.x >= 2498 && t.x <= 2502 && t.z >= 3866 && t.z <= 3871) || (t.x >= 2503 && t.x <= 2504 && t.z >= 3866 && t.z <= 3869);
}

// Why: `@multi4miscrand` shuffles the 3 answers with a nonsense line always 4th, so each talk is driven by the one right answer's text.

/** The one answer that raises affection, by royal, courting stage and talk. */
const ANSWERS: Record<'astrid' | 'brand', readonly (readonly string[])[]> = {
    astrid: [
        ['Archery is a noble art!', 'Hahahaha!', "He's been very helpful."],
        ["I'm quite fond of it myself.", 'That sounds like a good idea.', 'What happened next?'],
        ['And what a great bard he makes!', "I suppose you don't have much opportunity to.", "It's a lovely little country."]
    ],
    brand: [
        ['Be still, my heart.', "They don't understand your poetry as I do.", 'You will be the greatest bard!'],
        ['A much nobler pursuit, to be sure.', 'How inspiring!', 'How poetic.'],
        ["That was lovely. I'm touched!", "I wouldn't presume to have the skill...", "I'm glad to hear it."]
    ]
};

export function courtingAnswer(female: boolean, stage: number, talk: number): string {
    return ANSWERS[female ? 'brand' : 'astrid'][stage - 1]![talk - 1]!;
}

export function royalName(female: boolean): string {
    return female ? 'Prince Brand' : 'Princess Astrid';
}

export function royalTile(female: boolean): Tile {
    return female ? MISC_TILE.BRAND : MISC_TILE.ASTRID;
}

export function royalRoom(female: boolean): Tile {
    return female ? MISC_TILE.BRAND_ROOM : MISC_TILE.ASTRID_ROOM;
}

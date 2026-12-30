/** One journal position: the stage alone, or the stage with the sub-progress flags that change its decisions. */
export type StageCase = number | readonly [number, ...string[]];

const range = (from: number, to: number, step = 1): number[] =>
    Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

const VOTES = ['bard', 'hunter', 'warrior', 'merchant', 'navigator', 'reveller', 'seer'];
const FLOWER_TRADE = ['olaf', 'yrsa', 'chief', 'sigli', 'skul', 'fisherman', 'swensen', 'seer', 'thorvald', 'manni', 'thora'];

// Why: a new quest needs one line here, and the suite fails until that line exists.

/** Every registered quest's journal stages while it is underway; an empty list is a quest whose module reads no stage. */
export const QUEST_STAGES: Readonly<Record<string, readonly StageCase[]>> = {
    cook: [],
    squire: range(1, 6),
    demon: [],
    runemysteries: range(1, 5),
    doric: [10],
    priest: [],
    gobdip: range(1, 5),
    haunted: [1, 2],
    imp: [],
    hunt: range(1, 3),
    prince: [10, 20, 30, 40, 50, 100],
    romeojuliet: range(10, 60, 10),
    sheep: [],
    blackarmgang: [...range(1, 4), 8, [8, 'report-held'], 9, [9, 'own-half-only'], [9, 'certificate'], 21, 22, [22, 'key-held'], 23, [23, 'own-half-only']],
    vampire: [1, 2],
    hetty: [],
    blackknight: range(1, 3),
    itwatchtower: [...range(1, 11), ...['og', 'grew', 'toban'].map(chief => [2, `spoken-${chief}`, `helped-${chief}`] as const),
        [4, 'market-paid'], [5, 'learning-skavid'], [6, 'learned-ig', 'learned-ar'], [7, 'learned-nod', 'learned-ig', 'learned-ar', 'learned-cur'],
        [11, 'shamans-left:3']],
    arena: [1, 2, 3, 5, 6, ...range(8, 13)],
    arthur: range(1, 7),
    ball: [1, 2, 3, 5, 6],
    biohazard: [...range(1, 7), 10, 12, 14, 15],
    chompybird: range(5, 60, 5),
    cog: [1, 5, ...['red', 'blue', 'black', 'white'].map(colour => [1, `placed-${colour}`] as const)],
    crest: range(1, 10),
    death: [10, 20, 30, 40, 50, 55, 60, 70, [30, 'saba'], [30, 'tenzing'], [40, 'smithy'], [50, 'entrancecert'], [50, 'given_cert'],
        [55, 'supplies'], [60, 'got_map'], [70, 'scouted']],
    desertrescue: [1, ...range(3, 19), 27],
    dragon: [1, 2, 3, 7, 8, 9, [2, 'asked-oracle'], [2, 'has-shield'], [2, 'needs-briefing'], [3, 'ship-repaired'], [8, 'secret-passage']],
    druid: range(1, 3),
    druidspirit: [...range(5, 105, 5), [35, 'nature'], [35, 'nature', 'spirit']],
    eadgar: [10, 15, 20, 25, 30, 50, 60, 70, 80, 85, 86, 87, 90, 100, [30, 'need-chickens:3', 'need-grain:6'], [30, 'need-logs'], [60, 'need-clothes'],
        [70, 'potion-made'], [90, 'have-goutweed'], [10, 'eadgar-freed']],
    elemental_workshop: [1, 2, 3, [3, 'water-flowing'], [3, 'water-flowing', 'bellows-fixed'], [3, 'water-flowing', 'bellows-fixed', 'furnace-lit'],
        [3, 'water-flowing', 'bellows-fixed', 'furnace-lit', 'made-bar']],
    elena: [1, 2, 3, 7, 8, 9, 10, ...range(20, 28)],
    fishingcompo: range(1, 4),
    fluffs: range(1, 5),
    grail: [2, 3, 4, 7, 8, 9],
    grandtree: range(10, 150, 10),
    hazeelcult: [2, 3, 4, 6, 7],
    hero: range(1, 13),
    horror: [...range(1, 5), [1, 'bridge'], [1, 'bridge', 'key'], [3, 'bridge', 'glass'], [3, 'bridge', 'glass', 'tar'], [3, 'bridge', 'glass', 'tar', 'light']],
    ikov: [10, 30, 40, 50, 60, 70],
    itexam: [...range(1, 8), [3, 'green-answered'], [3, 'green-answered', 'orange-answered'], [4, 'exam-ready']],
    itgronigen: range(1, 6),
    junglepotion: range(1, 11),
    legends: [...range(1, 8), ...range(10, 20), 22, 25, 30, 32, ...range(35, 70, 5), [15, 'crystals-placed:2']],
    mcannon: [...range(1, 6), 8, 9, 10, [1, 'railings-done'], [2, 'has-remains']],
    drunkmonk: [10, 20, 30, 40, 50, 70],
    mortton: [5, 10, 15, 20, 25, 30, 35, 40, 45, 47, 50, 55, 60, 65, 70, 75, 80, [55, 'repaired'], [60, 'repaired', 'sanctity']],
    murder: [1],
    priestperil: [],
    regicide: [...range(1, 14), [7, 'pendant'], [10, 'chemist']],
    scorpcatcher: range(1, 3),
    seaslug: range(1, 11),
    sheepherder: [1, 2, [2, 'burnt-1'], [2, 'burnt-1', 'burnt-2'], [2, 'burnt-1', 'burnt-2', 'burnt-3'], [2, 'burnt-1', 'burnt-2', 'burnt-3', 'burnt-4']],
    tbwt: [...range(1, 5), [2, 'lubufu:1', 'tamayu:1', 'tiadeche:1', 'tinsay:1'], [2, 'agility', 'spear', 'tamayu:3'], [2, 'tinsay:3']],
    totem: range(1, 4),
    tree: range(1, 8),
    troll: [10, 20, 30, 40, [20, 'boots'], [30, 'boots', 'entered-stronghold'], [30, 'boots', 'entered-stronghold', 'has-prison-key'], [40, 'freed-eadgar']],
    upass: [...range(1, 9), [3, 'started', 'arrowParts'], [6, 'randasDiary', 'wellInscription', 'koftikInsane'],
        [7, 'ashesOnDoll', 'bloodOnDoll'], [7, 'ashesOnDoll', 'bloodOnDoll', 'shadowOnDoll', 'doveOnDoll'], [7, 'dollComplete']],
    viking: [0, ...VOTES.map(vote => [0, `${vote}-started`] as const), ...FLOWER_TRADE.map(npc => [0, 'merchant-started', `merchant-at:${npc}`] as const),
        ...VOTES.map((_, i): StageCase => [i + 1, ...VOTES.slice(0, i + 1).map(vote => `${vote}-done`)])],
    waterfall: [...range(1, 6), 8],
    zanaris: range(1, 5),
    zombiequeen: [1, 3, 4, 5, 6, 7, 10, 12, [4, 'read-crumpled'], [4, 'read-crumpled', 'read-tattered'], [6, 'found-door'], [7, 'bones-placed:2'],
        [10, 'pommel-taken'], [12, 'naza:1']]
};

/** The stage a module reads before its quest starts, where that is not 0. */
export const START_STAGE: Readonly<Record<string, number>> = { viking: -1 };

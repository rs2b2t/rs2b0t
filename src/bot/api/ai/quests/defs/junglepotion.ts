import { customStep, journalStep, waitStep } from '../engine/questSteps.js';
import { Modals } from '../../../ui/widgets/Modals.js';
import { normalizeJournal as normalize } from '../journalText.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import Tile from '../../../../geometry/Tile.js';
import { Traversal } from '../../../walking/Traversal.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { questRecord } from '../data/quests.js';
import { ARDRIGAL, SNAKE_WEED, type JungleHerb } from '../data/jungleHerbs.js';
import type { QuestModule, QuestProgress, QuestSnapshot, QuestStep } from '../engine/types.js';
import { talkStrict } from '../exec/primitives.js';
import { heldId, promptLoc, settleScene } from '../exec/prompts.js';
import { QuestFood } from '../food.js';
import { COIN_FLOAT, floatWithdraw } from '../engine/provisioning.js';

export const JUNGLE_POTION_QUEST = 'Jungle Potion';

export const TRUFITUS = new Tile(2809, 3086, 0);

const ARDOUGNE_BANK = new Tile(2616, 3332, 0);

/** Trufitus wants each herb picked fresh and cleaned, so both ids matter. */
interface JunglePotionHerb extends JungleHerb {
    key: string;
    op: string;
    at: Tile;
    underground?: boolean;
}

export const JUNGLE_HERBS: readonly JunglePotionHerb[] = [
    {
        key: 'snake weed', name: SNAKE_WEED.name, id: SNAKE_WEED.id, unidId: SNAKE_WEED.unidId,
        loc: SNAKE_WEED.loc, op: 'Search',
        at: new Tile(2760, 3014, 0), stand: Tile.from(SNAKE_WEED.stand)
    },
    {
        key: 'ardrigal', name: ARDRIGAL.name, id: ARDRIGAL.id, unidId: ARDRIGAL.unidId,
        loc: ARDRIGAL.loc, op: 'Search',
        // The palm is 2x2 over (2870-2871, 3115-3116); only its west side is open.
        at: new Tile(2870, 3115, 0), stand: Tile.from(ARDRIGAL.stand)
    },
    {
        key: 'sito foil', name: 'Sito foil', id: 1530, unidId: 1529,
        loc: 'Scorched earth', op: 'Search',
        at: new Tile(2784, 3067, 0), stand: new Tile(2785, 3068, 0)
    },
    {
        key: 'volencia moss', name: 'Volencia moss', id: 1532, unidId: 1531,
        loc: 'Rock', op: 'Search',
        at: new Tile(2850, 3035, 0), stand: new Tile(2851, 3034, 0)
    },
    {
        key: 'rogues purse', name: 'Rogues purse', id: 1534, unidId: 1533,
        loc: 'Fungus covered Cavern wall', op: 'Search',
        at: new Tile(2850, 9476, 0), stand: new Tile(2850, 9477, 0),
        underground: true
    }
];

// The cave mouth is 2x2 over (2824-2825, 3118-3119), so the stand is its west neighbour.
export const POTHOLE_ENTRANCE = { loc: 'Rocks', op: 'Search', stand: new Tile(2823, 3119, 0) };
const POTHOLE_EXIT = { loc: 'Hand holds', op: 'Climb', stand: new Tile(2830, 9521, 0) };

const START_DIALOGUE = [
    "It's a nice village, where is everyone?",
    'Me? How can I help?',
    'It sounds like just the challenge for me.'
];

const HAND_IN_DIALOGUE = ['Of course!'];

export function inCaves(tile: QuestSnapshot['tile']): boolean {
    return tile !== null && tile !== undefined && tile.level === 0 && (tile.x >> 6) === 44 && (tile.z >> 6) === 148;
}

// Why: `get_*` means Trufitus has named the herb and `found_*` means it's picked, the only state he accepts it in.

// Journal stages, in the order the engine walks them.
export const JP_STAGE = {
    NOT_STARTED: 0,
    GET_SNAKE_WEED: 1,
    FOUND_SNAKE_WEED: 2,
    GET_ARDRIGAL: 3,
    FOUND_ARDRIGAL: 4,
    GET_SITO_FOIL: 5,
    FOUND_SITO_FOIL: 6,
    GET_VOLENCIA_MOSS: 7,
    FOUND_VOLENCIA_MOSS: 8,
    GET_ROGUES_PURSE: 9,
    FOUND_ROGUES_PURSE: 10,
    FOUND_ALL_HERBS: 11,
    COMPLETE: 12
} as const;

/** Herb index by stage: both the `get_` and `found_` stage point at the same herb. */
export function herbForStage(stage: number): JunglePotionHerb | null {
    if (stage < JP_STAGE.GET_SNAKE_WEED || stage > JP_STAGE.FOUND_ROGUES_PURSE) {
        return null;
    }
    return JUNGLE_HERBS[Math.floor((stage - 1) / 2)] ?? null;
}

/** The journal names the herb it wants and, once picked, says so in the past tense, which separates every `get_`/`found_` stage without a varp. */
export function parseJungleJournal(lines: readonly string[] | string): QuestProgress | undefined {
    const text = normalize(lines);
    if (text.includes('quest complete!')) {
        return { stage: JP_STAGE.COMPLETE, flags: new Set() };
    }
    if (text.includes('i can start this quest')) {
        return { stage: JP_STAGE.NOT_STARTED, flags: new Set() };
    }
    if (text.includes('trufitus needs to commune with the gods')) {
        return { stage: JP_STAGE.FOUND_ALL_HERBS, flags: new Set() };
    }
    // Newest first: the "picked" line only ever appears alongside its own "need to give".
    const asked: [string, number, number][] = [
        ['rogues purse', JP_STAGE.GET_ROGUES_PURSE, JP_STAGE.FOUND_ROGUES_PURSE],
        ['volencia moss', JP_STAGE.GET_VOLENCIA_MOSS, JP_STAGE.FOUND_VOLENCIA_MOSS],
        ['sito foil', JP_STAGE.GET_SITO_FOIL, JP_STAGE.FOUND_SITO_FOIL],
        ['ardrigal', JP_STAGE.GET_ARDRIGAL, JP_STAGE.FOUND_ARDRIGAL],
        ['snakeweed', JP_STAGE.GET_SNAKE_WEED, JP_STAGE.FOUND_SNAKE_WEED]
    ];
    for (const [herb, getStage, foundStage] of asked) {
        if (text.includes(`i need to give the ${herb}`) || text.includes(`i picked some fresh ${herb}`)) {
            return { stage: foundStage, flags: new Set() };
        }
        if (text.includes(`i need to pick some fresh ${herb}`)) {
            return { stage: getStage, flags: new Set() };
        }
    }
    // Rogues purse renders singular in the "give" line only.
    if (text.includes('i need to give the rogue purse')) {
        return { stage: JP_STAGE.FOUND_ROGUES_PURSE, flags: new Set() };
    }
    return undefined;
}

export async function readJungleProgress(): Promise<QuestProgress | undefined> {
    const status = Quests.status(JUNGLE_POTION_QUEST);
    if (status === 'complete') return { stage: JP_STAGE.COMPLETE, flags: new Set() };
    if (status === 'notStarted') return { stage: JP_STAGE.NOT_STARTED, flags: new Set() };
    if (status !== 'inProgress') return undefined;
    const progress = parseJungleJournal(await Quests.journal(JUNGLE_POTION_QUEST));
    await Modals.closeIfOpen();
    return progress;
}

/** The cave mouth raises a message box first, then the yes/no prompt. */
export async function enterPothole(log: (m: string) => void): Promise<boolean> {
    if (inCaves(Game.tile())) {
        return true;
    }
    const ok = await promptLoc(
        {
            name: POTHOLE_ENTRANCE.loc,
            op: POTHOLE_ENTRANCE.op,
            near: POTHOLE_ENTRANCE.stand,
            prefer: ["Yes, I'll enter the cave."],
            expect: () => inCaves(Game.tile())
        },
        log
    );
    if (ok) {
        await settleScene();
    }
    return ok;
}

export async function leavePothole(log: (m: string) => void): Promise<boolean> {
    if (!inCaves(Game.tile())) {
        return true;
    }
    if (!(await Traversal.walkResilient(POTHOLE_EXIT.stand, { radius: 2, attempts: 4, timeoutMs: 90_000, log }))) {
        return false;
    }
    const ok = await promptLoc(
        {
            name: POTHOLE_EXIT.loc,
            op: POTHOLE_EXIT.op,
            near: POTHOLE_EXIT.stand,
            expect: () => !inCaves(Game.tile())
        },
        log
    );
    if (ok) {
        await settleScene();
    }
    return ok;
}

function pickHerb(herb: JunglePotionHerb): (log: (m: string) => void) => Promise<boolean> {
    return async log => {
        // Only the unid proves a fresh pick; a clean herb from an earlier run doesn't advance the stage and Trufitus refuses it.
        if (heldId(herb.unidId) > 0) {
            return true;
        }
        if (herb.underground && !(await enterPothole(log))) {
            return false;
        }
        if (!herb.underground && inCaves(Game.tile()) && !(await leavePothole(log))) {
            return false;
        }
        return promptLoc(
            {
                name: herb.loc,
                op: herb.op,
                near: herb.stand,
                expect: () => heldId(herb.unidId) > 0
            },
            log
        );
    };
}

function identifyHerb(herb: JunglePotionHerb): (log: (m: string) => void) => Promise<boolean> {
    return async log => {
        if (heldId(herb.id) > 0) {
            return true;
        }
        const unid = Inventory.items().find(item => item.id === herb.unidId);
        if (!unid) {
            log(`no unidentified ${herb.name} in the pack`);
            return false;
        }
        if (!(await unid.interact('Identify'))) {
            return false;
        }
        return Execution.delayUntil(() => heldId(herb.id) > 0, 6000);
    };
}

async function talkToTrufitus(prefer: string[], log: (m: string) => void): Promise<boolean> {
    if (inCaves(Game.tile()) && !(await leavePothole(log))) {
        return false;
    }
    if (!(await Traversal.walkResilient(TRUFITUS, { radius: 2, attempts: 3, timeoutMs: 180_000, log }))) {
        return false;
    }
    return talkStrict('Trufitus', prefer, log);
}

function startQuest(log: (m: string) => void): Promise<boolean> {
    return talkToTrufitus(START_DIALOGUE, log);
}

function handInHerb(log: (m: string) => void): Promise<boolean> {
    return talkToTrufitus(HAND_IN_DIALOGUE, log);
}

export function decide(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    // Why: a carried unid outranks the journal since it only exists once picked, which the journal can't render.
    // Why: at `found_snake_weed` with the unid held the journal writes no line, and every other `found_` stage writes the previous "go and pick it" line.
    const carried = JUNGLE_HERBS.find(h => (snap.invIds?.get(h.unidId) ?? 0) > 0);
    if (carried) {
        return customStep(`identify the ${carried.name}`, identifyHerb(carried));
    }

    const stage = snap.stage;
    if (stage === undefined) {
        return waitStep('Jungle Potion journal stage unavailable');
    }
    const tile = snap.tile;
    const onIsland = tile && tile.x >= 2700 && tile.x <= 3010 && tile.z >= 2870 && tile.z <= 3260
        && (tile.x < 2850 || tile.z <= 3180) && (tile.x < 2970 || tile.z <= 3070);
    if (tile && !onIsland && !inCaves(tile)) {
        if (!snap.bankKnown) {
            return { kind: 'scanBank', bank: ARDOUGNE_BANK };
        }
        const bank = snap.bank ?? new Map();
        const coins = floatWithdraw(snap.inv, bank, 'Coins', COIN_FLOAT);
        const food = QuestFood.name ? floatWithdraw(snap.inv, bank, QuestFood.name, 8) : null;
        const items = [coins, food].filter((item): item is { name: string; qty: number } => item !== null);
        if (items.length > 0) {
            const slots = (food?.qty ?? 0) + (coins && !snap.inv.get('coins') ? 1 : 0);
            if ((snap.freeSlots ?? 28) < slots) {
                return {
                    kind: 'deposit', bank: ARDOUGNE_BANK,
                    keep: ['coins', ...(QuestFood.name ? [QuestFood.name.toLowerCase()] : [])],
                    keepIds: JUNGLE_HERBS.flatMap(herb => [herb.id, herb.unidId]),
                    exactKeep: true
                };
            }
            return { kind: 'withdraw', items, bank: ARDOUGNE_BANK };
        }
        if ((snap.inv.get('coins') ?? 0) < 60) {
            return waitStep('need 60 Coins for the outbound and return boat fares');
        }
    }
    if (stage === JP_STAGE.NOT_STARTED) {
        return customStep('ask Trufitus for the herb-gathering job', startQuest);
    }
    if (stage >= JP_STAGE.FOUND_ALL_HERBS) {
        return customStep('let Trufitus commune with the gods', handInHerb);
    }

    const herb = herbForStage(stage);
    if (!herb) {
        return waitStep(`Jungle Potion stage ${stage} is not implemented`);
    }
    // Picking advances `get_` to `found_` and only `found_` accepts a hand-in, so a clean herb at a `get_` stage still gets re-picked.
    const held = snap.invIds?.get(herb.id) ?? 0;
    if (stage % 2 === 1 || held === 0) {
        return customStep(`pick ${herb.name}`, pickHerb(herb));
    }
    return customStep(`give the ${herb.name} to Trufitus`, handInHerb);
}

export const junglepotion: QuestModule = {
    record: questRecord('junglepotion'),
    bank: ARDOUGNE_BANK,
    ownsInventory: true,
    // Why: nothing here has to be killed, and the cave's Jogres open on anyone below combat 107; with the option on, an account that stands still beside one turns to fight its 60 hitpoints.
    autoRetaliate: false,
    readProgress: readJungleProgress,
    decide
};

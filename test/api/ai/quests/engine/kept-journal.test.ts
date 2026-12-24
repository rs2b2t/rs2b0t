import { afterEach, describe, expect, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { parseDigsiteJournal } from '#/bot/api/ai/quests/defs/digsite/journal.js';
import { QUEST_DEFS } from '#/bot/api/ai/quests/defs/index.js';
import { parseKnightsSwordJournal } from '#/bot/api/ai/quests/defs/knightssword/journal.js';
import { parseObservatoryJournal } from '#/bot/api/ai/quests/defs/observatory/journal.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';

const restores: (() => void)[] = [];
afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

const DRAW: QuestStep = { kind: 'withdraw', items: [{ name: 'Coins', qty: 1000 }] };
const LOOK: QuestStep = { kind: 'scanBank' };

/** One running quest whose module reads its stage off the journal; `events` holds what reached the server, in order. */
function fixture(decide: (snap: QuestSnapshot, work: QuestStep) => QuestStep, ignoresPack = false) {
    const state = { now: 100_000, bankOpen: false, bankCoins: 5000, coins: 0, death: false, event: false, bank: 'pays' as 'pays' | 'refuses' | 'pays half' | 'says yes', events: [] as string[] };
    const work: QuestStep = { kind: 'custom', name: 'talk', run: async () => { state.events.push(state.bankOpen ? 'talk behind the bank' : 'talk'); return true; } };
    const host: QuestHost = {
        log: () => {}, verbose: () => false, foodItem: () => null,
        pickedIds: () => new Set(['runemysteries']),
        skipPending: () => false, consumeSkip: () => false,
        consumeDeath: () => { const death = state.death; state.death = false; return death; },
        noteState: () => {}, finish: () => {}
    };
    const original = { readStage: runemysteries.readStage, journalIgnoresPack: runemysteries.journalIgnoresPack };
    runemysteries.journalIgnoresPack = ignoresPack;
    runemysteries.readStage = async () => {
        // The server shows one main screen at a time, so the page can't come up behind the bank.
        state.events.push(state.bankOpen ? 'journal behind the bank' : 'journal');
        return 1;
    };
    restores.push(() => { Object.assign(runemysteries, original); });
    const spies = [
        spyOn(Date, 'now').mockImplementation(() => state.now),
        spyOn(EventSignal, 'pending').mockImplementation(() => state.event),
        spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 }),
        spyOn(Bank, 'isOpen').mockImplementation(() => state.bankOpen),
        spyOn(Bank, 'loaded').mockReturnValue(true),
        spyOn(Bank, 'ready').mockReturnValue(true),
        spyOn(Bank, 'items').mockImplementation(() => [{ id: 995, name: 'Coins', count: state.bankCoins, slot: 0, comId: 5382, ops: [] }]),
        spyOn(Banking, 'open').mockImplementation(async () => {
            if (!state.bankOpen) state.events.push('open');
            state.bankOpen = true;
            return true;
        }),
        spyOn(Bank, 'withdrawX').mockImplementation(async (_, qty) => {
            state.events.push('draw');
            const moved = state.bank === 'pays' ? qty : state.bank === 'pays half' ? qty / 2 : 0;
            state.bankCoins -= moved;
            state.coins += moved;
            return state.bank === 'pays' || state.bank === 'says yes';
        }),
        spyOn(Modals, 'close').mockImplementation(async () => {
            if (state.bankOpen) state.events.push('close');
            state.bankOpen = false;
            return true;
        }),
        spyOn(GameMessages, 'recent').mockReturnValue([]),
        spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(Game, 'tile').mockReturnValue({ x: 3093, z: 3243, level: 0 }),
        spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(Inventory, 'used').mockReturnValue(0),
        spyOn(Inventory, 'free').mockReturnValue(28),
        spyOn(Inventory, 'items').mockImplementation(() => state.coins
            ? [new InvItem({ id: 995, name: 'Coins', count: state.coins, slot: 1, comId: 3214, ops: [] })]
            : []),
        spyOn(Skills, 'level').mockReturnValue(99),
        spyOn(Skills, 'effective').mockReturnValue(99),
        spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(Quests, 'status').mockReturnValue('inProgress'),
        spyOn(Quests, 'points').mockReturnValue(100),
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined),
        spyOn(Execution, 'delayUntil').mockResolvedValue(true),
        spyOn(runemysteries, 'decide').mockImplementation(snap => decide(snap, work))
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    const engine = new QuestEngine(host);
    for (const list of ['provisioned', 'deposited', 'freshened'] as const) engine[list].add('runemysteries');
    return { engine, state };
}

const coins = (snap: QuestSnapshot): number => snap.inv.get('coins') ?? 0;
const lookDrawTalk = (snap: QuestSnapshot, work: QuestStep): QuestStep => !snap.bankKnown ? LOOK : coins(snap) < 1000 ? DRAW : work;

async function passes(engine: QuestEngine, count: number): Promise<void> {
    for (let i = 0; i < count; i++) await engine.execute();
}

describe('the bank after a look into it', () => {
    test('stays open for the draw, and shuts before the journal is opened again', async () => {
        const { engine, state } = fixture(lookDrawTalk);
        await passes(engine, 3);
        expect(state.events).toEqual(['journal', 'open', 'draw', 'close', 'journal', 'talk']);
    });

    test('shuts before any step that needs the screen', async () => {
        const { engine, state } = fixture((snap, work) => snap.bankKnown ? work : LOOK);
        await passes(engine, 2);
        expect(state.events).toEqual(['journal', 'open', 'close', 'talk']);
    });

    test('shuts when a second look follows the first', async () => {
        const { engine, state } = fixture(() => LOOK);
        await passes(engine, 3);
        expect(state.events).toEqual(['journal', 'open', 'close', 'open', 'close', 'journal', 'open']);
    });

    test('shuts, and the journal is read again, when a death comes between', async () => {
        const { engine, state } = fixture(lookDrawTalk);
        await passes(engine, 1);
        state.death = true;
        await passes(engine, 1);
        state.events.length = 0;
        state.bankOpen = false;
        await passes(engine, 1);
        expect(state.events[0]).toBe('journal');
    });
});

describe('a random event between the look and the draw', () => {
    test('finds the bank shut, and the draw needs no second look', async () => {
        const { engine, state } = fixture(lookDrawTalk);
        await passes(engine, 1);
        state.event = true;
        await passes(engine, 1);
        expect(state.bankOpen).toBe(false);
        state.event = false;
        await passes(engine, 1);
        expect(state.events).toEqual(['journal', 'open', 'close', 'journal', 'open', 'draw', 'close']);
    });
});

describe('the journal after a step that only moves the pack', () => {
    test('is not opened again for a quest whose journal ignores the pack', async () => {
        const { engine, state } = fixture(lookDrawTalk, true);
        await passes(engine, 4);
        expect(state.events).toEqual(['journal', 'open', 'draw', 'close', 'talk', 'journal', 'talk']);
    });

    test('is opened again after a draw that failed', async () => {
        const { engine, state } = fixture((snap, work) => coins(snap) < 1000 ? DRAW : work, true);
        state.bank = 'refuses';
        await passes(engine, 2);
        expect(state.events.filter(event => event === 'journal').length).toBe(2);
    });

    test('is opened again after a draw that came up short', async () => {
        const { engine, state } = fixture((snap, work) => coins(snap) < 1000 ? DRAW : work, true);
        state.bank = 'pays half';
        await passes(engine, 2);
        expect(state.events.filter(event => event === 'journal').length).toBe(2);
    });

    test('is opened again when draw after draw changes nothing', async () => {
        const { engine, state } = fixture((snap, work) => coins(snap) < 1000 ? DRAW : work, true);
        state.bank = 'says yes';
        await passes(engine, 3);
        expect(state.events.filter(event => event === 'journal').length).toBe(2);
    });

    test('is opened again once the reading is three minutes old', async () => {
        const { engine, state } = fixture((_, work) => state.coins < 3000 ? DRAW : work, true);
        await passes(engine, 2);
        expect(state.events.filter(event => event === 'journal').length).toBe(1);
        state.now += 180_001;
        await passes(engine, 2);
        expect(state.events.filter(event => event === 'journal').length).toBe(2);
    });
});

describe('the quests marked as ignoring the pack', () => {
    test('are the ones whose journal script was read', () => {
        expect(QUEST_DEFS.filter(module => module.journalIgnoresPack).map(module => module.record.id).sort())
            .toEqual(['ball', 'drunkmonk', 'horror', 'itexam', 'itgronigen', 'squire', 'tree', 'zanaris']);
    });

    // The pages below are the two the server prints at one stage, without and with the thing in the pack.
    test('read one stage off either page', () => {
        const planks = (colour: string): string[] => ['@str@I can start this quest by talking to the professor, in the', '@dbl@Seems the observatory telescope needs repairing', `${colour}3 wooden planks`];
        expect(parseObservatoryJournal(planks('@dre@'))).toBeDefined();
        expect(parseObservatoryJournal(planks('@str@'))).toEqual(parseObservatoryJournal(planks('@dre@')));

        const wanted = parseKnightsSwordJournal(['@dbl@According to @dre@Thurgo @dbl@to make a @dre@replica sword @dbl@he will need @dre@two']);
        expect(wanted).toBeDefined();
        expect(parseKnightsSwordJournal(['@str@Thurgo has now smithed me a replica of Sir Vyvin\'s sword.', '@dbl@I should return it to the @dre@Squire @dbl@for my @dre@reward.'])).toEqual(wanted);

        const letter = parseDigsiteJournal(['@dbl@I should take the @dre@letter @dbl@the @dre@Examiner @dbl@has given me to the @dre@Curator of the Varrock Museum @dbl@for his approval.']);
        expect(letter).toBeDefined();
        expect(parseDigsiteJournal([
            '@str@I should take the letter the Examiner has given me', '@str@to the Curator of the Varrock Museum for his approval.',
            '@dbl@I need to return the @dre@letter of recommendation @dbl@from the @dre@Curator of Varrock Museum@dbl@, to the @dre@Examiner @dbl@at the'
        ])).toEqual(letter);
    });
});

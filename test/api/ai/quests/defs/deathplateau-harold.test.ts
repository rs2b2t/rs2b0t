import { afterEach, expect, test } from 'bun:test';
import { deathplateau, decide, DP_STAGE, readDeathPlateauProgress } from '#/bot/api/ai/quests/defs/deathplateau/index.js';
import { giveAleToHarold } from '#/bot/api/ai/quests/defs/deathplateau/harold.js';
import { DEATH_DICE_MAIN } from '#/bot/api/ai/quests/defs/deathplateau/areas.js';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { AbstractBot } from '#/bot/api/bot/Bot.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Input } from '#/bot/input/Input.js';
import { RandomEvents } from '#/bot/runtime/randomevents/RandomEvents.js';
import { Scheduler } from '#/bot/runtime/Scheduler.js';
import { ScriptContext } from '#/bot/runtime/ScriptContext.js';
import { Supervisor } from '#/bot/runtime/Supervisor.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

afterEach(() => deathplateau.onStart?.());

test('withdraws a known banked ale before visiting Tostig', () => {
    const step = decide({
        journal: 'inProgress', progress: { stage: DP_STAGE.SPOKEN_EOHRIC2, flags: new Set() },
        inv: new Map([['coins', 101]]), worn: new Set(), bankCoins: 0, noProgress: 0,
        bankIds: new Map([[1905, 1]]), bankKnown: true, freeSlots: 1
    });
    expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: 1905, qty: 1 }] });
});

test.each(['pending', 'tick in flight', 'settled'])('stage 55 reads the IOU with the journal close %s', async close => {
    let main = 1;
    let closeQueued = false;
    let readQueued = false;
    let inFlight = close === 'tick in flight';
    let page = 0;
    let paper = 3103;
    const tick = () => {
        if (inFlight) {
            inFlight = false;
            return;
        }
        if (readQueued) page = 1;
        if (closeQueued) page = 0;
        readQueued = closeQueued = false;
    };
    const restores = [
        stubProps(Quests, { status: () => 'inProgress', journal: async () => ['He wrote me an IOU.'] }),
        stubProps(reader, {
            modals: () => ({ main, side: -1, chat: page || -1 }),
            chatContinueComId: () => page || -1,
            bankComId: () => -1,
            inventory: () => [
                { id: 995, name: 'Coins', count: 2098, slot: 0, comId: 3214, ops: [] },
                { id: paper, name: paper === 3103 ? 'Iou' : 'Combination', count: 1, slot: 1, comId: 3214, ops: ['Read'] }
            ]
        }),
        stubProps(actions, {
            closeModal: () => { main = -1; closeQueued = true; return true; }
        }),
        stubProps(Input, {
            heldOp: (id, slot, com, op) => {
                readQueued = id === 3103 && slot === 1 && com === 3214 && op === 1;
                return readQueued;
            },
            continueDialog: () => {
                if (++page === 4) paper = 3102;
                if (page === 5) page = 0;
                return true;
            }
        }),
        stubProps(Execution, {
            delayUntil: async check => check(),
            delayTicks: async n => { for (let i = 0; i < n; i++) tick(); }
        })
    ];
    try {
        const progress = await readDeathPlateauProgress();
        expect(progress?.stage).toBe(55);
        if (close === 'settled') tick();
        const step = decide({
            journal: 'inProgress', progress, tile: { x: 2906, z: 3541, level: 1 },
            inv: new Map([['coins', 2098], ['iou', 1]]), invIds: new Map([[995, 2098], [3103, 1]]),
            worn: new Set(), bankKnown: true, bankCoins: 1620605, freeSlots: 26, noProgress: 0
        });
        if (step.kind !== 'custom') throw new Error('expected IOU step');
        expect(await step.run(() => {})).toBe(true);
        expect(Inventory.countById(3102)).toBe(1);
        expect(ChatDialog.isOpen()).toBe(false);
    } finally {
        for (const restore of restores.reverse()) restore();
    }
});

test('a partial stake can still pay out when the bank has no more coins', () => {
    const step = decide({
        journal: 'inProgress', progress: { stage: DP_STAGE.GIVEN_ALE, flags: new Set() },
        inv: new Map([['coins', 40]]), worn: new Set(), bankCoins: 0, noProgress: 0,
        bankKnown: true, freeSlots: 1
    });
    expect(step.kind === 'custom' && step.name.includes('gamble')).toBe(true);
});

test("resuming in Harold's room gambles without leaving to fetch a banked drink", () => {
    const step = decide({
        journal: 'inProgress', progress: { stage: DP_STAGE.GIVEN_ALE, flags: new Set() },
        inv: new Map([['coins', 101]]), worn: new Set(), bankCoins: 0, noProgress: 0,
        bankIds: new Map([[2028, 1]]), bankKnown: true, freeSlots: 1, tile: { x: 2905, z: 3539, level: 1 }
    });
    expect(step.kind === 'custom' && step.name.includes('gamble')).toBe(true);
});

test('giving one of two ales ends the handoff without offering a second drink', async () => {
    const ale = new InvItem({ id: 1905, count: 1, name: 'Asgarnian ale', slot: 0, comId: 3214, ops: [] });
    let phase = 'offer';
    let ales = 2;
    const restores = [
        stubProps(Game, { tile: () => ({ x: 2905, z: 3539, level: 1 }) }),
        stubProps(Inventory, { items: () => Array.from({ length: ales }, () => ale) }),
        stubProps(ChatDialog, {
            isOpen: () => phase !== 'closed',
            canContinue: () => phase === 'offer',
            options: () => phase === 'menu' ? ['Where were you when you last had the combination?', 'Would you like to gamble?', 'Can I buy you a drink?']
                : phase === 'second drink' ? ['End test'] : [],
            continue: async () => { ales--; phase = 'menu'; return true; },
            chooseOption: async choice => { phase = choice?.includes('drink') ? 'second drink' : 'closed'; return true; }
        }),
        stubProps(Modals, { isOpen: () => false }),
        stubProps(Execution, { delayTicks: async () => {}, delayUntil: async check => check() })
    ];
    try {
        expect(await giveAleToHarold(() => {})).toBe(true);
        expect(ales).toBe(1);
        expect(phase).toBe('closed');
    } finally {
        for (const restore of restores.reverse()) restore();
    }
});

const haroldTile = { x: 2905, z: 3540, level: 1 };

async function playDice(coins: number, settle: (round: number) => 'win' | 'loss' | 'iou' | 'unsettled') {
    const step = decide({
        journal: 'inProgress', progress: { stage: DP_STAGE.GIVEN_ALE, flags: new Set() },
        inv: new Map([['coins', coins]]), worn: new Set(), bankCoins: 0, noProgress: 0,
        bankKnown: true, freeSlots: 1, tile: haroldTile
    });
    if (step.kind !== 'custom') throw new Error('expected gamble step');
    let phase = 'menu';
    let iou = false;
    const bets: number[] = [];
    const paper = new InvItem({ id: 3103, count: 1, name: 'Iou', slot: 1, comId: 3214, ops: [] });
    const restores = [
        stubProps(Inventory, { items: () => iou ? [paper] : [], count: () => coins }),
        stubProps(ChatDialog, {
            isOpen: () => phase === 'menu', canContinue: () => false,
            options: () => phase === 'menu' ? ['Would you like to gamble?'] : [],
            chooseOption: async () => { phase = 'count'; return true; }
        }),
        stubProps(reader, {
            worldTile: () => haroldTile,
            countDialogOpen: () => phase === 'count',
            modals: () => ({ main: ['roll', 'verdict'].includes(phase) ? DEATH_DICE_MAIN : -1, chat: -1, side: -1 }),
            mainModalTexts: () => ['You lose!'],
            modalButtons: () => [
                { comId: 28, label: 'Roll Dice', menu: '', pause: false, hidden: phase !== 'roll' },
                { comId: 30, label: 'Continue', menu: '', pause: true, hidden: phase !== 'verdict' }
            ]
        }),
        stubProps(actions, {
            answerCountDialog: stake => { bets.push(stake); phase = 'roll'; return true; },
            ifButton: () => {
                phase = 'verdict';
                const result = settle(bets.length);
                if (result === 'win') coins += bets.at(-1)!;
                if (result === 'loss') coins -= bets.at(-1)!;
                iou = result === 'iou';
                return true;
            },
            pauseButton: () => { phase = 'menu'; return true; }
        }),
        stubProps(Execution, { delayTicks: async () => {}, delayUntil: async check => check() })
    ];
    try {
        return { ok: await step.run(() => {}), bets, coins };
    } finally {
        for (const restore of restores.reverse()) restore();
    }
}

test('a resumed dice game settles from the purse when the panel says the player lost', async () => {
    expect(await playDice(40, round => round === 1 ? 'win' : 'iou')).toMatchObject({ ok: true, bets: [40, 61] });
});

test('only settled stakes carry over to retries in the same quest run', async () => {
    expect((await playDice(2000, round => round === 1 ? 'loss' : 'unsettled')).bets).toEqual([101, 202]);
    expect((await playDice(1899, () => 'unsettled')).bets).toEqual([202]);
    deathplateau.onStart?.();
    expect((await playDice(2000, () => 'unsettled')).bets).toEqual([101]);
});

test('only settled bets count as watchdog progress during 17 minutes of gambling with Harold', async () => {
    let now = 1_000_000;
    const ctx = new ScriptContext();
    const bot = new class extends AbstractBot { loop(): void {} }();
    const restores = [
        stubProps(performance, { now: () => now }),
        stubProps(reader, { worldTile: () => haroldTile }),
        stubProps(RandomEvents, { detect: () => null }),
        stubProps(Scheduler, { active: ctx })
    ];
    Supervisor.resetProgress();
    try {
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        const result = await playDice(5000, round => {
            now += 40_800;
            return round > 5 && round % 2 === 0 ? 'win' : 'loss';
        });
        expect(result.bets).toHaveLength(25);
        expect(result.ok).toBe(false);
        expect(Supervisor.intercept(ctx, bot)).toBeNull();

        now += 600_001;
        expect((await playDice(result.coins, () => 'unsettled')).ok).toBe(false);
        expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
    } finally {
        for (const restore of restores.reverse()) restore();
        Supervisor.resetProgress();
    }
});

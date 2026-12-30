import { afterEach, expect, test } from 'bun:test';

import { resetHaroldPurse } from '#/bot/api/ai/quests/defs/deathplateau/harold.js';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { BLURBERRY_BAR, DEATH_DICE_MAIN, DEATH_ITEM } from '#/bot/api/ai/quests/defs/deathplateau/areas.js';
import { decide, DP_STAGE } from '#/bot/api/ai/quests/defs/deathplateau/index.js';
import type { QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Shop } from '#/bot/api/shop/Shop.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const restores: (() => void)[] = [];
afterEach(() => {
    resetHaroldPurse();
    while (restores.length > 0) {
        restores.pop()?.();
    }
});

const DRINK = DEATH_ITEM.PREMADE_BLURBERRY_SPECIAL;
const ROOM = { x: 2905, z: 3539, level: 1 };
const FALADOR = { x: 2946, z: 3369, level: 0 };

// Why: `dice_winnings` pays a sober Harold's guest on the higher roll and a drunk one's always, and it writes the IOU only when the purse is smaller than the stake.

/** One account at Harold's dice, played by `decide` and its own steps. */
function table(account: string, options: { purse: number; coins: number; banked: number; barman?: boolean; wins: () => boolean }) {
    const w = { purse: options.purse, coins: options.coins, banked: options.banked, drinks: 0, drunk: false, iou: false, rounds: 0, trips: 0, bets: [] as number[] };
    let tile = ROOM;
    let phase = 'menu';
    let mark = 0;
    const settle = () => {
        const bet = w.bets.at(-1)!;
        w.rounds++;
        if (!w.drunk && !options.wins()) {
            w.coins -= bet;
            w.purse += bet;
        } else if (w.purse < bet) {
            w.coins += w.purse;
            w.purse = 0;
            w.iou = true;
        } else {
            w.coins += bet;
            w.purse -= bet;
        }
    };
    const item = (id: number, name: string) => new InvItem({ id, count: 1, name, slot: 0, comId: 3214, ops: [] });
    restores.push(
        stubProps(Game, { tile: () => tile as never, myName: () => account }),
        stubProps(Inventory, {
            count: () => w.coins,
            items: () => [...(w.iou ? [item(DEATH_ITEM.IOU.id, 'Iou')] : []), ...Array.from({ length: w.drinks }, () => item(DRINK.id, DRINK.name))]
        }),
        stubProps(ChatDialog, {
            isOpen: () => phase === 'menu' || phase === 'hit',
            canContinue: () => phase === 'hit',
            options: () => phase === 'menu' ? ['Would you like to gamble?', 'Can I buy you a drink?'] : [],
            texts: () => phase === 'hit' ? ['Now THAT hit the spot!'] : [],
            chooseOption: async choice => {
                if (choice?.includes('drink')) {
                    w.drinks--;
                    w.drunk = true;
                    phase = 'hit';
                } else {
                    phase = 'count';
                }
                return true;
            },
            continue: async () => { phase = 'menu'; return true; }
        }),
        stubProps(Modals, { isOpen: () => false }),
        stubProps(reader, {
            countDialogOpen: () => phase === 'count',
            modals: () => ({ main: ['roll', 'verdict'].includes(phase) ? DEATH_DICE_MAIN : -1, chat: -1, side: -1 }),
            modalButtons: () => [
                { comId: 28, label: 'Roll Dice', menu: '', pause: false, hidden: phase !== 'roll' },
                { comId: 30, label: 'Continue', menu: '', pause: true, hidden: phase !== 'verdict' }
            ]
        }),
        stubProps(actions, {
            answerCountDialog: stake => { w.bets.push(stake); phase = 'roll'; return true; },
            ifButton: () => { phase = 'verdict'; settle(); return true; },
            pauseButton: () => { phase = 'menu'; return true; }
        }),
        stubProps(Traversal, { walkResilient: async dest => { tile = { x: dest.x, z: dest.z, level: dest.level }; return true; } }),
        stubProps(Shop, {
            open: async npc => { w.trips++; return npc === BLURBERRY_BAR.npc && options.barman !== false; },
            buyById: async id => { if (id === DRINK.id) { w.drinks++; w.coins -= 30; } return 1; },
            close: async () => {}
        }),
        stubProps(Execution, { delayTicks: async () => {}, delayUntil: async check => check() })
    );
    return {
        w,
        next: () => decide({
            journal: 'inProgress', progress: { stage: DP_STAGE.GIVEN_ALE, flags: new Set() },
            inv: new Map([...(w.coins > 0 ? [['coins', w.coins] as const] : []), ...(w.drinks > 0 ? [[DRINK.name.toLowerCase(), w.drinks] as const] : [])]),
            invIds: new Map([[DRINK.id, w.drinks]]),
            worn: new Set(), bankCoins: w.banked, noProgress: 0, freeSlots: 10, tile,
            bank: new Map([['coins', w.banked]]), bankKnown: true
        }),
        /** Do one step the way the engine would; the bets of this step alone. */
        async run(step: QuestStep): Promise<number[]> {
            mark = w.bets.length;
            if (step.kind === 'withdraw') {
                tile = FALADOR;
                const drawn = Math.min(step.items[0]!.qty, w.banked);
                w.banked -= drawn;
                w.coins += drawn;
            } else if (step.kind === 'custom') {
                // The door knock is another test's subject.
                if (step.name.includes('gamble')) tile = ROOM;
                await step.run(() => {});
            } else {
                throw new Error(`an unexpected ${step.kind} at the dice`);
            }
            return w.bets.slice(mark);
        }
    };
}

const named = (step: QuestStep): string => step.kind === 'custom' ? step.name : step.kind;

test('a lost bankroll sends the account to the Grand Tree for the drink that makes Harold pay', async () => {
    const { w, next, run } = table('purse one', { purse: 100, coins: 2000, banked: 5000, wins: () => false });
    expect(await run(next())).toEqual([101, 202, 404, 808, 485]);
    expect(w.coins).toBe(0);
    const seen: string[] = [];
    for (let i = 0; i < 8 && !w.iou; i++) {
        const step = next();
        seen.push(named(step));
        await run(step);
    }
    expect(seen).toEqual(['withdraw', 'buy Harold a Blurberry special in the Grand Tree', 'give Harold a Blurberry special and gamble for the IOU']);
    expect(w.iou).toBe(true);
    expect(w.rounds).toBe(8);
});

test('a purse of ten thousand is emptied in one drunk visit from the smallest bankroll', async () => {
    const lost = table('purse two', { purse: 8485, coins: 1515, banked: 131, wins: () => false });
    await lost.run(lost.next());
    expect(lost.w.purse).toBe(10_000);
    for (let i = 0; i < 4 && !lost.w.iou; i++) {
        await lost.run(lost.next());
    }
    expect(lost.w.iou).toBe(true);
});

test('a few hundred coins lost prove nothing about his purse', async () => {
    const { w, next, run } = table('purse three', { purse: 100, coins: 300, banked: 5000, wins: () => false });
    expect(await run(next())).toEqual([101, 199]);
    expect(named(next())).toBe('withdraw');
    await run(next());
    expect(named(next())).toBe('gamble with Harold for the IOU');
    expect(w.trips).toBe(0);
});

test('a visit ends for the drink once he has paid the highest stake twice', async () => {
    const { w, next, run } = table('purse four', { purse: 50_000, coins: 2000, banked: 0, wins: () => true });
    const bets = await run(next());
    expect(bets.filter(bet => bet === 1000)).toHaveLength(2);
    expect(bets.at(-1)).toBe(1000);
    expect(w.iou).toBe(false);
    expect(named(next())).toBe('buy Harold a Blurberry special in the Grand Tree');
});

test('the highest stake paid twice out of what this visit lost itself is no deep purse', async () => {
    let round = 0;
    const { w, next, run } = table('purse seven', { purse: 100, coins: 4000, banked: 0, wins: () => ++round > 5 });
    expect(await run(next())).toEqual([101, 202, 404, 808, 1000, 1000, 1000, 616]);
    expect(w.iou).toBe(true);
    expect(w.trips).toBe(0);
});

test('with a bankroll and no drink to be had the dice go on', async () => {
    let luck = false;
    const { w, next, run } = table('purse five', { purse: 1615, coins: 2000, banked: 4000, barman: false, wins: () => luck });
    await run(next());
    await run(next());
    for (let i = 0; i < 3; i++) {
        expect(named(next())).toBe('buy Harold a Blurberry special in the Grand Tree');
        await run(next());
    }
    expect(w.trips).toBe(3);
    expect(named(next())).toBe('gamble with Harold for the IOU');
    luck = true;
    // Why: he pays the highest stake three times on the way, and with no drink to fetch the visit has nothing to end for.
    expect(await run(next())).toEqual([1000, 1000, 1000, 1000]);
    expect(w.iou).toBe(true);
});

test('with neither the drink nor a bankroll it waits and says which', async () => {
    const { w, next, run } = table('purse six', { purse: 100, coins: 1515, banked: 400, barman: false, wins: () => false });
    await run(next());
    await run(next());
    for (let i = 0; i < 3; i++) {
        await run(next());
    }
    const step = next();
    expect(w.coins).toBe(400);
    expect(step.kind === 'wait' && step.reason).toContain('only 400 of the 1515 coins');
});

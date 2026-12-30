import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { UP_ITEM, UP_TILE } from '#/bot/api/ai/quests/defs/upass/areas.js';
import { buyMeals, mealsDue } from '#/bot/api/ai/quests/defs/upass/cavern.js';
import { decide } from '#/bot/api/ai/quests/defs/upass/index.js';
import { UP_FLAG, UP_STAGE } from '#/bot/api/ai/quests/defs/upass/journal.js';
import { sourceKit } from '#/bot/api/ai/quests/defs/upass/supplies.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Reach } from '#/bot/api/walking/Reach.js';

import { counts, KIT, type Stack } from './upass.fixture.js';

const MEAT_PIE = 2327;
const STEW = 2003;
const BREAD = 2309;

const camp = (carried: Stack[], freeSlots: number, flags: string[] = [UP_FLAG.ASHES_ON_DOLL]): QuestSnapshot => ({
    journal: 'inProgress', inv: new Map(), invIds: counts(carried), worn: new Set(['rune scimitar']), wornIds: new Set(),
    noProgress: 0, bankCoins: 0, bank: new Map(), bankIds: new Map(), bankKnown: true, freeSlots,
    stage: UP_STAGE.FOUND_DOLL, progress: { stage: UP_STAGE.FOUND_DOLL, flags: new Set(flags) }, tile: UP_TILE.KAMEN
} as unknown as QuestSnapshot);

const nameOf = (step: unknown): string => (step as { name?: string }).name ?? '';
const DOLL: Stack = UP_ITEM.DOLL.id;
const coins = (n: number): Stack => [UP_ITEM.COINS.id, n];
const lobsters = (n: number): Stack => [UP_ITEM.LOBSTER.id, n];

/** Kamen's talk as the server gives it: two menus with the same two options, and the food after the coins. */
function besideKamen(purse: number, sells = true) {
    const pack = new Map<number, number>([[UP_ITEM.COINS.id, purse]]);
    const chosen: string[] = [];
    let page = -1;
    const menus = new Map([[1, 'brew'], [3, 'meal']]);
    const lines = [
        "You don't wanna put it near any|naked flames. Want some?", '',
        'Well maybe a good meal? I could|part with some food for a few coins.', '', 'Here you go.'
    ];
    const open = (): boolean => page >= 0 && page < lines.length;
    spyOn(Game, 'tile').mockImplementation(() => UP_TILE.KAMEN as never);
    spyOn(Inventory, 'items').mockImplementation(() =>
        [...pack].filter(([, n]) => n > 0).map(([id, count], slot) => new InvItem({ id, slot, count, name: `obj ${id}`, ops: [], comId: 3214 })));
    spyOn(Inventory, 'free').mockImplementation(() => 28 - Inventory.items().length);
    const kamen = { id: 996, name: 'Kamen', distance: () => 1, actions: () => ['Talk-to'] };
    const query = { where: () => query, within: () => query, name: () => query, nearest: () => kamen };
    spyOn(Npcs, 'query').mockReturnValue(query as never);
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Execution, 'delayUntil').mockImplementation(async done => done());
    spyOn(Reach, 'npcDialog').mockImplementation(async () => {
        page = 0;
        return 'done' as never;
    });
    spyOn(ChatDialog, 'isOpen').mockImplementation(open);
    spyOn(ChatDialog, 'texts').mockImplementation(() => open() ? [lines[page]!] : []);
    spyOn(ChatDialog, 'options').mockImplementation(() => menus.has(page) ? ['Okay then.', 'No thanks.'] : []);
    spyOn(ChatDialog, 'canContinue').mockImplementation(() => open() && !menus.has(page));
    spyOn(ChatDialog, 'continue').mockImplementation(async () => {
        if (page === lines.length - 1 && sells) {
            pack.set(UP_ITEM.COINS.id, pack.get(UP_ITEM.COINS.id)! - 75);
            for (const id of [MEAT_PIE, STEW, BREAD]) {
                pack.set(id, (pack.get(id) ?? 0) + 1);
            }
        }
        page++;
        return true;
    });
    spyOn(ChatDialog, 'chooseOption').mockImplementation(async option => {
        chosen.push(`${menus.get(page)}: ${option}`);
        page++;
        return true;
    });
    return { pack, chosen };
}

afterEach(() => { mock.restore(); });

describe("Kamen's food", () => {
    test('is bought in the camp before Kalrag, the demons and Iban when little is left', () => {
        const short: Stack[] = [DOLL, UP_ITEM.GAUNTLETS.id, coins(300), lobsters(4)];
        for (const flags of [[UP_FLAG.ASHES_ON_DOLL], [UP_FLAG.ASHES_ON_DOLL, UP_FLAG.BLOOD_ON_DOLL], [UP_FLAG.DOLL_COMPLETE]]) {
            expect(nameOf(decide(camp(short, 10, flags)))).toBe('buy food from Kamen');
        }
    });

    test('is not gone for with enough food, too few coins or no room', () => {
        for (const [carried, free] of [
            [[DOLL, coins(300), lobsters(5)], 10],
            [[DOLL, coins(74)], 10],
            [[DOLL, coins(300)], 2]
        ] as [Stack[], number][]) {
            expect(nameOf(decide(camp(carried, free)))).toContain('Kalrag');
        }
    });

    test('takes no brew and stops at the food the pass is entered with', async () => {
        const { pack, chosen } = besideKamen(1000);
        expect(await buyMeals(() => {})).toBe(true);
        expect(chosen).toEqual(Array.from({ length: 3 }, () => ['brew: No thanks.', 'meal: Okay then.']).flat());
        expect(pack.get(UP_ITEM.COINS.id)).toBe(1000 - 3 * 75);
        expect(pack.get(STEW)).toBe(3);
    });

    test('coins for it are drawn last, and a bank without them holds nobody back', () => {
        const outside = { ...camp(KIT, 10), tile: { x: 2655, z: 3283, level: 0 } } as QuestSnapshot;
        expect(sourceKit({ ...outside, bankIds: counts([coins(5000)]) } as QuestSnapshot)).toMatchObject({
            kind: 'withdraw', items: [{ id: UP_ITEM.COINS.id, qty: 300 }]
        });
        expect(sourceKit(outside)).toBeNull();
    });

    // Why: last, because a refusal is remembered for the rest of the run.
    test('a visit that brings nothing is not made again', async () => {
        const due = camp([DOLL, coins(300)], 10);
        expect(mealsDue(due)).toBe(true);
        besideKamen(300, false);
        expect(await buyMeals(() => {})).toBe(true);
        expect(mealsDue(due)).toBe(false);
    });
});

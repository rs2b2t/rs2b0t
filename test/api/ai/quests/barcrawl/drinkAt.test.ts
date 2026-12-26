import { afterEach, beforeEach, expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { BARS } from '#/bot/api/ai/quests/barcrawl/BarcrawlLogic.js';
import { drinkAt } from '#/bot/api/ai/quests/barcrawl/RunBarcrawl.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const FLYING_HORSE = BARS.find(bar => bar.line === 'flying horse')!;
const TOO_DRUNK_LINE = 'You are too drunk to be able to read the barcrawl card.';

let coins: number;
/** The use, counted from 1, the bartender answers by taking the coins; 0 is never. */
let answersAt: number;
let uses: number;
let reads: number;
let walks: number;
let signed: boolean;
let restores: (() => void)[] = [];

const noLocs = { where: () => noLocs, nearest: () => null };

beforeEach(() => {
    coins = 500;
    answersAt = 1;
    uses = 0;
    reads = 0;
    walks = 0;
    signed = false;
    const bartender = { id: FLYING_HORSE.id, tile: () => new Tile(2575, 3321, 0), actions: () => ['Talk-to'] };
    const bartenders = { where: () => bartenders, nearest: () => bartender };
    const card = {
        useOn: () => {
            uses++;
            if (uses === answersAt) {
                coins -= FLYING_HORSE.gp;
                signed = true;
            }
            return true;
        },
        interact: async () => {
            reads++;
            return true;
        }
    };
    let now = 0;
    restores = [
        stubProps(performance, { now: () => now }),
        stubProps(reader, { worldTile: () => new Tile(2576, 3322, 0), modals: () => ({ main: -1, side: -1, chat: -1 }) }),
        stubProps(Inventory, { first: () => card as never, count: () => coins }),
        stubProps(Npcs, { query: () => bartenders as never }),
        stubProps(Locs, { query: () => noLocs as never }),
        stubProps(Reachability, { canReach: () => false }),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false, options: () => [] }),
        stubProps(Modals, { closeIfOpen: async () => {} }),
        // Why: a fully signed card answers a Read with this line in place of the scroll.
        stubProps(GameMessages, { mark: () => 0, sawSince: (_mark, pattern) => signed && pattern.test(TOO_DRUNK_LINE) }),
        stubProps(Traversal, {
            walkResilient: async () => {
                walks++;
                return true;
            }
        }),
        stubProps(Execution, {
            delayUntil: async (check, ms = 0) => {
                if (!check()) now += ms;
                return check();
            },
            delayUntilTicks: async check => check(),
            delayTicks: async ticks => {
                now += ticks * 600;
            }
        })
    ];
});

afterEach(() => {
    for (const restore of restores.reverse()) restore();
});

test('a use the bartender does not answer is made again from beside him', async () => {
    answersAt = 3;
    expect(await drinkAt(FLYING_HORSE, () => {})).toBe(true);
    expect(uses).toBe(3);
    // The walk to the bar, then a step up to him after each of the two lost uses.
    expect(walks).toBe(3);
});

test('an answered use is not repeated', async () => {
    expect(await drinkAt(FLYING_HORSE, () => {})).toBe(true);
    expect(uses).toBe(1);
    expect(walks).toBe(1);
});

test('a bartender who never answers costs four uses and no read of the card', async () => {
    answersAt = 0;
    expect(await drinkAt(FLYING_HORSE, () => {})).toBe(false);
    expect(uses).toBe(4);
    expect(reads).toBe(0);
});

import { afterAll, beforeEach, expect, test } from 'bun:test';

import { GEM_ROCKS, LQ_ID } from '#/bot/api/ai/quests/defs/legends/areas.js';
import { takeBookOfBinding } from '#/bot/api/ai/quests/defs/legends/trials.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { GroundItems } from '#/bot/api/grounditems/GroundItems.js';
import { InvItem, Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

let pack: InvItem[];
let bookOnFloor: boolean;
/** What the server knows: the gems it has counted. */
let counted: Set<number>;
let searches: number;
let eaten: number;
const SHARK = 385;

const item = (id: number, slot: number): InvItem => {
    const held = new InvItem({ id, slot, count: 1, name: '', comId: 3214, ops: [] });
    held.useOn = async (): Promise<boolean> => {
        if (counted.has(id)) {
            GameMessages.record('You have already placed a gem above this rock.');
            return true;
        }
        counted.add(id);
        pack = pack.filter(entry => entry.id !== id);
        GameMessages.record('The gem glows and starts spinning as it hovers above the rock.');
        bookOnFloor = counted.size === GEM_ROCKS.length;
        return true;
    };
    return held;
};

const shark = (slot: number): InvItem => {
    const held = new InvItem({ id: SHARK, slot, count: 1, name: 'Shark', comId: 3214, ops: ['Eat'] });
    held.interact = async (): Promise<boolean> => {
        eaten++;
        pack = pack.filter(entry => entry !== held);
        return true;
    };
    return held;
};

const scene = {
    name: () => scene,
    where: () => scene,
    within: () => scene,
    nearest: () => ({ id: 0 })
};
const floor = {
    where: () => floor,
    within: () => floor,
    nearest: () => bookOnFloor ? {
        interact: async (): Promise<boolean> => {
            if (pack.length >= 28) {
                return true; // the server leaves the book where it lies
            }
            bookOnFloor = false;
            pack.push(item(LQ_ID.BOOK_OF_BINDING, 27));
            return true;
        }
    } : null
};

const restore = [
    stubProps(Execution, {
        delayTicks: async (): Promise<void> => {},
        delayUntil: async (fn: () => boolean): Promise<boolean> => fn(),
        delayUntilTicks: async (fn: () => boolean): Promise<boolean> => fn()
    }),
    stubProps(Sustain, { run: async (): Promise<void> => {} }),
    stubProps(Modals, { isOpen: () => false }),
    stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false, options: () => [], texts: () => [] }),
    stubProps(Traversal, { walkResilient: async () => true }),
    stubProps(Inventory, { items: () => pack, isFull: () => pack.length >= 28 }),
    stubProps(Locs, { query: () => scene as unknown as ReturnType<typeof Locs.query> }),
    stubProps(GroundItems, { query: () => floor as unknown as ReturnType<typeof GroundItems.query> }),
    stubProps(Reach, {
        locOp: async ({ op }) => {
            expect(op).toBe('Search');
            searches++;
            if (counted.size === GEM_ROCKS.length) {
                GameMessages.record('You feel a powerful force picking you up....');
                bookOnFloor = true;
            }
            return 'done';
        }
    })
];

afterAll(() => restore.forEach(fn => fn()));
beforeEach(() => {
    GameMessages.reset();
    pack = GEM_ROCKS.map((gem, slot) => item(gem.id, slot));
    bookOnFloor = false;
    counted = new Set();
    searches = 0;
    eaten = 0;
});

const quiet = (): void => {};
const book = (): boolean => pack.some(entry => entry.id === LQ_ID.BOOK_OF_BINDING);

test('the seventh gem conjures the book', async () => {
    expect(await takeBookOfBinding(quiet)).toBe(true);
    expect(book()).toBe(true);
    expect(searches).toBe(0);
});

test('gems that all counted before stay in the pack, and a search of the rock calls the book', async () => {
    counted = new Set(GEM_ROCKS.map(gem => gem.id));
    expect(await takeBookOfBinding(quiet)).toBe(true);
    expect(book()).toBe(true);
    expect(searches).toBe(1);
});

test('a full pack eats one piece of food for the book', async () => {
    counted = new Set(GEM_ROCKS.map(gem => gem.id));
    pack = [...pack, ...Array.from({ length: 28 - pack.length }, (_, i) => shark(pack.length + i))];
    expect(await takeBookOfBinding(quiet)).toBe(true);
    expect(book()).toBe(true);
    expect(eaten).toBe(1);
});

test('no gem left in the pack and no book on the floor: the rock is searched too', async () => {
    counted = new Set(GEM_ROCKS.map(gem => gem.id));
    pack = [];
    expect(await takeBookOfBinding(quiet)).toBe(true);
    expect(searches).toBe(1);
});

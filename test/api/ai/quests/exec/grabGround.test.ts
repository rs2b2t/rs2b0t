import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';

import Tile from '#/bot/geometry/Tile.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { GroundItems } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { groundItemQuery } from '../../../../lib/groundItemQuery.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';

const ANCHOR = new Tile(3227, 3300, 0);
const FAR = { x: 3255, z: 3288, level: 0 };

interface TestGroundItem {
    name: string;
    distance(): number;
    interact(action: string): Promise<boolean>;
}

let held: number;
let here: { x: number; z: number; level: number };
let ground: TestGroundItem[];
let walks: number;
let waits: number;
let takes: number;

const restoreExec = stubProps(Execution, {
    delayUntil: async (condition: () => boolean): Promise<boolean> => condition(),
    delayTicks: async (ticks: number): Promise<void> => {
        waits += ticks;
    }
});
const restoreGame = stubProps(Game, {
    tile: () => here
});
const restoreInv = stubProps(Inventory, {
    count: (name: string): number => (name.toLowerCase() === 'egg' ? held : 0)
});
const restoreWalk = stubProps(Traversal, {
    walkResilient: async (): Promise<boolean> => {
        walks += 1;
        here = { x: ANCHOR.x, z: ANCHOR.z, level: ANCHOR.level };
        return true;
    }
});
const restoreGround = stubProps(GroundItems, {
    query: () => groundItemQuery(ground) as never
});

afterAll(() => {
    restoreExec();
    restoreGame();
    restoreInv();
    restoreWalk();
    restoreGround();
});

beforeEach(() => {
    held = 0;
    here = { ...FAR };
    ground = [];
    walks = 0;
    waits = 0;
    takes = 0;
});

function eggOnGround(): TestGroundItem {
    return {
        name: 'Egg',
        distance: () => 1,
        interact: async (action: string): Promise<boolean> => {
            expect(action).toBe('Take');
            takes += 1;
            held += 1;
            return true;
        }
    };
}

async function grab(waitIfMissing = false): Promise<boolean> {
    return executeStep(
        { kind: 'grabGround', item: 'Egg', anchor: ANCHOR, waitIfMissing },
        [],
        () => {}
    );
}

describe('grabGround', () => {
    test('Takes a visible egg without walking', async () => {
        here = { x: ANCHOR.x, z: ANCHOR.z, level: 0 };
        ground = [eggOnGround()];
        expect(await grab()).toBe(true);
        expect(takes).toBe(1);
        expect(walks).toBe(0);
        expect(held).toBe(1);
    });

    test('arrival with an empty pen is not success', async () => {
        expect(await grab()).toBe(false);
        expect(walks).toBe(1);
        expect(takes).toBe(0);
        expect(held).toBe(0);
    });

    test('Takes after the walk if the egg is there on re-query', async () => {
        const item = eggOnGround();
        let queries = 0;
        const restoreQuery = stubProps(GroundItems, {
            query: () => {
                queries += 1;
                return groundItemQuery(queries >= 2 ? [item] : []) as never;
            }
        });
        try {
            expect(await grab()).toBe(true);
            expect(walks).toBe(1);
            expect(takes).toBe(1);
            expect(held).toBe(1);
        } finally {
            restoreQuery();
        }
    });

    test('waitIfMissing picks up the egg on its respawn tick', async () => {
        const restore = stubProps(Execution, { delayTicks: async ticks => {
            waits += ticks;
            ground = [eggOnGround()];
        } });
        try {
            expect(await grab(true)).toBe(true);
            expect(takes).toBe(1);
            expect(waits).toBe(1);
        } finally {
            restore();
        }
    });

    test('waitIfMissing delays when the pen is still empty', async () => {
        expect(await grab(true)).toBe(false);
        expect(walks).toBe(1);
        expect(waits).toBe(2);
    });
});

describe('grabGround with a full pack', () => {
    const CABBAGE = { id: 1965, name: 'Cabbage' };
    const TROUT = { id: 333, name: 'Trout' };
    const chosen = QuestFood.name;
    let pack: { id: number; name: string }[];
    let eaten: string[];
    let restore: () => void;

    beforeEach(() => {
        QuestFood.name = 'Trout';
        eaten = [];
        pack = Array.from({ length: 28 }, () => CABBAGE);
        const items = (): InvItem[] => pack.map((item, slot) => {
            const carried = new InvItem({ ...item, count: 1, slot, comId: 0, ops: ['Eat'] });
            carried.interact = async (action: string): Promise<boolean> => {
                eaten.push(`${action} ${item.name}`);
                pack.splice(slot, 1);
                return true;
            };
            return carried;
        });
        restore = stubProps(Inventory, {
            items,
            first: name => items().find(item => item.name === name) ?? null,
            free: () => 28 - pack.length,
            isFull: () => pack.length === 28
        });
    });
    afterEach(() => {
        QuestFood.name = chosen;
        restore();
    });

    test('eats one of the quest food for the slot before the walk', async () => {
        pack[20] = TROUT;
        pack[21] = TROUT;
        await grab();
        expect(eaten).toEqual(['Eat Trout']);
        expect(walks).toBe(1);
    });

    test('without quest food makes no trip and eats nothing the quest may need', async () => {
        const log: string[] = [];
        expect(await executeStep({ kind: 'grabGround', item: 'Egg', anchor: ANCHOR }, [], m => log.push(m))).toBe(false);
        expect(eaten).toEqual([]);
        expect(walks).toBe(0);
        expect(log.join()).toContain('1 free slot needed for Egg');
    });
});

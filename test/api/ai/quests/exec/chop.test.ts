import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chopLogs } from '#/bot/api/ai/quests/defs/treegnome/supplies.js';
import { axeHeld, treeStands } from '#/bot/api/ai/quests/exec/chop.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const ENT = 444;
const LOGS = 1511;
const NEAR = new Tile(2500, 3250, 0);
const FAR = new Tile(2506, 3250, 0);

let restores: (() => void)[] = [];
let axe: string;
let worn: string[];
let logs: number;
let ent: Tile | null;
let event: boolean;
let clicks: Tile[];
let onClick: (at: Tile) => void;

/** The part of the entity query these paths use, over a plain list. */
function query<T>(items: T[]): never {
    let list = items;
    const q = {
        name: () => q, action: () => q, within: () => q,
        where: (f: (item: T) => boolean) => { list = list.filter(f); return q; },
        nearest: () => list[0] ?? null
    };
    return q as never;
}

beforeEach(() => {
    axe = 'Iron axe';
    worn = [];
    logs = 0;
    ent = null;
    event = false;
    clicks = [];
    onClick = () => { logs++; };
    const tree = (at: Tile) => ({ tile: () => at, interact: async () => { clicks.push(at); onClick(at); return true; } });
    restores = [
        stubProps(Inventory, { items: () => [{ name: axe }] as never, countById: id => id === LOGS ? logs : 0 }),
        stubProps(Equipment, { items: () => worn.map(name => ({ name })) as never }),
        stubProps(Locs, { query: () => query([tree(NEAR), tree(FAR)]) }),
        stubProps(Npcs, { query: () => query(ent ? [{ id: ENT, tile: () => ent }] : []) }),
        stubProps(EventSignal, { pending: () => event }),
        stubProps(Sustain, { run: async () => {} }),
        stubProps(Traversal, { walkResilient: async () => true }),
        stubProps(Execution, { delayUntil: async check => check(), delayTicks: async () => {} })
    ];
});
afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

describe('axeHeld', () => {
    test('an axe that chops counts from the pack and the hand', () => {
        expect(axeHeld()).toBe(true);
        axe = 'Knife';
        expect(axeHeld()).toBe(false);
        worn = ['Rune axe'];
        expect(axeHeld()).toBe(true);
    });

    test('a broken axe, a pickaxe and a battleaxe do not', () => {
        for (axe of ['Broken axe', 'Axe handle', 'Iron pickaxe', 'Iron battleaxe']) expect(axeHeld()).toBe(false);
    });
});

test('a tree an Ent stands at is not a tree', () => {
    ent = NEAR;
    expect(treeStands({ tile: () => NEAR } as never)).toBe(false);
    expect(treeStands({ tile: () => FAR } as never)).toBe(true);
});

describe('chopping for Tree Gnome Village', () => {
    test('six logs off the nearest tree', async () => {
        expect(await chopLogs(() => {})).toBe(true);
        expect(clicks).toEqual(Array.from({ length: 6 }, () => NEAR));
    });

    test('the tree beside an Ent is left for the next one', async () => {
        ent = NEAR;
        expect(await chopLogs(() => {})).toBe(true);
        expect(clicks.every(at => at === FAR)).toBe(true);
    });

    // Why: every click on a tree is refused without an axe, and this loop used to go on clicking for good.
    test('an axe that breaks ends the step, so that the quest gets another', async () => {
        onClick = () => { if (++logs === 3) axe = 'Broken axe'; };
        const said: string[] = [];
        expect(await chopLogs(m => said.push(m))).toBe(false);
        expect(clicks.length).toBe(3);
        expect(said).toContain('no axe left to chop with');
    });

    test('an Ent under the axe hands the step back to the event handler', async () => {
        onClick = () => { event = true; };
        expect(await chopLogs(() => {})).toBe(false);
        expect(clicks.length).toBe(1);
    });
});

import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { GroundItems } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { NAV_PURE_WALK, Traversal } from '#/bot/api/walking/Traversal.js';
import { PILE_MS, type DeathPile, type PileItem } from '#/bot/api/ai/quests/engine/deathPile.js';
import { fetchDeathPile, pathTiles } from '#/bot/api/ai/quests/exec/deathPile.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const HERE = new Tile(3110, 3330, 0);
const SCIMITAR: PileItem = { id: 1333, name: 'Rune scimitar', count: 1 };
const WORMS: PileItem = { id: 25, name: 'Red vine worm', count: 2 };
const COINS: PileItem = { id: 995, name: 'Coins', count: 700 };

let state: { now: number; hp: number; arrives: boolean; ground: PileItem[]; pack: Map<number, number>; worn: number[]; log: string[]; stopAfter: number };
let restores: (() => void)[] = [];

function take(id: number): boolean {
    const at = state.ground.findIndex(item => item.id === id);
    const [item] = state.ground.splice(at, 1);
    state.pack.set(id, (state.pack.get(id) ?? 0) + item!.count);
    if (--state.stopAfter === 0) state.hp = 0.2;
    return true;
}

function wear(id: number): boolean {
    state.pack.delete(id);
    state.worn.push(id);
    return true;
}

function groundQuery() {
    let filter = (_item: unknown): boolean => true;
    const query = {
        where: (test: (item: unknown) => boolean) => { filter = test; return query; },
        nearest: () => state.ground.map(item => ({ id: item.id, tile: () => HERE, interact: async () => take(item.id) })).find(filter) ?? null
    };
    return query;
}

beforeEach(() => {
    state = { now: 20_000, hp: 1, arrives: true, ground: [SCIMITAR, { ...WORMS, count: 1 }, { ...WORMS, count: 1 }, COINS], pack: new Map(), worn: [], log: [], stopAfter: -1 };
    restores = [
        stubProps(Date, { now: () => state.now }),
        stubProps(Traversal, { walkResilient: async () => state.arrives }),
        stubProps(GroundItems, { query: groundQuery as never }),
        stubProps(Inventory, {
            countById: id => state.pack.get(id) ?? 0,
            items: () => [...state.pack.keys()].map(id => ({ id, actions: () => id === SCIMITAR.id ? ['Wield', 'Drop'] : ['Drop'], interact: async () => wear(id) })) as never
        }),
        stubProps(Equipment, { items: () => state.worn.map(id => ({ id })) as never }),
        stubProps(Skills, { hpFraction: () => state.hp }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(Execution, { delayUntil: async condition => condition() })
    ];
});
afterEach(() => { for (const restore of restores.reverse()) restore(); });

const pile: DeathPile = { tile: HERE, at: 0, pack: [WORMS, COINS], worn: [SCIMITAR] };
const fetchPile = (): Promise<boolean> => fetchDeathPile(pile, [WORMS, SCIMITAR, COINS], line => state.log.push(line));

test('picks everything up in the given order and puts the gear back on', async () => {
    expect(await fetchPile()).toBe(true);
    expect([...state.pack]).toEqual([[WORMS.id, 2], [COINS.id, 700]]);
    expect(state.worn).toEqual([SCIMITAR.id]);
    expect(state.log).toEqual(['took back 2 Red vine worm, 1 Rune scimitar, 700 Coins']);
});

test('leaves the rest when what killed the account is still there', async () => {
    state.stopAfter = 1;
    expect(await fetchPile()).toBe(true);
    expect([...state.pack]).toEqual([[WORMS.id, 1]]);
});

test('a pile that is gone, or could not be reached, saves nothing', async () => {
    state.ground = [];
    expect(await fetchPile()).toBe(false);
    state.arrives = false;
    expect(await fetchPile()).toBe(false);
    expect(state.log).toEqual(['the pile was gone', 'could not get back to the pile in time']);
});

test('takes nothing once its time is over', async () => {
    state.now = PILE_MS;
    expect(await fetchPile()).toBe(false);
    expect(state.pack.size).toBe(0);
});

test('the way there is measured without a teleport', async () => {
    const paths = [{ ok: true, cost: 74 }, { ok: false }];
    const seen: unknown[] = [];
    restores.push(stubProps(Navigator, { findPath: (async (_from: unknown, _to: unknown, options: unknown) => { seen.push(options); return paths.shift(); }) as never }));
    expect(await pathTiles(HERE, HERE)).toBe(74);
    expect(await pathTiles(HERE, HERE)).toBeNull();
    expect(seen).toEqual([NAV_PURE_WALK, NAV_PURE_WALK]);
});

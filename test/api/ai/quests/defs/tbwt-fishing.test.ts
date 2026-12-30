import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { TB_TILE } from '#/bot/api/ai/quests/defs/tbwt/areas.js';
import { fishKarambwan, fishKarambwanji } from '#/bot/api/ai/quests/defs/tbwt/crafting.js';
import { FishingWorld } from '../fishing.fixture.js';

afterEach(() => mock.restore());
function pack(items: InvItemSnapshot[], free: number) {
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockReturnValue(items);
    spyOn(Inventory, 'free').mockReturnValue(free);
    spyOn(Skills, 'level').mockReturnValue(70);
    spyOn(Traversal, 'walkResilient').mockImplementation(async () => { throw new Error('unexpected trip with an impossible catch'); });
}
const item = (id: number, name: string, slot: number): InvItemSnapshot => ({ id, name, slot, count: 1, comId: 3214, ops: ['Use', null, null, null, 'Drop'] });

test('a loaded vessel in a full pack fails before travelling to the shoal', async () => {
    pack([item(3159, 'Karambwan vessel', 0)], 0);
    const logs: string[] = [];
    expect(await fishKarambwan()(message => logs.push(message))).toBe(false);
    expect(logs.join(' ')).toContain('free inventory slot');
});

test('replacement fishing rejects an account below level 65 before travelling', async () => {
    pack([], 10);
    spyOn(Skills, 'level').mockReturnValue(64);
    const logs: string[] = [];
    expect(await fishKarambwan()(message => logs.push(message))).toBe(false);
    expect(logs.join(' ')).toContain('65 Fishing');
});

test('a zero-size bait request does not report progress', async () => {
    pack([], 0);
    expect(await fishKarambwanji(0)(() => {})).toBe(false);
});

test('a full pack with an incomplete bait batch does not make a fishing trip', async () => {
    pack([item(3150, 'Raw karambwanji', 0)], 0);
    expect(await fishKarambwanji(4)(() => {})).toBe(false);
});

describe('netting Karambwanji', () => {
    const CAST = 'You cast out your net...';
    const SETTLE = 2;
    const WINDOW = Math.ceil(20_000 / 600);
    let world: FishingWorld;

    beforeEach(() => {
        world = new FishingWorld();
        world.spots = [{ index: 4, id: 1174, tile: TB_TILE.KARAMBWANJI_SHOAL.translate(1, 0), ops: ['Net'] }];
    });
    afterEach(() => world.restore());

    const clickTicks = (): number[] => world.clicks.map(click => click.tick);
    const landBait = (ticks: number): void => world.catches(3150, 'Raw karambwanji', ticks);

    test('clicks again after about four seconds when the server does not answer', async () => {
        world.onClick = () => {
            if (world.clicks.length === 1) return;
            world.says(CAST);
            landBait(5);
        };
        expect(await fishKarambwanji(1)(world.log)).toBe(true);
        expect(clickTicks()).toEqual([SETTLE, SETTLE + 7]);
    });

    test('gives up after three windows without a catch', async () => {
        world.onClick = () => world.says(CAST);
        expect(await fishKarambwanji(4)(world.log)).toBe(false);
        expect(clickTicks()).toEqual([SETTLE, SETTLE + WINDOW, SETTLE + 2 * WINDOW]);
        expect(world.logs).toEqual(['nothing caught in three waits at the Karambwanji shoal']);
    });

    test('keeps fishing while the shoal only yields shrimps', async () => {
        world.onClick = () => {
            world.says(CAST);
            if (world.clicks.length === 5) landBait(5);
            else world.catches(317, 'Raw shrimps', 10);
        };
        expect(await fishKarambwanji(1)(world.log)).toBe(true);
        expect(world.clicks).toHaveLength(5);
    });

    test('a catch starts the count of empty windows again', async () => {
        world.onClick = () => {
            world.says(CAST);
            if (world.clicks.length % 3 === 0) landBait(5);
        };
        expect(await fishKarambwanji(2)(world.log)).toBe(true);
        expect(world.clicks).toHaveLength(6);
    });

    test('returns at once for a random event', async () => {
        world.onClick = () => {
            world.says(CAST);
            world.after(6, () => { world.pending = true; });
        };
        expect(await fishKarambwanji(4)(world.log)).toBe(false);
        expect(clickTicks()).toEqual([SETTLE]);
        expect(world.tick).toBe(SETTLE + 6);
    });

    test('stays through a shrimp and drops it after the bait lands', async () => {
        world.onClick = () => {
            world.says(CAST);
            world.catches(317, 'Raw shrimps', 5);
            landBait(12);
        };
        expect(await fishKarambwanji(1)(world.log)).toBe(true);
        expect(clickTicks()).toEqual([SETTLE]);
        expect(world.pack.map(held => held.id)).toEqual([3150]);
    });

    test('makes room at once when shrimps fill the pack', async () => {
        world.capacity = 1;
        world.onClick = () => {
            world.says(CAST);
            if (world.clicks.length === 1) world.catches(317, 'Raw shrimps', 5);
            else landBait(5);
        };
        expect(await fishKarambwanji(1)(world.log)).toBe(true);
        expect(clickTicks()).toEqual([SETTLE, SETTLE + 6]);
    });
});

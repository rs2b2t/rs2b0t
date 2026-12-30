import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type LocSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { recoverStaleCannon, pickUpCannon } from '#/bot/scripts/CannonRanger/cannon.js';
import { CANNON_FULL, CANNON_PARTS } from '#/bot/scripts/CannonRanger/data.js';
import type { CannonContext } from '#/bot/scripts/CannonRanger/types.js';

afterEach(() => mock.restore());

const center = new Tile(2528, 3371, 0);
const otherTile = new Tile(2600, 3350, 0);

function cannonLoc(tile: Tile): LocSnapshot {
    return { id: CANNON_FULL, typecode: 0, name: 'Dwarf multicannon', ops: ['Pick-up'], tile, distance: 1 };
}

function fixture() {
    const state = {
        locs: [cannonLoc(otherTile)] as LocSnapshot[],
        parts: new Map<string | number, number>(),
        logs: [] as string[]
    };
    spyOn(reader, 'locs').mockImplementation(() => state.locs);
    spyOn(reader, 'toLocal').mockReturnValue({ lx: 0, lz: 0 });
    spyOn(Input, 'interactLoc').mockReturnValue(true);
    spyOn(Inventory, 'free').mockReturnValue(10);
    spyOn(Inventory, 'count').mockImplementation(name => state.parts.get(name) ?? 0);
    spyOn(Execution, 'delayUntil').mockImplementation(async predicate => Boolean(await predicate()));
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    const bot = {
        cannonCenter: center,
        stand: center,
        placedAt: 5_000,
        staleCannon: true,
        cannonUnrecoverable: false,
        log: (message: string) => state.logs.push(message),
        requestFinish: () => {}
    } as unknown as CannonContext & { log(message: string): void };
    return { bot, state };
}

test('a failed pickup away from the center keeps placedAt and does not claim success', async () => {
    const { bot, state } = fixture();
    const other = new Loc(state.locs[0]!);

    expect(await pickUpCannon(bot, other)).toBe(false);
    expect(bot.placedAt).toBe(5_000);
    expect(state.locs).toHaveLength(1);
    expect(state.parts.size).toBe(0);
});

test('a pickup only clears placedAt after the cannon vanishes and its parts are recovered', async () => {
    const { bot, state } = fixture();
    const other = new Loc(state.locs[0]!);
    spyOn(Input, 'interactLoc').mockImplementation(() => {
        state.locs = [];
        return true;
    });

    expect(await pickUpCannon(bot, other)).toBe(false);
    expect(bot.placedAt).toBe(5_000);
    expect(state.logs.some(line => line.includes('0/4 parts'))).toBe(true);

    state.parts.clear();
    spyOn(Input, 'interactLoc').mockImplementation(() => {
        for (const part of CANNON_PARTS) state.parts.set(part, 1);
        return true;
    });
    expect(await pickUpCannon(bot, other)).toBe(true);
    expect(bot.placedAt).toBe(0);
    expect(bot.staleCannon).toBe(false);
});

test('a nearby cannon belonging to someone else is never mistaken for a recovery', async () => {
    const { bot, state } = fixture();
    state.locs = [{ ...cannonLoc(center.translate(4, 0)), distance: 4 }];

    expect(await recoverStaleCannon(bot)).toBe(false);
    expect(bot.placedAt).toBe(5_000);
    expect(state.locs).toHaveLength(1);
    expect(state.parts.size).toBe(0);
});

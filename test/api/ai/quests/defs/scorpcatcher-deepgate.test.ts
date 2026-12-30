import { afterEach, describe, expect, spyOn, test } from 'bun:test';

import { SC_TILE } from '#/bot/api/ai/quests/defs/scorpcatcher/areas.js';
import { enterDeepDungeon, leaveDeepDungeon } from '#/bot/api/ai/quests/defs/scorpcatcher/dungeon.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

const spies: { mockRestore(): void }[] = [];

afterEach(() => {
    spies.splice(0).forEach(spy => spy.mockRestore());
});

/** Stands the player on a tile with an empty pack, and lists the walks it is sent on; none of them arrives. */
function standAt(x: number, z: number): Tile[] {
    const walks: Tile[] = [];
    spies.push(
        spyOn(Game, 'tile').mockReturnValue(new Tile(x, z, 0)),
        spyOn(Inventory, 'items').mockReturnValue([]),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            walks.push(dest as Tile);
            return false;
        })
    );
    return walks;
}

// Why: a walk to the prison that ran out of time in the Black Knights' hall left the run at (2905,9715), and the old box called that the far side of the gate: no key was fetched, and every walk to the coffins failed.
describe('Scorpion Catcher deep gate', () => {
    test('a run held up in front of the prison still goes for the key', async () => {
        const walks = standAt(2905, 9715);
        expect(await enterDeepDungeon(() => {})).toBe(false);
        expect(walks).toEqual([SC_TILE.JAIL_DOOR]);
    });

    test('and it has nothing to leave', async () => {
        const walks = standAt(2905, 9715);
        expect(await leaveDeepDungeon(() => {})).toBe(true);
        expect(walks).toEqual([]);
    });

    for (const [where, x, z] of [
        ['the dragon cave', 2905, 9805],
        ['the coffins', 2875, 9799],
        ['the lava corridor', 2888, 9767]
    ] as const) {
        test(`a run in ${where} leaves by the gate`, async () => {
            const walks = standAt(x, z);
            expect(await leaveDeepDungeon(() => {})).toBe(false);
            expect(walks).toEqual([SC_TILE.DEEP_DUNGEON]);
        });
    }

    test('the foot of the ladder is not behind the gate', async () => {
        const walks = standAt(2884, 9798);
        expect(await leaveDeepDungeon(() => {})).toBe(true);
        expect(walks).toEqual([]);
    });
});

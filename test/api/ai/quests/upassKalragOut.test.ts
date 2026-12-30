import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { UP_ITEM, UP_TILE } from '#/bot/api/ai/quests/defs/upass/areas.js';
import { killKalrag } from '#/bot/api/ai/quests/defs/upass/doll.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import type Tile from '#/bot/geometry/Tile.js';

/** Stands the account beside a Kalrag that has just died, the given items in the pack; returns the walks asked for. */
function besideTheDead(ids: number[]) {
    let at: Tile = UP_TILE.KALRAG;
    const asked: Tile[] = [];
    spyOn(Game, 'tile').mockImplementation(() => at as never);
    spyOn(Inventory, 'items').mockImplementation(() =>
        ids.map((id, slot) => new InvItem({ id, slot, count: 1, name: `obj ${id}`, ops: [], comId: 3214 })));
    spyOn(Inventory, 'countById').mockImplementation(id => ids.filter(held => held === id).length);
    const none = { where: () => none, within: () => none, nearest: () => null };
    spyOn(Npcs, 'query').mockReturnValue(none as never);
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Traversal, 'walkResilient').mockImplementation(async to => {
        asked.push(to as Tile);
        at = to as Tile;
        return true;
    });
    return asked;
}

afterEach(() => { mock.restore(); });

describe("the way out of Kalrag's cave", () => {
    test('the account leaves the spiders behind before the step ends', async () => {
        const asked = besideTheDead([UP_ITEM.DOLL.id]);
        expect(await killKalrag(() => {})).toBe(true);
        expect(asked).toEqual([UP_TILE.KALRAG_OUT]);
    });

    test('without the doll it neither fights nor walks', async () => {
        const asked = besideTheDead([]);
        expect(await killKalrag(() => {})).toBe(false);
        expect(asked).toEqual([]);
    });

    test('the way out ends beyond the spiders and on the side of the tunnel', () => {
        const southmostSpawn = 9894;
        const leash = 12;
        expect(UP_TILE.KALRAG_OUT.z).toBeLessThan(southmostSpawn - leash);
        expect(UP_TILE.KALRAG_OUT.z).toBeGreaterThan(UP_TILE.TUNNEL_FROM_DWARVES.z);
    });
});

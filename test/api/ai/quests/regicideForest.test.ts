import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { RG_ITEM, RG_LOC, RG_TILE } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { takeSulphur } from '#/bot/api/ai/quests/defs/regicide/bomb.js';
import { RG_STAGE } from '#/bot/api/ai/quests/defs/regicide/journal.js';
import { besideForest, planRoute, travelTirannwn } from '#/bot/api/ai/quests/defs/regicide/pockets.js';
import { REGICIDE_SEAMS } from '#/bot/api/ai/quests/defs/regicide/seams.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => mock.restore());

describe('crossing one dense forest after another', () => {
    test('every tile a dense forest puts an account down on is known', () => {
        const stands = REGICIDE_SEAMS.filter(seam => seam.kind === 'forest').flatMap(seam => seam.sides.map(side => ({ ...side.stand, level: 0 })));
        expect(stands.length).toBeGreaterThan(0);
        expect(stands.filter(stand => !besideForest(stand))).toEqual([]);
        expect(besideForest(RG_TILE.IORWERTH)).toBe(false);
        expect(besideForest(null)).toBe(false);
    });

    // Why: `p_delay(3)` holds the account from the tick of the crossing on, and an op the server reads before the fourth tick is thrown away.
    test('no op is sent while the server still holds the account from the last forest', async () => {
        const start = new Tile(2188, 3162, 0);
        const dest = new Tile(2188, 3168, 0);
        const legs = planRoute('tyras-camp', 'camp-approach', RG_STAGE.SPOKEN_IORWERTH2)!;
        expect(legs.map(leg => leg.seam.kind)).toEqual(['forest', 'forest']);

        let here = start;
        let tick = 0;
        let heldUntil = 0;
        let sent = 0;
        let lost = 0;
        spyOn(Game, 'tile').mockImplementation(() => here);
        spyOn(reader, 'serverTile').mockImplementation(() => here);
        spyOn(reader, 'worldTile').mockImplementation(() => here);
        spyOn(Sustain, 'run').mockResolvedValue(undefined as never);
        spyOn(Traversal, 'walkResilient').mockImplementation(async tile => Math.abs(tile.x - here.x) + Math.abs(tile.z - here.z) <= 1);
        spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { tick += ticks; });
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => {
            if (condition()) return true;
            tick += 16;
            return condition();
        });
        spyOn(reader, 'locs').mockImplementation(() => legs.map(({ seam }) => ({
            id: seam.locId, tile: new Tile(seam.x, seam.z, 0), ops: ['Enter'], typecode: 0, distance: 1, name: 'Dense forest'
        })));
        spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc) {
            sent++;
            const leg = legs.find(({ seam }) => seam.z === this.tile().z)!;
            if (tick < heldUntil) {
                lost++;
                return true;
            }
            here = new Tile(leg.to.stand.x, leg.to.stand.z, 0);
            heldUntil = tick + 4;
            return true;
        });

        expect(await travelTirannwn(dest, 0, RG_STAGE.SPOKEN_IORWERTH2, () => {})).toBe(true);
        expect({ sent, lost }).toEqual({ sent: 2, lost: 0 });
        expect(tick).toBeGreaterThanOrEqual(heldUntil);
    });
});

describe('takeSulphur', () => {
    /** Three formations beside the swamp, of which only `works` gives a lump. */
    function swamp(works: number, full = false): { taken: number[] } {
        const taken: number[] = [];
        let lumps = 0;
        spyOn(Game, 'tile').mockImplementation(() => RG_TILE.SULPHUR);
        spyOn(reader, 'serverTile').mockImplementation(() => RG_TILE.SULPHUR);
        spyOn(reader, 'worldTile').mockImplementation(() => RG_TILE.SULPHUR);
        spyOn(Execution, 'delayTicks').mockResolvedValue();
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
        spyOn(Inventory, 'isFull').mockReturnValue(full);
        spyOn(Inventory, 'items').mockImplementation(() => Array.from({ length: lumps }, (_, slot) =>
            new InvItem({ id: RG_ITEM.SULPHUR.id, slot, name: 'Sulphur', ops: ['Drop'], count: 1, comId: 3214 })));
        const { x, z } = RG_TILE.SULPHUR;
        spyOn(reader, 'locs').mockReturnValue([RG_LOC.SULPHUR3, RG_LOC.SULPHUR1, RG_LOC.SULPHUR2].map((id, i) => ({
            id, tile: new Tile(x + 3 - i, z, 0), ops: ['Take'], typecode: 0, distance: 3 - i, name: 'Sulphur'
        })));
        spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc) {
            taken.push(this.id);
            if (this.id === works) lumps++;
            return true;
        });
        return { taken };
    }

    test('the nearest formation comes first, and the next one is tried when it gives nothing', async () => {
        const { taken } = swamp(RG_LOC.SULPHUR1);
        expect(await takeSulphur(() => {})).toBe(true);
        expect(taken).toEqual([RG_LOC.SULPHUR2, RG_LOC.SULPHUR1]);
    });

    // Why: `[oploc1,_regicide_sulphar]` is a bare `inv_add`, which drops the lump on the ground when no slot is free.
    test('nothing is broken off for a pack with no slot and no food to eat for one', async () => {
        const { taken } = swamp(RG_LOC.SULPHUR2, true);
        expect(await takeSulphur(() => {})).toBe(false);
        expect(taken).toEqual([]);
    });
});
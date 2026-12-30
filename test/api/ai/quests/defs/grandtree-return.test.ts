import { afterEach, expect, mock, spyOn, test } from 'bun:test';

import { GT_TILE, inStronghold } from '#/bot/api/ai/quests/defs/grandtree/areas.js';
import { femiCart } from '#/bot/api/ai/quests/defs/grandtree/legs.js';
import { Game } from '#/bot/api/game/Game.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { SPIRIT_TREE } from '#/bot/event/webwalk/travelCatalog.js';
import Tile from '#/bot/geometry/Tile.js';

afterEach(() => mock.restore());

const SHIPYARD = new Tile(2999, 3043, 0);

/** Where the leg walks to, in order; Femi herself is out of reach, so a walk to her ends it. */
async function wayIn(from: Tile, village: 'complete' | 'notStarted', treesWork = true): Promise<{ ok: boolean; walks: string[] }> {
    let here = from;
    const walks: string[] = [];
    spyOn(Game, 'tile').mockImplementation((() => here) as never);
    spyOn(Quests, 'status').mockImplementation(((name: string) => name === 'Tree Gnome Village' ? village : 'inProgress') as never);
    spyOn(Traversal, 'walkResilient').mockImplementation((async (dest: Tile, opts: { avoidZones?: unknown[] }) => {
        const toTree = dest === GT_TILE.spiritTree;
        walks.push(toTree ? `spirit tree${opts.avoidZones?.length ? ', not through the gate' : ''}` : dest === GT_TILE.femi ? 'Femi' : `${dest.x},${dest.z}`);
        if (!toTree || !treesWork) return false;
        here = dest;
        return true;
    }) as never);
    const ok = await femiCart(() => {});
    mock.restore();
    return { ok, walks };
}

test('the spirit trees bring an account with Tree Gnome Village done back inside', async () => {
    expect(await wayIn(SHIPYARD, 'complete')).toEqual({ ok: true, walks: ['spirit tree, not through the gate'] });
});

test('everybody else goes to Femi as before', async () => {
    expect((await wayIn(SHIPYARD, 'notStarted')).walks).toEqual(['Femi']);
});

test('Femi stays the way in when the trees did not work out, and for an account beside her', async () => {
    expect((await wayIn(SHIPYARD, 'complete', false)).walks).toEqual(['spirit tree, not through the gate', 'Femi']);
    expect((await wayIn(new Tile(2461, 3350, 0), 'complete')).walks).toEqual(['Femi']);
});

test('the tile is the spirit tree of the walker, and it lies in the stronghold', () => {
    expect(GT_TILE.spiritTree).toMatchObject(SPIRIT_TREE.stronghold);
    expect(inStronghold(GT_TILE.spiritTree)).toBe(true);
    expect(inStronghold(GT_TILE.femi)).toBe(false);
});

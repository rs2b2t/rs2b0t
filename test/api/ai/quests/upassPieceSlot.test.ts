import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { killPaladin } from '#/bot/api/ai/quests/defs/upass/area2.js';
import { UP_ITEM, UP_NPC, UP_TILE } from '#/bot/api/ai/quests/defs/upass/areas.js';
import { slotForPiece } from '#/bot/api/ai/quests/defs/upass/room.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { GroundItems } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';

const SHARK = 385;
const TROUT = 333;
const SPADE = 952;
const NAMES: Record<number, string> = { [SHARK]: 'Shark', [TROUT]: 'Trout', [SPADE]: 'Spade' };

/** A pack of 28 that loses the item clicked; returns the ids left and the clicks. */
function fakePack(ids: number[]) {
    const pack = [...ids];
    const clicks: string[] = [];
    spyOn(Inventory, 'items').mockImplementation(() =>
        pack.map((id, slot) => new InvItem({ id, slot, count: 1, name: NAMES[id] ?? `obj ${id}`, ops: ['Eat', 'Drop'], comId: 3214 })));
    spyOn(Inventory, 'free').mockImplementation(() => 28 - pack.length);
    spyOn(Inventory, 'countById').mockImplementation(id => pack.filter(held => held === id).length);
    spyOn(InvItem.prototype, 'interact').mockImplementation(function (this: InvItem, op: string) {
        clicks.push(`${op} ${this.id}`);
        pack.splice(this.slot, 1);
        return true;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    return { pack, clicks };
}

const full = (...first: number[]): number[] => [...first, ...Array<number>(28 - first.length).fill(SHARK)];

afterEach(() => { mock.restore(); });

describe('a slot for a piece of the Underground Pass', () => {
    test('a full pack gives up the food that heals least, and only one', async () => {
        const { pack, clicks } = fakePack(full(SPADE, TROUT));
        expect(await slotForPiece('the coat of arms', () => {})).toBe(true);
        expect(clicks).toEqual([`Eat ${TROUT}`]);
        expect(pack).toHaveLength(27);
    });

    test('a pack with room is left alone', async () => {
        const { clicks } = fakePack([SPADE, SHARK]);
        expect(await slotForPiece('the coat of arms', () => {})).toBe(true);
        expect(clicks).toEqual([]);
    });

    test('a full pack without food says so and drops nothing', async () => {
        const { clicks } = fakePack(Array<number>(28).fill(SPADE));
        const log: string[] = [];
        expect(await slotForPiece('the coat of arms', line => { log.push(line); })).toBe(false);
        expect(clicks).toEqual([]);
        expect(log.join()).toContain('no slot for the coat of arms');
    });
});

test('a coat of arms left on the shelf is taken with a slot for it, and its paladin is not fought again', async () => {
    const { pack, clicks } = fakePack(full(UP_ITEM.BADGE_JERRO.id, UP_ITEM.BADGE_CARL.id));
    spyOn(Game, 'tile').mockReturnValue(UP_TILE.PALADINS as never);
    let wanted: (item: { id: number }) => boolean = () => false;
    const takes: number[] = [];
    const drop = { id: UP_ITEM.BADGE_HARRY.id, interact: async () => {
        takes.push(pack.length);
        if (pack.length < 28) pack.push(UP_ITEM.BADGE_HARRY.id);
        return true;
    } };
    const floor = { where: (rule: typeof wanted) => { wanted = rule; return floor; }, within: () => floor, nearest: () => (wanted(drop) ? drop : null) };
    spyOn(GroundItems, 'query').mockReturnValue(floor as never);
    const npcs = spyOn(Npcs, 'query');

    const killed = new Set<number>();
    expect(await killPaladin(() => {}, killed)).toBe(true);
    expect(takes).toEqual([27]);
    expect(clicks).toEqual([`Eat ${SHARK}`]);
    expect(killed.has(UP_NPC.PALADIN_HARRY)).toBe(true);
    expect(npcs).not.toHaveBeenCalled();
});

import { afterEach, expect, test } from 'bun:test';

import { CRATE_HUB, EW_ITEM } from '#/bot/api/ai/quests/defs/elementalworkshop/areas.js';
import { searchCratesFor } from '#/bot/api/ai/quests/defs/elementalworkshop/workshop.js';
import { QUEST_FOOD_ITEMS } from '#/bot/api/ai/quests/food.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { GroundItems } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const restores: (() => void)[] = [];
afterEach(() => {
    while (restores.length > 0) {
        restores.pop()?.();
    }
});

const FOOD = QUEST_FOOD_ITEMS[0].id;
const PACK_SLOTS = 28;

/** The crates as the server plays them: each gives once, and what a full pack cannot take falls to the floor. */
function workshop(options: { free: number; undroppable?: boolean; onFloor?: () => void }) {
    const pack: number[] = Array.from({ length: PACK_SLOTS - options.free }, () => options.undroppable ? EW_ITEM.COAL.id : FOOD);
    const floor: number[] = [];
    const searches: number[] = [];
    const remove = (id: number) => pack.splice(pack.indexOf(id), 1);
    const give = (id: number, text: string) => ({
        name: 'Crate', tile: () => CRATE_HUB,
        given: false,
        interact(): boolean {
            searches.push(id);
            if (this.given) {
                GameMessages.record('It\'s empty.');
                return true;
            }
            this.given = true;
            if (options.onFloor && id === EW_ITEM.LEATHER.id) pack.push(EW_ITEM.COAL.id);
            if (pack.length < PACK_SLOTS) {
                pack.push(id);
            } else {
                floor.push(id);
                options.onFloor?.();
            }
            GameMessages.record(text);
            return true;
        }
    });
    const crates = [give(EW_ITEM.NEEDLE.id, 'You find a needle.'), give(EW_ITEM.LEATHER.id, 'You find some leather.')];
    const locs = (found: unknown[]) => {
        const q = { name: (n: string) => locs(n === 'Crate' ? crates : []), action: () => q, within: () => q, withinOf: () => q, results: () => found };
        return q;
    };
    const ground = {
        where: (keep: (g: { id: number }) => boolean) => ({
            within: () => ({
                nearest: () => {
                    const id = floor.find(id => keep({ id }));
                    return id === undefined ? null : {
                        id,
                        name: 'find',
                        interact: () => {
                            if (pack.length < PACK_SLOTS) {
                                pack.push(...floor.splice(floor.indexOf(id), 1));
                            }
                            return true;
                        }
                    };
                }
            })
        })
    };
    restores.push(
        stubProps(Game, { tile: () => CRATE_HUB }),
        stubProps(Execution, { delayTicks: async () => {}, delayUntil: async (check: () => boolean) => check() }),
        stubProps(Inventory, {
            isFull: () => pack.length >= PACK_SLOTS, free: () => PACK_SLOTS - pack.length,
            items: () => pack.map(id => ({ id, name: String(id), count: 1, actions: () => id === FOOD ? ['Eat', 'Drop'] : ['Drop'], interact: () => { remove(id); return true; } })) as never
        }),
        stubProps(Locs, { query: () => locs([]) as never }),
        stubProps(GroundItems, { query: () => ground as never })
    );
    return { pack, floor, searches };
}

const WANT = { bowl: false, leather: true, needle: true };

test('a pack with one free slot takes both the needle and the leather', async () => {
    const { pack, floor } = workshop({ free: 1 });
    expect(await searchCratesFor(WANT, () => {})).toBe(true);
    expect(floor).toEqual([]);
    expect(pack).toContain(EW_ITEM.NEEDLE.id);
    expect(pack).toContain(EW_ITEM.LEATHER.id);
    expect(pack.filter(id => id === FOOD)).toHaveLength(26);
});

test('a find that fell to the floor is taken once there is room', async () => {
    const world: { pack: number[]; floor: number[] } = workshop({ free: 2, undroppable: true, onFloor: () => world.pack.splice(0, 1) });
    expect(await searchCratesFor(WANT, () => {})).toBe(true);
    expect(world.floor).toEqual([]);
    expect(world.pack).toContain(EW_ITEM.LEATHER.id);
});

test('a full pack with no disposable loot keeps the weapon and skips the search', async () => {
    const { pack, searches } = workshop({ free: 0, undroppable: true });
    pack[0] = 1333;
    const before = [...pack];
    expect(await searchCratesFor(WANT, () => {})).toBe(false);
    expect(searches).toEqual([]);
    expect(pack).toEqual(before);
});

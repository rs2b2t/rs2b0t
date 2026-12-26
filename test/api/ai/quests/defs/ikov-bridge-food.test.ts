import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { IKOV_NAME, IKOV_OBJ, IKOV_TILE } from '#/bot/api/ai/quests/defs/ikov/areas.js';
import { crossBridge } from '#/bot/api/ai/quests/defs/ikov/dungeon.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';

const SHARK = 385;
const TROUT = 333;
const NAMES: Record<number, string> = { [SHARK]: 'Shark', [TROUT]: 'Trout', [IKOV_OBJ.KNIFE]: 'Knife' };
const GRAMS: Record<number, number> = { [SHARK]: 650, [TROUT]: 350, [IKOV_OBJ.KNIFE]: 454 };
/** The boots of lightness take 10 pounds off. */
const BOOTS = -4536;

/** An account in the boots at the east bank of the bridge; `lands` is whether a click on food is taken. */
function atTheBridge(ids: number[], lands = true) {
    const slots: (number | null)[] = [...ids];
    const pack = (): number[] => slots.filter(id => id !== null);
    const clicks: string[] = [];
    const steps: unknown[] = [];
    let here = IKOV_TILE.BRIDGE_EAST;
    spyOn(Game, 'tile').mockImplementation(() => here as never);
    spyOn(Game, 'weight').mockImplementation(() => Math.trunc(pack().reduce((sum, id) => sum + GRAMS[id]!, BOOTS) / 1000));
    spyOn(Equipment, 'contains').mockImplementation(name => name === IKOV_NAME.BOOTS);
    spyOn(Equipment, 'items').mockReturnValue([{ id: IKOV_OBJ.BOOTS, name: IKOV_NAME.BOOTS, slot: 10, count: 1 }] as never);
    spyOn(Inventory, 'items').mockImplementation(() =>
        slots.flatMap((id, slot) => id === null ? [] : [new InvItem({ id, slot, count: 1, name: NAMES[id]!, ops: ['Eat', 'Drop'], comId: 3214 })]));
    spyOn(InvItem.prototype, 'interact').mockImplementation(function (this: InvItem, op: string) {
        clicks.push(`${op} ${this.id}`);
        if (lands) {
            slots[this.slot] = null;
        }
        return true;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true as never);
    spyOn(DirectNavigator, 'walkTo').mockImplementation(async step => {
        steps.push(step);
        here = IKOV_TILE.BRIDGE_WEST;
        return true as never;
    });
    return { pack, clicks, steps };
}

const sharks = (n: number): number[] => Array<number>(n).fill(SHARK);

afterEach(() => { mock.restore(); });

describe('the food on the lava bridge', () => {
    test('a pack that is light enough keeps all its food', async () => {
        const { clicks, steps } = atTheBridge([IKOV_OBJ.KNIFE, ...sharks(4)]);
        expect(await crossBridge(true, () => {})).toBe(true);
        expect(clicks).toEqual([]);
        expect(steps).toHaveLength(1);
    });

    test('food too many is eaten, the least healing first, and no more than the weight asks for', async () => {
        const { pack, clicks, steps } = atTheBridge([IKOV_OBJ.KNIFE, TROUT, ...sharks(8)]);
        expect(await crossBridge(true, () => {})).toBe(true);
        expect(clicks[0]).toBe(`Eat ${TROUT}`);
        expect(clicks.slice(1).every(click => click === `Eat ${SHARK}`)).toBe(true);
        expect(pack()).toEqual([IKOV_OBJ.KNIFE, ...sharks(4)]);
        expect(steps).toHaveLength(1);
    });

    test('a pack that is heavy without food is refused, and nothing is dropped', async () => {
        const { pack, clicks, steps } = atTheBridge(Array<number>(12).fill(IKOV_OBJ.KNIFE));
        const log: string[] = [];
        expect(await crossBridge(true, line => { log.push(line); })).toBe(false);
        expect(clicks).toEqual([]);
        expect(pack()).toHaveLength(12);
        expect(steps).toEqual([]);
        expect(log.join()).toContain('gives way');
    });

    test('a bite that does not land ends the meal instead of clicking on', async () => {
        const { clicks, steps } = atTheBridge([IKOV_OBJ.KNIFE, ...sharks(9)], false);
        expect(await crossBridge(true, () => {})).toBe(false);
        expect(clicks).toHaveLength(1);
        expect(steps).toEqual([]);
    });
});

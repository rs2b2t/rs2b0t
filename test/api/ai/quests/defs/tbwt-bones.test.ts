import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { burnJogreBones } from '#/bot/api/ai/quests/defs/tbwt/crafting.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Input } from '#/bot/input/Input.js';
import AIOQuester from '#/bot/scripts/AIOQuester/AIOQuester.js';

const previousHook = Sustain.hook;
afterEach(() => { mock.restore(); Sustain.set(previousHook); });

function burn(dropAt = Infinity) {
    const quest = new AIOQuester();
    quest['runningId'] = 'tbwt';
    const tile = { x: 2916, z: 3060, level: 0 };
    const state = { tick: 103641, hp: 39 };
    const changes = new Map([
        [103652, -3], [103664, -3], [103670, -3], [103682, -5], [103695, -7],
        [103706, -5], [103719, -4], [103723, 1], [103748, -1], [103755, -4], [103773, -5]
    ]);
    const item = (id: number, name: string, slot: number, ops: string[] = []) => ({ id, name, slot, count: 1, comId: 3214, ops });
    const pack = [item(3125, 'Jogre bones', 0), item(590, 'Tinderbox', 1), ...[2, 3, 4].map(slot => item(379, 'Lobster', slot, ['Eat']))];
    const burnt = item(3127, 'Burnt jogre bones', 0, ['Take']);
    const wait = async (done: () => boolean, ticks: number) => {
        for (let i = 0; i < ticks && !done(); i++) {
            state.tick++;
            state.hp += changes.get(state.tick) ?? 0;
        }
        return done();
    };
    spyOn(performance, 'now').mockImplementation(() => state.tick * 600);
    spyOn(Execution, 'delayUntil').mockImplementation((done, ms = 6000) => wait(done, Math.ceil(ms / 600)));
    spyOn(Execution, 'delayUntilTicks').mockImplementation(wait);
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { await wait(() => false, ticks); });
    spyOn(EventSignal, 'pending').mockImplementation(() => state.hp <= 0);
    spyOn(reader, 'worldTile').mockReturnValue(tile);
    spyOn(reader, 'inCombat').mockReturnValue(true);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventory').mockReturnValue(pack);
    spyOn(reader, 'groundItems').mockImplementation(() => state.tick >= dropAt ? [{ ...burnt, tile, distance: 0 }] : []);
    spyOn(reader, 'toLocal').mockReturnValue({ lx: 50, lz: 50 });
    spyOn(Skills, 'level').mockReturnValue(39);
    spyOn(Skills, 'effective').mockImplementation(() => state.hp);
    spyOn(Input, 'useItemOnItem').mockImplementation(() => { pack.shift(); return true; });
    spyOn(Input, 'heldOp').mockImplementation((id, slot) => {
        if (id !== 379 || state.hp <= 0) return false;
        pack.splice(pack.findIndex(i => i.slot === slot), 1);
        state.hp += 12;
        return true;
    });
    spyOn(Input, 'takeObj').mockImplementation(() => { pack.push(burnt); return true; });
    Sustain.set(() => quest.eatOnce());
    return state;
}

test('survives the Jogre hits while waiting out a failed burn', async () => {
    const state = burn();
    expect(await burnJogreBones(() => {})).toBe(false);
    expect({ hp: state.hp, food: Inventory.count(379) }).toEqual({ hp: 36, food: 0 });
    expect(state.tick).toBe(103796);
});

test('takes the burnt bones as soon as they appear', async () => {
    const state = burn(103690);
    expect(await burnJogreBones(() => {})).toBe(true);
    expect(Inventory.contains(3127)).toBe(true);
    expect(state.tick).toBe(103690);
});

test('yields to a quest interrupt during the burn', async () => {
    const state = burn(103690);
    spyOn(EventSignal, 'pending').mockImplementation(() => state.tick >= 103660);
    expect(await burnJogreBones(() => {})).toBe(false);
    expect(state.tick).toBe(103660);
});

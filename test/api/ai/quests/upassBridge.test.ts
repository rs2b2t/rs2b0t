import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader, type InvItemSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { decide } from '#/bot/api/ai/quests/defs/upass/index.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';
import { counts } from './upass.fixture.js';

afterEach(() => mock.restore());

function atBridge(ranged?: number): QuestSnapshot {
    return {
        journal: 'inProgress', stage: 1, progress: { stage: 1, flags: new Set(['started', 'arrowParts']) },
        tile: new Tile(2451, 9717), noProgress: 8, bankKnown: true, bankCoins: 2085566, ranged,
        inv: new Map([['maple longbow', 1]]),
        invIds: counts([[995, 930], [954, 3], [882, 9], 590, 952, 1925, [379, 8], 851]),
        worn: new Set(['adamant dagger', 'bronze fire arrows']), wornIds: new Set([1159, 1211, 1123, 1073, 942])
    };
}

const item = (id: number, slot: number): InvItemSnapshot => ({ id, slot, count: 1, name: String(id), comId: 1, ops: ['Wield'] });

test('a dispatched Wield that leaves the dagger equipped fails the bridge step', async () => {
    const snap = atBridge();
    spyOn(reader, 'inventory').mockReturnValue([item(851, 0)]);
    spyOn(reader, 'equipment').mockReturnValue([item(1211, 3), item(942, 13)]);
    spyOn(Input, 'heldOp').mockReturnValue(true);
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    const step = decide(snap);
    if (step.kind !== 'custom') throw new Error(step.kind);
    expect(step.name).toBe('wield the bow and the lit arrow');
    expect(await step.run(() => {})).toBe(false);
});

test.each([true, false])('below 30 Ranged we leave for a usable bow (journal flags available %j)', flags => {
    const snap = atBridge(25);
    if (!flags) snap.progress = undefined;
    expect(decide(snap)).toMatchObject({ name: expect.stringContaining('leave the underground pass') });
    snap.tile = new Tile(2436, 3315);
    expect(decide(snap)).toMatchObject({ name: expect.stringContaining('return to East Ardougne') });
});

test('the mainland kit skips unusable packed and banked bows', () => {
    const snap = atBridge(25);
    snap.tile = new Tile(2655, 3283);
    snap.invIds = new Map(snap.invIds).set(882, 10);
    snap.bankIds = counts([859, 843]);
    expect(decide(snap)).toMatchObject({ kind: 'withdraw', items: [{ id: 843, qty: 1 }] });
    snap.bankIds = counts([859]);
    expect(decide(snap)).toMatchObject({ kind: 'buy', item: 'Shortbow' });
});

test.each([[25, 841], [30, 851]])('at %i Ranged the bridge equips bow %i and keeps the lit arrow worn', async (ranged, expected) => {
    const snap = atBridge(ranged);
    snap.invIds = new Map(snap.invIds).set(841, 1);
    let weapon = 1211;
    spyOn(reader, 'inventory').mockReturnValue([item(851, 0), item(841, 1)]);
    spyOn(reader, 'equipment').mockImplementation(() => [item(weapon, 3), item(942, 13)]);
    spyOn(Input, 'heldOp').mockImplementation(id => {
        weapon = id;
        return true;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    const step = decide(snap);
    if (step.kind !== 'custom') throw new Error(step.kind);
    expect(await step.run(() => {})).toBe(true);
    expect(weapon).toBe(expected);
    expect(decide({ ...snap, wornIds: new Set([weapon, 942]) })).toMatchObject({ name: expect.stringContaining('stay rope') });
});

test('a worn bow still needs the lit arrow to reach the quiver', async () => {
    const snap = atBridge(30);
    snap.wornIds = new Set([851]);
    snap.invIds = counts([942]);
    spyOn(reader, 'inventory').mockReturnValue([item(942, 0)]);
    spyOn(reader, 'equipment').mockReturnValue([item(851, 3)]);
    spyOn(Input, 'heldOp').mockReturnValue(true);
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    const step = decide(snap);
    if (step.kind !== 'custom') throw new Error(step.kind);
    expect(await step.run(() => {})).toBe(false);
});

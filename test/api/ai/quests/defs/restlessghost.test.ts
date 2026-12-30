import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decide } from '#/bot/api/ai/quests/defs/restlessghost.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import * as primitives from '#/bot/api/ai/quests/exec/primitives.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { GroundItem } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Loc } from '#/bot/api/locs/Locs.js';

const snap = (journal: string, inv: string[] = [], worn: string[] = []): QuestSnapshot => ({
    journal: journal as QuestSnapshot['journal'],
    inv: new Map(inv.map(n => [n, 1])),
    worn: new Set(worn),
    noProgress: 0,
    bankCoins: 0,
    bankKnown: true,
    bank: new Map(),
    bankIds: new Map()
});

describe('restlessghost decide', () => {
    test('ends and start', () => {
        expect(decide(snap('complete')).kind).toBe('done');
        const s = decide(snap('notStarted'));
        expect(s.kind === 'talk' && s.stop.npc).toBe('Father Aereck');
    });
    test('no amulet anywhere -> Urhney (also the lost-amulet recovery)', () => {
        const s = decide(snap('inProgress'));
        expect(s.kind === 'talk' && s.stop.npc).toBe('Father Urhney');
    });
    test('reads an unknown bank before asking Urhney to replace an amulet', () => {
        expect(decide({ ...snap('inProgress'), bankKnown: false })).toMatchObject({ kind: 'scanBank' });
    });
    test('withdraws the banked amulet by ID, then equips it', () => {
        const banked = { ...snap('inProgress'), bankIds: new Map([[552, 1]]) };
        expect(decide(banked)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Ghostspeak amulet', id: 552, qty: 1 }] });
        expect(decide({ ...banked, inv: new Map([['ghostspeak amulet', 1]]) })).toEqual({ kind: 'equip', item: 'Ghostspeak amulet' });
    });
    test('a held or worn amulet does not cause a bank scan', () => {
        expect(decide({ ...snap('inProgress', ['ghostspeak amulet']), bankKnown: false }).kind).toBe('equip');
        const step = decide({ ...snap('inProgress', [], ['ghostspeak amulet']), bankKnown: false });
        expect(step.kind === 'custom' && step.name).toBe('ghost + skull');
    });
    test('amulet in pack but not worn -> equip', () => {
        expect(decide(snap('inProgress', ['ghostspeak amulet'])).kind).toBe('equip');
    });
    test('amulet worn, no skull -> ghost+skull custom', () => {
        const s = decide(snap('inProgress', [], ['ghostspeak amulet']));
        expect(s.kind === 'custom' && s.name).toBe('ghost + skull');
    });
    test('skull held -> return-to-coffin custom (works regardless of worn state)', () => {
        const s = decide(snap('inProgress', ['skull'], ['ghostspeak amulet']));
        expect(s.kind === 'custom' && s.name).toBe('return skull');
    });
});

describe('ghost + skull', () => {
    afterEach(() => mock.restore());

    for (const { scene, op, present } of [
        { scene: 'the ghost expired while the coffin stayed open', op: 'Close', present: false },
        { scene: 'the coffin is shut', op: 'Open', present: false },
        { scene: 'the ghost is already there', op: 'Close', present: true }
    ]) {
        test(`collects the skull when ${scene}`, async () => {
            const tile = { x: 3250, z: 3194, level: 0 };
            const step = decide({ ...snap('inProgress', ['coins'], ['ghostspeak amulet']), tile });
            if (step.kind !== 'custom') throw new Error('expected ghost + skull');
            let ticks = 0;
            let visibleAt = present ? 0 : Infinity;
            const actions: string[] = [];
            spyOn(reader, 'worldTile').mockReturnValue(tile);
            const walk = primitives.walkWithHops;
            spyOn(primitives, 'walkWithHops').mockImplementation(async (dest, ...args) =>
                dest.z >= 5000 ? dest.x === 3120 && dest.z === 9565 : walk(dest, ...args));
            spyOn(reader, 'locs').mockReturnValue([{
                id: op === 'Open' ? 2145 : 2146, typecode: 0, name: 'Coffin', ops: [op, 'Search'],
                tile: { x: 3249, z: 3192, level: 0 }, distance: 2
            }]);
            spyOn(Loc.prototype, 'interact').mockImplementation(action => {
                actions.push(action);
                if (action === op) visibleAt = ticks + 3;
                return action === op;
            });
            spyOn(Execution, 'delayTicks').mockImplementation(async n => { ticks += n; });
            spyOn(reader, 'npcs').mockImplementation(() => ticks < visibleAt ? [] : [{
                id: 457, index: 1, name: 'Restless ghost', ops: ['Talk-to'], distance: 1,
                tile: { x: 3249, z: 3194, level: 0 }, anim: -1, level: 0, size: 1,
                inCombat: false, health: 0, totalHealth: 0, faceEntity: -1
            }]);
            spyOn(primitives, 'talkThrough').mockImplementation(async name => {
                actions.push(name);
                return ticks >= visibleAt;
            });
            spyOn(reader, 'groundItems').mockReturnValue([{
                id: 553, name: 'Skull', ops: ['Take'], count: 1, distance: 1, tile: { x: 3120, z: 9565, level: 0 }
            }]);
            spyOn(GroundItem.prototype, 'interact').mockImplementation(action => { actions.push(action); return true; });
            spyOn(Inventory, 'contains').mockImplementation(name => name === 'Skull' && actions.includes('Take'));
            spyOn(Execution, 'delayUntil').mockImplementation(async predicate => predicate());

            expect(await step.run(() => {})).toBe(true);
            expect(actions).toEqual([...(present ? [] : [op]), 'Restless ghost', 'Take']);
        });
    }
});

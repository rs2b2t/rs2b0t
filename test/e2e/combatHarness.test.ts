import { expect, test } from 'bun:test';

import { assertIsolatedBase } from '../../e2e/lib/dartFixture.js';
import { dartRestock } from '../../e2e/lib/dartProof.js';
import { checkBudget, StarveCheck, verifyDustyKey } from '../../e2e/lib/jiveMilestones.js';
import { readCombat, type CombatApi } from '../../e2e/lib/jiveSample.js';

test('dart fixtures reject the live proxy, remote servers, privileged ports and invalid budgets', () => {
    for (const url of ['https://example.org:8995', 'http://localhost:8081', 'http://[::1]:8081', 'http://127.0.0.1:80', 'file:///tmp/bot']) {
        expect(() => assertIsolatedBase(url, 5)).toThrow();
    }
    const base = 'http://127.0.0.1:8995';
    expect(() => assertIsolatedBase(base, 0)).toThrow();
    expect(assertIsolatedBase(base, 5).origin).toBe(base);
});

test('only RockCrab allows separate withdraw and equip logs', () => {
    const observed = (...messages: string[]) => ({ tile: null, logs: messages.map(msg => ({ level: 'info', time: 1, msg })) });
    const combined = 'withdrew 80 Bronze dart — 80 equipped';
    const separate = observed('withdrew 80 Bronze dart', 'equipped Bronze dart — 80 ready');
    expect(dartRestock(separate, 80, true)?.equippedLog).toBe(separate.logs[1].msg);
    expect(dartRestock(separate, 80, false)).toBeNull();
    expect(dartRestock(observed(combined), 80, false)).not.toHaveProperty('equippedLog');
    expect(dartRestock(observed(combined), 0, true)).toBeNull();
    expect(() => dartRestock(observed('withdrew and wielded Bronze dart', combined), 80, true)).toThrow('durable weapon');
});

test('milestone clocks start at the previous completed step and stop at the first missing one', () => {
    const chain = [['key', 1000], ['gate', 2000], ['kill', 500]] as const;
    const met = { key: { atMs: 800, note: 'found key' } };
    const s = { tile: null, status: 'walking' };
    checkBudget(chain, met, 2800, s);
    expect(() => checkBudget(chain, met, 2801, s)).toThrow("milestone 'gate'");
});

test('cold key requires a bank read, one fight and one pickup while banked key skips both', () => {
    const counters = { bankReads: 1, bankOpens: 0, jailerFights: 1, jailKeyPickups: 1 };
    const seen: string[] = [];
    const mark = (key: string) => seen.push(key);
    verifyDustyKey(false, 'done', counters, mark);
    expect(seen).toEqual(['key', 'coldkey']);
    expect(() => verifyDustyKey(false, 'done', { ...counters, bankReads: 0 }, mark)).toThrow('no log line');
    expect(() => verifyDustyKey(false, 'done', { ...counters, jailKeyPickups: 2 }, mark)).toThrow('2 Jail key');
    expect(() => verifyDustyKey(true, 'done', counters, mark)).toThrow('banked Dusty key');
});

test('starvation waits for a safe sample and credits only the requested hit within its grace period', async () => {
    const commands: string[] = [];
    const starve = new StarveCheck(Date.now(), 12, 30, async value => { commands.push(value); });
    const s = { hp: 90, maxHp: 100, food: 2, law: 0, trips: 1, bankOpen: false, tile: null, status: 'fighting' };
    const trigger = { inside: true, clean: true, restore: ['dusty_key 1', 'lawrune 1'], announce() {} };
    await starve.trigger(s, 0, { ...trigger, clean: false });
    await starve.trigger({ ...s, bankOpen: true }, 1, trigger);
    expect(commands).toEqual([]);
    await starve.trigger(s, 2, trigger);
    await starve.trigger(s, 3, trigger);
    expect(commands).toEqual(['~clearinv inv', 'give dusty_key 1', 'give lawrune 1', '~hit 35']);
    const at = starve.record!.hitAt!;
    expect(starve.explain(10, at)).toBe(10);
    expect(starve.explain(30, at + 2500)).toBe(25);
    expect(starve.explain(1, at + 2500)).toBe(0);
    expect(() => starve.check(s, 900_003, {}, () => {})).toThrow('never reached the bank');
});

test('combat sampling preserves scenario evidence without collecting unrelated fields', () => {
    const npc = { id: 1, index: 2, name: 'Blue dragon', distance: () => 3, targetsMe: () => true, health: 20, totalHealth: 100 };
    const api: CombatApi = {
        rs2b0t: { host: { tickCount: 5 }, runner: { state: 'running', bot: { killsTotal: 2 }, ctx: { log: [], watchdogHold: 'random event: maze' } } },
        __rs2b0t: {
            Bank: { isOpen: () => false },
            Equipment: { items: () => [], contains: () => false, equip: async () => true },
            Game: { tile: () => null },
            Inventory: { count: () => 1, countById: () => 2 },
            Npcs: { all: () => [npc] },
            Players: { query: () => ({ results: () => [] }) },
            Skills: { effective: () => 90, level: () => 99, xp: () => 123 },
            reader: { chat: () => [{ text: 'Poisoned' }] }
        }
    };
    const probe = { food: 'Lobster', law: 'Law rune', target: npc.name };
    const keys = { ...probe, dustyId: 1590, jailKeyId: 1591 };
    const demon = readCombat({ ...keys, target: 'Black Demon', blue: npc.name }, api);
    expect(demon).toMatchObject({ kills: 2, adults: 0, nonTargetAttackers: [{ id: 1, index: 2, name: npc.name, distance: 3 }], randomEvent: 'random event: maze' });
    const dragon = readCombat({ ...keys, wizard: null, casketId: 0, filler: null, baby: null, superanti: [[2448, 4]] }, api);
    expect(dragon).toMatchObject({ adults: 1, superanti: 8, babies: [], wizards: { count: 0, near: -1 } });
    expect(dragon).not.toHaveProperty('nonTargetAttackers');
    const kbd = readCombat({ ...probe, doses: ['Superantipoison(4)'], poison: 'poisoned' }, api);
    expect(kbd).toMatchObject({ dragons: 1, dragonDist: 3, dragonHealth: 20, magicXp: 123, poisonChat: 1 });
    expect(kbd).not.toHaveProperty('jailKey');
});

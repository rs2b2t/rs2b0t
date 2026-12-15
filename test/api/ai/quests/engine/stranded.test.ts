import { describe, expect, test } from 'bun:test';
import {
    LEAVE_HOLD_MS, STRAND_HOLD_MS, StrandLedger, bankRouteVerdict, leftTile, payableTeleports, pocketAt, pocketQuests, type EscapePack
} from '#/bot/api/ai/quests/engine/stranded.js';
import type { QuestModule, QuestPocket } from '#/bot/api/ai/quests/engine/types.js';
import type { WorldTile } from '#/bot/adapter/ClientAdapter.js';

const CELL: WorldTile = { x: 2400, z: 9500, level: 0 };

describe('bankRouteVerdict', () => {
    test('one path to a bank is enough to call the tile routable', () => {
        expect(bankRouteVerdict([{ ok: false, reason: 'unreachable' }, { ok: true }])).toBe('routable');
    });

    test('a tile is stranded only when every bank asked answers unreachable', () => {
        expect(bankRouteVerdict([{ ok: false, reason: 'unreachable' }, { ok: false, reason: 'unreachable' }])).toBe('stranded');
    });

    test('a timeout, a spent budget or no answer says nothing', () => {
        expect(bankRouteVerdict([{ ok: false, reason: 'unreachable' }, { ok: false, reason: 'path request timed out after 20000ms' }])).toBe('unknown');
        expect(bankRouteVerdict([{ ok: false, reason: 'expansion budget exceeded (1200000)' }])).toBe('unknown');
        expect(bankRouteVerdict([])).toBe('unknown');
    });
});

describe('StrandLedger', () => {
    test('holds a stranded tile for the hold, and only that tile', () => {
        const ledger = new StrandLedger();
        ledger.note(CELL, 'no bank walk', 1000);
        expect(ledger.held(CELL, 1000 + STRAND_HOLD_MS - 1)).toBe('no bank walk');
        expect(ledger.held(CELL, 1000 + STRAND_HOLD_MS)).toBeNull();
        expect(ledger.held({ ...CELL, x: CELL.x + 1 }, 1000)).toBeNull();
    });

    test('holds a failed way out from the tile it failed on until cleared', () => {
        const ledger = new StrandLedger();
        ledger.noteLeaveFailed('the cell', CELL, 0);
        expect(ledger.leaveHeld('the cell', CELL, LEAVE_HOLD_MS - 1)).toBe(true);
        expect(ledger.leaveHeld('the cell', CELL, LEAVE_HOLD_MS)).toBe(false);
        expect(ledger.leaveHeld('the cell', { ...CELL, z: CELL.z + 3 }, 0)).toBe(false);
        expect(ledger.leaveHeld('another pocket', CELL, 0)).toBe(false);
        ledger.clearLeave('the cell');
        expect(ledger.leaveHeld('the cell', CELL, 0)).toBe(false);
    });
});

function pocket(name: string, inside: (t: WorldTile) => boolean): QuestPocket {
    return { name, contains: inside, leave: async () => true };
}

function module(id: string, extra: Partial<QuestModule>): QuestModule {
    return { record: { id } as QuestModule['record'], decide: () => ({ kind: 'done' }), ...extra };
}

describe('pockets', () => {
    const cell = pocket('the cell', t => t.z >= 9500);
    const modules = [
        module('jailbreak', { pockets: [cell] }),
        module('arena', { resumeAt: t => t.x === CELL.x }),
        module('cooks', {})
    ];

    test('finds the declared pocket a tile lies in', () => {
        expect(pocketAt(modules, CELL)?.name).toBe('the cell');
        expect(pocketAt(modules, { x: 3200, z: 3200, level: 0 })).toBeNull();
    });

    test('names the quests whose pocket or resume area covers the tile', () => {
        expect([...pocketQuests(modules, CELL)].sort()).toEqual(['arena', 'jailbreak']);
        expect(pocketQuests(modules, { x: 3200, z: 3200, level: 0 }).size).toBe(0);
    });
});

describe('payableTeleports', () => {
    const pack = (items: [string, number][], magic = 99): EscapePack => ({
        items: new Map(items), magic, questDone: () => false, from: { x: 3000, z: 9800, level: 0 }
    });

    test('a spell needs its runes and Magic level', () => {
        const runes: [string, number][] = [['law rune', 1], ['air rune', 3], ['fire rune', 1]];
        expect(payableTeleports(pack(runes)).map(d => d.teleportId)).toContain('varrock');
        expect(payableTeleports(pack(runes, 24)).map(d => d.teleportId)).not.toContain('varrock');
        expect(payableTeleports(pack([['law rune', 1], ['air rune', 2], ['fire rune', 1]])).map(d => d.teleportId)).not.toContain('varrock');
    });

    test('each held piece of jewellery is one way out, after the spells', () => {
        const ways = payableTeleports(pack([['amulet of glory(4)', 1], ['law rune', 1], ['air rune', 3], ['fire rune', 1]]));
        expect(ways[0].family).toBe('spell');
        expect(ways.filter(d => d.family === 'jewellery')).toHaveLength(1);
    });

    test('skips a landing inside the pocket, or too near where the account stands', () => {
        const runes: [string, number][] = [['law rune', 1], ['air rune', 3], ['fire rune', 1]];
        expect(payableTeleports(pack(runes), t => t.x > 3100 && t.x < 3300).map(d => d.teleportId)).not.toContain('varrock');
        const atVarrock = { ...pack(runes), from: { x: 3210, z: 3424, level: 0 } };
        expect(payableTeleports(atVarrock).map(d => d.teleportId)).not.toContain('varrock');
    });

    test('a glory beside one of its landings still offers another', () => {
        const besideEdgeville = { ...pack([['amulet of glory(4)', 1]]), from: { x: 3088, z: 3496, level: 0 } };
        const ways = payableTeleports(besideEdgeville).map(d => d.teleportId);
        expect(ways).not.toContain('glory_edgeville');
        expect(ways).toEqual(['glory_karamja']);
    });

    test('a worn elemental staff supplies its runes to a spell', () => {
        const worn = (items: [string, number][], staff: string): EscapePack => ({ ...pack(items), worn: [staff] });
        expect(payableTeleports(worn([['law rune', 1], ['earth rune', 1]], 'Staff of air')).map(d => d.teleportId)).toContain('lumbridge');
        expect(payableTeleports(worn([['law rune', 1], ['fire rune', 1]], 'Staff of air')).map(d => d.teleportId)).toContain('varrock');
        expect(payableTeleports(pack([['law rune', 1], ['fire rune', 1]])).map(d => d.teleportId)).not.toContain('varrock');
        expect(payableTeleports(worn([['law rune', 1], ['fire rune', 1]], 'Staff of water')).map(d => d.teleportId)).not.toContain('varrock');
    });

    test('an empty pack pays for nothing', () => {
        expect(payableTeleports(pack([]))).toEqual([]);
    });
});

test('leftTile reads another level or more than 30 tiles as having left', () => {
    expect(leftTile(CELL, { ...CELL, x: CELL.x + 30 })).toBe(false);
    expect(leftTile(CELL, { ...CELL, x: CELL.x + 31 })).toBe(true);
    expect(leftTile(CELL, { ...CELL, level: 1 })).toBe(true);
});

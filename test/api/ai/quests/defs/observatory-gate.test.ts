import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { OBS_ID, OBS_LOC, OBS_TILE } from '#/bot/api/ai/quests/defs/observatory/areas.js';
import { fetchLensMould } from '#/bot/api/ai/quests/defs/observatory/dungeon.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import type Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

// The cavern as its scripts have it: the gate refuses until the key was used on it once, and the key is gone then.
let at: Tile;
let pack: number[];
let unlocked: boolean;
let events: string[];
let clock: number;
let restores: (() => void)[];

function passGate(): void {
    events.push('gate opens');
    at = at.z > OBS_TILE.GATE_SOUTH.z ? OBS_TILE.GATE_SOUTH : OBS_TILE.GATE_NORTH;
}

function interact(id: number, op: string): boolean {
    if (id === OBS_LOC.GATE_RIGHT && op === 'Open') {
        if (at.z > OBS_TILE.GATE_SOUTH.z && !unlocked) {
            events.push('gate refuses');
            GameMessages.record('The gate is locked.');
        } else {
            passGate();
        }
    }
    if (id === OBS_LOC.KEY_CHEST_OPEN && op === 'Search') {
        events.push('key');
        pack.push(OBS_ID.KEEP_KEY);
    }
    if (id === OBS_LOC.SACK && op === 'Search') {
        events.push('mould');
        pack.push(OBS_ID.LENS_MOULD);
    }
    return true;
}

beforeEach(() => {
    at = OBS_TILE.DUNGEON_LANDING;
    pack = [];
    unlocked = false;
    events = [];
    clock = 0;
    const scene = [OBS_LOC.GATE_RIGHT, OBS_LOC.KEY_CHEST_OPEN, OBS_LOC.SACK].map(id => ({ id, interact: async (op: string) => interact(id, op) }));
    const locs = (list: typeof scene) => ({
        where: (keep: (loc: never) => boolean) => locs(list.filter(loc => keep(loc as never))),
        within: () => locs(list),
        nearest: () => list[0] ?? null
    });
    const nobody = { name: () => nobody, action: () => nobody, where: () => nobody, within: () => nobody, nearest: () => null };
    const now = performance.now;
    performance.now = () => clock;
    restores = [
        () => { performance.now = now; },
        stubProps(Game, { tile: () => at }),
        stubProps(Inventory, {
            items: () => pack.map(id => ({
                id,
                count: 1,
                useOn: async () => {
                    unlocked = true;
                    pack = pack.filter(held => held !== OBS_ID.KEEP_KEY);
                    passGate();
                    return true;
                }
            }))
        } as never),
        stubProps(Locs, { query: () => locs(scene) } as never),
        stubProps(Npcs, { query: () => nobody } as never),
        stubProps(ChatDialog, { isOpen: () => false, canContinue: () => false } as never),
        stubProps(Modals, { isOpen: () => false } as never),
        stubProps(Traversal, { walkResilient: async (to: Tile) => { at = to; return true; } } as never),
        stubProps(Execution, {
            delayTicks: async (n: number) => { clock += n * 600; return true; },
            delayUntil: async (check: () => boolean, ms = 0) => { if (!check()) clock += ms; return check(); }
        } as never)
    ];
});

afterEach(() => {
    for (const restore of restores.reverse()) restore();
});

describe('the lens mould under the keep', () => {
    test('a locked gate is read from its chat line and the key fetched in the same step', async () => {
        expect(await fetchLensMould(() => {})).toBe(true);
        expect(events).toEqual(['gate refuses', 'key', 'gate opens', 'mould', 'gate opens']);
        expect(at).toEqual(OBS_TILE.PROFESSOR);
        // Settling, the opened chest and the crossings; the eight seconds of the refused gate are not among them.
        expect(clock).toBeLessThan(8000);
    });

    test('a gate unlocked on an earlier visit still needs no key', async () => {
        unlocked = true;
        expect(await fetchLensMould(() => {})).toBe(true);
        expect(events).toEqual(['gate opens', 'mould', 'gate opens']);
    });

    test('a held key goes on the gate at once', async () => {
        pack = [OBS_ID.KEEP_KEY];
        expect(await fetchLensMould(() => {})).toBe(true);
        expect(events).toEqual(['gate opens', 'mould', 'gate opens']);
    });
});

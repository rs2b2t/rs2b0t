import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { decide, FLUFFS_OBJ, FLUFFS_STAGE } from '#/bot/api/ai/quests/defs/gertrudescat.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';

afterEach(() => mock.restore());

interface Yard {
    kitten: string;
    /** Clicks on this crate that the server never answers. */
    dropped: number;
    searched: string[];
    held: boolean;
    now: number;
}

const at = (tile: { x: number; z: number }) => `${tile.x},${tile.z}`;

function yard(kitten: string, dropped: number): Yard {
    const state: Yard = { kitten, dropped, searched: [], held: false, now: 0 };
    const crateAt = (spot: string) => ({
        interact: async () => {
            state.searched.push(spot);
            if (spot !== state.kitten) GameMessages.record('You find nothing.');
            else if (state.dropped > 0) state.dropped--;
            else state.held = true;
            return true;
        }
    });
    const query = {
        where: () => query,
        withinOf: (tile: { x: number; z: number }) => ({ nearest: () => crateAt(at(tile)) })
    };
    spyOn(Npcs, 'query').mockImplementation((() => query) as never);
    spyOn(Game, 'tile').mockReturnValue({ x: 3305, z: 3504, level: 0 } as never);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(ChatDialog, 'isOpen').mockReturnValue(false);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(Inventory, 'items').mockImplementation((() => state.held ? [{ id: FLUFFS_OBJ.kitten, count: 1 }] : []) as never);
    spyOn(performance, 'now').mockImplementation(() => state.now);
    spyOn(Execution, 'delayTicks').mockImplementation((async (ticks: number) => { state.now += ticks * 600; }) as never);
    return state;
}

async function search(): Promise<boolean> {
    const step = decide({
        journal: 'inProgress', inv: new Map(), invIds: new Map(), worn: new Set(), noProgress: 0, bankCoins: 0,
        progress: { stage: FLUFFS_STAGE.GAVE_SARDINE, flags: new Set() }
    });
    if (step.kind !== 'custom') throw new Error(`expected a custom step, got ${step.kind}`);
    return step.run(() => {});
}

describe("Gertrude's Cat: the crates", () => {
    test('a crate that gives no answer is searched again before the next one', async () => {
        const state = yard('3307,3507', 1);
        expect(await search()).toBe(true);
        expect(state.searched).toEqual(['3298,3514', '3307,3507', '3307,3507']);
    });

    test('a crate that says it is empty is searched once', async () => {
        const state = yard('3310,3499', 0);
        expect(await search()).toBe(true);
        expect(new Set(state.searched).size).toBe(state.searched.length);
        expect(state.searched.length).toBe(6);
    });

    test('a crate that never answers does not hold the search up for good', async () => {
        const state = yard('3298,3514', 99);
        expect(await search()).toBe(false);
        expect(state.searched.filter(spot => spot === '3298,3514').length).toBe(3);
        expect(new Set(state.searched).size).toBe(6);
    });
});

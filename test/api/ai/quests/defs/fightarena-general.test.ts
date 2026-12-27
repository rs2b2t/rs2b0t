import { afterEach, beforeEach, expect, test } from 'bun:test';

import { reader, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { FA_NPC, FA_TILE } from '#/bot/api/ai/quests/defs/fightarena/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/fightarena/index.js';
import { FA_STAGE, readFightArenaStage, resetFightArenaStage } from '#/bot/api/ai/quests/defs/fightarena/journal.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const ME = 5;
const AT_ME = 32768 + ME;

let restore: (() => void)[];
let journal: string[];
let npcs: NpcSnapshot[];

function npc(id: number, faceEntity: number): NpcSnapshot {
    const tile = { x: FA_TILE.ARENA_CENTRE.x + 1, z: FA_TILE.ARENA_CENTRE.z, level: 0 };
    return { index: id, id, name: 'npc', anim: -1, level: 112, size: 1, tile, networkTile: tile, distance: 3, ops: ['Attack'],
        inCombat: true, health: 0, totalHealth: 0, faceEntity };
}

beforeEach(() => {
    resetFightArenaStage();
    npcs = [];
    journal = ['After I\'d defeated the Scorpion, General Khazard ordered me to fight his pet, Bouncer.'];
    restore = [
        stubProps(reader, { npcs: () => npcs, selfSlot: () => ME }),
        stubProps(Quests, { status: () => 'inProgress', journal: async () => journal }),
        stubProps(Modals, { closeIfOpen: async () => {} })
    ];
});

afterEach(() => {
    restore.reverse().forEach(undo => undo());
    resetFightArenaStage();
});

/** Reads Bouncer's stage, then once more with the journal kept shut by blows. */
async function readUnderAttack(): Promise<number | undefined> {
    expect(await readFightArenaStage()).toBe(FA_STAGE.DEFEATED_SCORPION);
    journal = [];
    return readFightArenaStage();
}

test('the General attacking means the servils are free, and the next step is to run', async () => {
    npcs = [npc(FA_NPC.KHAZARD, AT_ME)];
    const stage = await readUnderAttack();
    expect(stage).toBe(FA_STAGE.FREED_SERVILS);
    const snap: QuestSnapshot = {
        journal: 'inProgress', stage, inv: new Map(), invIds: new Map(), worn: new Set(), wornIds: new Set(),
        noProgress: 0, bankCoins: 0, tile: FA_TILE.ARENA_CENTRE
    };
    const step = decide(snap);
    expect(step.kind === 'custom' && step.name).toBe('run from General Khazard');
});

test('while Bouncer is loose, or the General is not on us, the last stage read holds', async () => {
    npcs = [npc(FA_NPC.KHAZARD, AT_ME), npc(FA_NPC.BOUNCER, AT_ME)];
    expect(await readUnderAttack()).toBe(FA_STAGE.DEFEATED_SCORPION);
    npcs = [npc(FA_NPC.KHAZARD, -1)];
    expect(await readFightArenaStage()).toBe(FA_STAGE.DEFEATED_SCORPION);
});

test('a journal that can be read is believed whatever the General does', async () => {
    npcs = [npc(FA_NPC.KHAZARD, AT_ME)];
    expect(await readFightArenaStage()).toBe(FA_STAGE.DEFEATED_SCORPION);
});

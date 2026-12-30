import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { CRYSTALS, WT_ITEM as I, WT_TILE } from '#/bot/api/ai/quests/defs/watchtower/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/watchtower/index.js';
import { WATCHTOWER_STAGE } from '#/bot/api/ai/quests/defs/watchtower/journal.js';
import { pullLever } from '#/bot/api/ai/quests/defs/watchtower/tower.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';

const YANILLE = { x: 2612, z: 3092, level: 0 };
const ids = CRYSTALS.map(crystal => crystal.id);

function atLever(held: readonly number[], over: Partial<QuestSnapshot> = {}): QuestSnapshot {
    const stage = WATCHTOWER_STAGE.FOUND_ALL_CRYSTALS;
    return {
        stage, progress: { stage, flags: new Set() }, journal: 'inProgress', inv: new Map(), invIds: new Map(held.map(id => [id, 1])),
        worn: new Set(), bankKnown: true, bank: new Map(), bankIds: new Map(), bankCoins: 10_000, noProgress: 0,
        freeSlots: 28 - held.length, tile: YANILLE, ...over
    };
}
const name = (snap: QuestSnapshot): string => { const step = decide(snap); return step.kind === 'custom' ? step.name : step.kind; };

let pack: number[] = [];
let ended = false;
let pulls = 0;
let lost = 0;

beforeEach(() => {
    pack = [...ids];
    ended = false;
    pulls = 0;
    lost = 0;
    GameMessages.reset();
    spyOn(Game, 'tile').mockImplementation(() => WT_TILE.LEVER_STAND);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Inventory, 'countById').mockImplementation(id => pack.includes(id) ? 1 : 0);
    spyOn(Quests, 'status').mockImplementation(() => ended ? 'complete' : 'inProgress');
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    const lever = { interact: async () => {
        if (++pulls <= lost) return true;
        GameMessages.record('You pull the lever...');
        ended = ids.every(id => pack.includes(id));
        if (!ended) GameMessages.record('It had no effect.');
        return true;
    } };
    const query = { where: () => query, action: () => query, within: () => query, nearest: () => lever };
    spyOn(Locs, 'query').mockReturnValue(query as unknown as ReturnType<typeof Locs.query>);
});
afterEach(() => { mock.restore(); GameMessages.reset(); });

test('the lever waits for the crystals a bank trip put away', () => {
    expect(name(atLever([], { bankKnown: false }))).toBe('scanBank');
    const step = decide(atLever([], { bankIds: new Map(ids.map(id => [id, 1])) }));
    expect(step.kind === 'withdraw' && step.items.map(item => item.id)).toEqual(ids);
    expect(name(atLever(ids, { bankKnown: false }))).toContain('pull the lever');
});

test('a crystal in neither the pack nor the bank is fetched from its source again', () => {
    const held = ids.filter(id => id !== I.CRYSTAL2.id);
    expect(name(atLever([...held, I.SKAVID_MAP.id, I.LIT_CANDLE.id]))).toBe('ask the mad skavid for another crystal');
});

test('a pull with the four crystals ends the quest', async () => {
    expect(await pullLever(() => {})).toBe(true);
    expect(pulls).toBe(1);
});

test('a lost click is sent again', async () => {
    lost = 1;
    expect(await pullLever(() => {})).toBe(true);
    expect(pulls).toBe(2);
});

test('the lever is not pulled with a crystal missing', async () => {
    pack = ids.slice(1);
    const lines: string[] = [];
    expect(await pullLever(line => lines.push(line))).toBe(false);
    expect(pulls).toBe(0);
    expect(lines.at(-1)).toContain('lacks 1');
});

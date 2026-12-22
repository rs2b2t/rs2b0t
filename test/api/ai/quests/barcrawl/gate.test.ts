import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { BARBARIAN_GUARD_ID, GUARD_TILE } from '#/bot/api/ai/quests/barcrawl/BarcrawlLogic.js';
import { ensureBarcrawl, gateKnownOpen } from '#/bot/api/ai/quests/barcrawl/RunBarcrawl.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Quests, type QuestStatus } from '#/bot/api/ui/questlog/Quests.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';

afterEach(() => mock.restore());

test.each<[string, QuestStatus, boolean]>([
    ['Horror from the Deep', 'complete', true],
    ['Scorpion Catcher', 'complete', true],
    ['Scorpion Catcher', 'inProgress', false],
    ['Lost City', 'complete', false]
])('%s %s says whether the outpost gate is open', (name, status, open) => {
    spyOn(Game, 'myName').mockReturnValue('Gate quester');
    spyOn(Quests, 'all').mockReturnValue([{ name, status }]);
    expect(gateKnownOpen()).toBe(open);
});

test('a greeting as a friend is remembered for that character only', async () => {
    const name = spyOn(Game, 'myName').mockReturnValue('Gate friend');
    spyOn(Quests, 'all').mockReturnValue([]);
    spyOn(Inventory, 'count').mockReturnValue(0);
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(reader, 'npcs').mockReturnValue([{ index: 1, id: BARBARIAN_GUARD_ID, anim: -1, name: 'Barbarian guard', level: 0, size: 1, tile: GUARD_TILE, distance: 1, ops: ['Talk-to'], inCombat: false, health: 0, totalHealth: 0, faceEntity: -1 }]);
    spyOn(Reach, 'entityOp').mockResolvedValue('done');
    spyOn(ChatDialog, 'texts').mockReturnValue(["'Ello friend."]);

    expect(gateKnownOpen()).toBe(false);
    expect(await ensureBarcrawl(() => {})).toBe(true);
    expect(gateKnownOpen()).toBe(true);
    name.mockReturnValue('Gate stranger');
    expect(gateKnownOpen()).toBe(false);
});

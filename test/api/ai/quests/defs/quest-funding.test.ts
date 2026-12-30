import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { goblinMailGatherStep } from '#/bot/api/ai/quests/defs/goblindiplomacy.js';
import { decide as waterfall } from '#/bot/api/ai/quests/defs/waterfall.js';
import { AL_KHARID_FUNDING_MAN, VARROCK_FUNDING_MAN } from '#/bot/api/ai/quests/exec/fundCoins.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Npc } from '#/bot/api/model/Npc.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { decisionSnapshot } from './decision-snapshot.fixture.js';

const bank = new Tile(2616, 3332, 0);
let here: Tile;
let coins: number;
let walks: Tile[];

beforeEach(() => {
    here = bank;
    coins = 0;
    walks = [];
    spyOn(reader, 'inventory').mockImplementation(() => [
        { id: 995, name: 'Coins', count: coins, slot: 0, comId: 3214, ops: [] }
    ]);
    spyOn(reader, 'worldTile').mockImplementation(() => here);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'npcs').mockImplementation(() => [{
        index: 1, id: 24, name: 'Man', anim: -1, level: 2, size: 1, tile: here, networkTile: here,
        distance: 1, ops: ['Pickpocket'], inCombat: false, health: 10, totalHealth: 10, faceEntity: -1
    }]);
    spyOn(Traversal, 'walkResilient').mockImplementation(async tile => {
        here = Tile.from(tile);
        walks.push(here);
        if (here.equals(bank)) coins -= 70;
        return true;
    });
    spyOn(Skills, 'effective').mockReturnValue(10);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    spyOn(Execution, 'delayTicks').mockResolvedValue();
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
});

afterEach(() => mock.restore());

test('Waterfall funds the toll, keeps the return fare and counts only coins by exact ID', async () => {
    spyOn(reader, 'inventory').mockImplementation(() => [
        { id: 995, name: 'Coins', count: coins, slot: 0, comId: 3214, ops: [] },
        { id: 1, name: 'Coins', count: 5000, slot: 1, comId: 3214, ops: [] }
    ]);
    const cash = [13, 1012, 1082];
    spyOn(Npc.prototype, 'interact').mockImplementation(async () => {
        coins = cash.shift() ?? 0;
        return coins > 0;
    });
    const step = waterfall(decisionSnapshot(here, { stage: 0 }));
    expect(step.kind === 'custom' && await step.run(() => {})).toBe(true);
    expect(walks[0]).toEqual(VARROCK_FUNDING_MAN);
    expect(walks).toContainEqual(AL_KHARID_FUNDING_MAN);
    expect(here).toEqual(bank);
    expect(coins).toBe(1012);
});

test('Goblin Diplomacy eats a carried kebab and retries a refused pickpocket', async () => {
    here = AL_KHARID_FUNDING_MAN;
    coins = 50;
    let hungry = true;
    spyOn(reader, 'inventory').mockImplementation(() => [
        { id: 995, name: 'Coins', count: coins, slot: 0, comId: 3214, ops: [] },
        ...(hungry ? [{ id: 1971, name: 'Kebab', count: 1, slot: 1, comId: 3214, ops: ['Eat'] }] : [])
    ]);
    spyOn(Skills, 'effective').mockImplementation(() => hungry ? 2 : 10);
    spyOn(InvItem.prototype, 'interact').mockImplementation(action => {
        expect(action).toBe('Eat');
        hungry = false;
        return true;
    });
    const pick = spyOn(Npc.prototype, 'interact').mockImplementationOnce(() => false).mockImplementation(async () => {
        expect(hungry).toBe(false);
        coins = 210;
        return true;
    });
    const step = goblinMailGatherStep(decisionSnapshot(here, { inv: new Map([['coins', coins]]) }));
    expect(step.kind === 'custom' && await step.run(() => {})).toBe(true);
    expect(pick).toHaveBeenCalledTimes(2);
    expect(walks).toEqual([AL_KHARID_FUNDING_MAN]);
});

test('Waterfall yields at the gate and resumes with the return fare still required', async () => {
    coins = 13;
    const step = waterfall(decisionSnapshot(here, { stage: 0 }));
    if (step.kind !== 'custom') throw new Error(step.kind);
    const signal = spyOn(EventSignal, 'pending').mockImplementation(() => here.equals(AL_KHARID_FUNDING_MAN));
    const pick = spyOn(Npc.prototype, 'interact').mockImplementation(async () => {
        coins = 1082;
        return true;
    });
    expect(await step.run(() => {})).toBe(false);
    expect(pick).not.toHaveBeenCalled();
    expect(here).toEqual(AL_KHARID_FUNDING_MAN);
    signal.mockReturnValue(false);
    expect(await step.run(() => {})).toBe(true);
    expect(here).toEqual(bank);
    expect(coins).toBe(1012);
});

test('Goblin Diplomacy resumes with coins earned before an interruption', async () => {
    here = AL_KHARID_FUNDING_MAN;
    let interrupted = false;
    spyOn(EventSignal, 'pending').mockImplementation(() => interrupted);
    const pick = spyOn(Npc.prototype, 'interact').mockImplementation(async () => {
        coins += 105;
        interrupted = coins === 105;
        return true;
    });
    const step = goblinMailGatherStep(decisionSnapshot(here));
    if (step.kind !== 'custom') throw new Error(step.kind);
    expect(await step.run(() => {})).toBe(false);
    expect(coins).toBe(105);
    interrupted = false;
    expect(await step.run(() => {})).toBe(true);
    expect(pick).toHaveBeenCalledTimes(2);
    expect(coins).toBe(210);
});

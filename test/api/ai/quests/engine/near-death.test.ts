import { afterEach, expect, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { NEAR_DEATH_HOLD_MS } from '#/bot/api/ai/quests/engine/nearDeaths.js';
import type { FightStep } from '#/bot/api/ai/quests/engine/types.js';
import * as fightExec from '#/bot/api/ai/quests/exec/fight.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import Tile from '#/bot/geometry/Tile.js';

const restores: (() => void)[] = [];
afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

const FIGHT: FightStep = { kind: 'fight', npc: 'Brute', anchor: new Tile(3093, 3250, 0), escape: 'unsafe' };

function fixture() {
    const originalStage = runemysteries.readStage;
    restores.push(() => { runemysteries.readStage = originalStage; });
    runemysteries.readStage = undefined;
    const state = { now: 100_000, death: false, lost: null as string | null, fights: 0, finished: '', withdrawn: [] as number[], bank: [] as number[], bankOpen: false };
    const host: QuestHost = {
        log: () => {}, verbose: () => false, foodItem: () => null,
        pickedIds: () => new Set(['runemysteries']),
        skipPending: () => false,
        consumeSkip: () => false,
        consumeDeath: () => { const death = state.death; state.death = false; return death; },
        noteState: () => {},
        finish: reason => { state.finished = reason; }
    };
    const spies = [
        spyOn(Date, 'now').mockImplementation(() => state.now),
        spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 }),
        spyOn(Bank, 'isOpen').mockImplementation(() => state.bankOpen),
        spyOn(Bank, 'loaded').mockReturnValue(true),
        spyOn(Bank, 'ready').mockReturnValue(true),
        spyOn(Bank, 'items').mockImplementation(() => state.bank.map((id, slot) => ({ id, name: 'Ring of dueling(8)', count: 1, slot, comId: 5382, ops: [] }))),
        spyOn(Banking, 'open').mockImplementation(async () => { state.bankOpen = true; return true; }),
        spyOn(Bank, 'withdrawXById').mockImplementation(async id => { state.withdrawn.push(id); return true; }),
        spyOn(Modals, 'close').mockImplementation(async () => { state.bankOpen = false; return true; }),
        spyOn(GameMessages, 'recent').mockReturnValue([]),
        spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(Game, 'tile').mockReturnValue({ x: 3093, z: 3243, level: 0 }),
        spyOn(Inventory, 'used').mockReturnValue(0),
        spyOn(Inventory, 'free').mockReturnValue(28),
        spyOn(Inventory, 'items').mockImplementation(() => state.withdrawn.map((id, slot) => new InvItem({ id, name: 'Ring of dueling(8)', count: 1, slot, comId: 3214, ops: [] }))),
        spyOn(Skills, 'level').mockReturnValue(99),
        spyOn(Skills, 'effective').mockReturnValue(99),
        spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(Quests, 'status').mockReturnValue('inProgress'),
        spyOn(Quests, 'points').mockReturnValue(100),
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined),
        spyOn(Execution, 'delayUntil').mockResolvedValue(true),
        spyOn(runemysteries, 'decide').mockReturnValue(FIGHT),
        spyOn(fightExec, 'runFightStep').mockImplementation(async () => { state.fights++; return false; }),
        spyOn(fightExec, 'takeLostFight').mockImplementation(() => { const lost = state.lost; state.lost = null; return lost; })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    const engine = new QuestEngine(host);
    engine['provisioned'].add('runemysteries');
    engine['deposited'].add('runemysteries');
    engine['freshened'].add('runemysteries');
    engine['prepared'].add('runemysteries');
    return { engine, state };
}

test('a lost fight parks the quest and provisions it again', async () => {
    const { engine, state } = fixture();
    state.lost = 'at the eat line; walked out';
    await engine.execute();
    expect(state.fights).toBe(1);
    expect(engine['runningId']).toBeNull();
    expect(engine['parked'].has('runemysteries')).toBe(true);
    expect(engine['parkedReasons'].get('runemysteries')?.join(' ')).toContain('near-death');
    expect(engine['provisioned'].has('runemysteries')).toBe(false);
});

test('a fight that fails without being lost is not a near-death', async () => {
    const { engine, state } = fixture();
    await engine.execute();
    expect(state.fights).toBe(1);
    expect(engine['runningId']).toBe('runemysteries');
    expect(engine['parked'].has('runemysteries')).toBe(false);
});

test('the second lost fight in a day holds the quest out of the queue, even as its only quest', async () => {
    const { engine, state } = fixture();
    state.lost = 'first';
    await engine.execute();
    engine['provisioned'].add('runemysteries');
    engine['deposited'].add('runemysteries');
    state.now += 60_000;
    state.lost = 'second';
    await engine.execute();
    expect(state.fights).toBe(2);
    expect(engine['parkedReasons'].get('runemysteries')?.join(' ')).toContain('held out');
    await engine.execute();
    expect(state.fights).toBe(2);
    expect(state.finished).toContain('queue drained');
    state.now += NEAR_DEATH_HOLD_MS;
    state.finished = '';
    await engine.execute();
    expect(engine['runningId']).toBe('runemysteries');
});

test('a death after a fight step counts against that step', async () => {
    const { engine, state } = fixture();
    await engine.execute();
    state.death = true;
    await engine.execute();
    expect(engine['parkedReasons'].get('runemysteries')?.join(' ')).toContain('died in the fight');
    expect(engine['runningId']).toBeNull();
});

test('a fight that declares an escape draws teleport jewellery from the bank first', async () => {
    const { engine, state } = fixture();
    state.bank = [2552];
    state.bankOpen = true;
    await engine.execute();
    await engine.execute();
    expect(state.withdrawn).toEqual([2552]);
    expect(state.fights).toBe(0);
    await engine.execute();
    expect(state.fights).toBe(1);
});

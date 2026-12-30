import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import type { QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { fightarena } from '#/bot/api/ai/quests/defs/fightarena/index.js';
import { FA_STAGE } from '#/bot/api/ai/quests/defs/fightarena/journal.js';
import * as questSteps from '#/bot/api/ai/quests/exec/steps.js';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests, type QuestStatus } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import Tile from '#/bot/geometry/Tile.js';
import { essencePack, item, mockStartupBank } from '../startup-bank.fixture.js';

afterEach(() => mock.restore());

function fixture(pack = essencePack()) {
    const state = {
        bank: mockStartupBank(pack), status: 'inProgress' as QuestStatus, attempts: 0,
        tile: new Tile(2598, 3169, 0), food: null as string | null,
        next: null as QuestStep | null, retaliate: true
    };
    const host: QuestHost = {
        log: () => {}, verbose: () => false, foodItem: () => state.food, pickedIds: () => new Set(['arena']),
        skipPending: () => false, consumeSkip: () => false, consumeDeath: () => false,
        noteState: () => {}, finish: () => {}
    };
    spyOn(Game, 'tile').mockImplementation(() => state.tile);
    spyOn(Game, 'inCombat').mockReturnValue(false);
    spyOn(Game, 'autoRetaliateOn').mockImplementation(() => state.retaliate);
    spyOn(Game, 'setAutoRetaliate').mockImplementation(on => { state.retaliate = on; return true; });
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(Navigator, 'findPath').mockImplementation(async (from, to) => ({ok: true, cost: new Tile(from.x, from.z, from.level).distanceTo(to), waypoints: [], hops: [], expanded: 1}));
    spyOn(Equipment, 'items').mockReturnValue([]);
    spyOn(Skills, 'level').mockReturnValue(60);
    spyOn(Skills, 'effective').mockReturnValue(60);
    spyOn(Skills, 'xp').mockReturnValue(10000);
    spyOn(Quests, 'status').mockImplementation(() => state.status);
    spyOn(Quests, 'points').mockReturnValue(100);
    spyOn(fightarena, 'readStage').mockImplementation(async () => 6);
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    return {state, engine: new QuestEngine(host)};
}

test('a resumed Fight Arena keeps a sealed arena pack and reaches the fight without banking', async () => {
    const {engine, state} = fixture();
    spyOn(fightarena, 'decide').mockImplementation(() => state.next ?? ({kind: 'custom', name: 'quest action', run: async () => { state.attempts++; return true; }}));
    await engine.execute();
    expect(state.bank.openCalls).toHaveLength(0);
    expect(state.bank.pack).toHaveLength(28);
    expect(state.attempts).toBe(1);
    expect(state.retaliate).toBe(false);
});

test('a mainland Bouncer resume replenishes food as well as Strike runes before knocking', async () => {
    const pack = [
        { ...item(558, 'Mind rune', 0), count: 121 },
        { ...item(554, 'Fire rune', 1), count: 363 },
        { ...item(556, 'Air rune', 2), count: 242 },
        { ...item(995, 'Coins', 3), count: 693 }
    ];
    const { engine, state } = fixture(pack);
    state.tile = new Tile(3223, 3218, 0);
    state.food = 'Swordfish';
    spyOn(fightarena, 'readStage').mockImplementation(async () => FA_STAGE.DEFEATED_SCORPION);
    spyOn(reader, 'bankItems').mockReturnValue([
        { ...item(995, 'Coins', 0), count: 2168085 },
        { ...item(554, 'Fire rune', 1), count: 756 },
        { ...item(556, 'Air rune', 2), count: 18966 },
        { ...item(373, 'Swordfish', 3), count: 5 },
        { ...item(379, 'Lobster', 4), count: 4 }
    ]);
    const execute = spyOn(questSteps, 'executeStep').mockImplementation(async step => {
        if (step.kind === 'scanBank') state.bank.open = true;
        if (step.kind === 'buy') pack.find(entry => entry.name === step.item)!.count += step.qty;
        if (step.kind === 'withdraw') {
            for (const draw of step.items) {
                const row = pack.find(entry => entry.name === draw.name);
                if (row) row.count += draw.qty;
                else if (draw.id) for (let i = 0; i < draw.qty; i++) pack.push(item(draw.id, draw.name, pack.length));
            }
        }
        return true;
    });
    for (let i = 0; i < 5; i++) await engine.execute();
    expect(execute.mock.calls.map(([step]) => step)).toMatchObject([
        { kind: 'scanBank' },
        { kind: 'withdraw', items: [{ name: 'Fire rune', qty: 87 }, { name: 'Air rune', qty: 58 }] },
        { kind: 'buy', item: 'Mind rune', qty: 29 },
        { kind: 'withdraw', items: [{ id: 373, qty: 5 }, { id: 379, qty: 3 }] },
        { kind: 'custom', name: 'knock for the arena guard' }
    ]);
});

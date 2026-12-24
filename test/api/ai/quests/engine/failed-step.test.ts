import { afterEach, expect, spyOn, test } from 'bun:test';
import Tile from '#/bot/geometry/Tile.js';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import type { QueueRow } from '#/bot/api/ai/quests/engine/queue.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { RG_TILE } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { REGICIDE, RG_STAGE } from '#/bot/api/ai/quests/defs/regicide/journal.js';
import { decide as decidePass, upass } from '#/bot/api/ai/quests/defs/upass/index.js';
import { UP_TILE } from '#/bot/api/ai/quests/defs/upass/areas.js';
import { doric } from '#/bot/api/ai/quests/defs/doric.js';
import { goblinMailGatherStep } from '#/bot/api/ai/quests/defs/goblindiplomacy.js';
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
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Input } from '#/bot/input/Input.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';

const restores: (() => void)[] = [];
afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

test('automatic recovery refreshes a stalled quest before parking it', async () => {
    const { engine, state, host } = fixture();
    host.automaticRecovery = () => true;
    state.picked = new Set(['runemysteries']);
    const journal = spyOn(Quests, 'journal').mockResolvedValue(['Quest in progress']);
    restores.push(() => journal.mockRestore());
    await execute(engine, 10);
    expect(engine['runningId']).toBe('runemysteries');
    expect(engine['parked'].has('runemysteries')).toBe(false);
    expect(journal).toHaveBeenCalledWith('Rune Mysteries Quest');
    expect(state.attempts).toBe(9);
});

test('automatic recovery stops retrying a quest after three deaths', async () => {
    const { engine, state, host } = fixture();
    host.automaticRecovery = () => true;
    state.picked = new Set(['runemysteries']);
    await engine.execute();
    for (let i = 0; i < 3; i++) {
        state.death = true;
        await engine.execute();
    }
    expect(engine['blocked'].get('runemysteries')?.join(' ')).toContain('3 deaths');
    expect(engine['runningId']).toBeNull();
});

test('automatic recovery catches travel loops without journal or inventory progress', async () => {
    const { engine, state, host } = fixture();
    host.automaticRecovery = () => true;
    state.picked = new Set(['runemysteries']);
    state.ok = true;
    const tile = spyOn(Game, 'tile').mockImplementation(() => ({ x: state.now % 2 ? 3093 : 3094, z: 3243, level: 0 }));
    const journal = spyOn(Quests, 'journal').mockResolvedValue([]);
    restores.push(() => tile.mockRestore(), () => journal.mockRestore());
    for (let i = 0; i < 8; i++) {
        state.now += 60_001;
        await engine.execute();
    }
    expect(journal).toHaveBeenCalled();
    expect(engine['parked'].has('runemysteries')).toBe(false);
});

test('Regicide recovers repeated soldier failures across unreadable journal pages at the camp retreat', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['regicide']);
    host.automaticRecovery = () => true;
    const events: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { events.push(event); };
    let reads = 0;
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === REGICIDE ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockImplementation(async () => ++reads % 2 ? ['I asked the tracker about the tracks.'] : []),
        spyOn(Game, 'tile').mockReturnValue(RG_TILE.CAMP_RETREAT),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false),
        spyOn(Skills, 'hpFraction').mockReturnValue(0.35),
        spyOn(reader, 'inventory').mockReturnValue([]),
        spyOn(reader, 'npcs').mockReturnValue([])
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await execute(engine, 2);
    expect(engine['traces'].get('regicide')).toMatchObject([
        { step: 'kill the soldier in the dense wood', ok: false },
        { step: 'Regicide journal stage unavailable', ok: true }
    ]);
    for (let i = 2; i < 158 && !events.length; i++) {
        state.now += 4250;
        await engine.execute();
    }
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
        quest: 'regicide', stage: RG_STAGE.SPOKEN_TRACKER2, step: 'kill the soldier in the dense wood',
        evidence: { tile: { x: 2217, z: 3166, level: 0 }, noProgress: 8 }
    });
    expect(reads).toBe(17);
    expect(engine['recovery']?.mode).toBe('refresh');
});

test('first arrival in a new quest area credits travel once per area', async () => {
    const { engine, state, host } = fixture();
    host.automaticRecovery = () => true;
    state.picked = new Set(['runemysteries']);
    state.ok = true;
    const original = runemysteries.travelArea;
    let area = 'forest';
    runemysteries.travelArea = () => area;
    restores.push(() => { runemysteries.travelArea = original; });
    await engine.execute();
    state.now += 565_220;
    area = 'mainland';
    await engine.execute();
    expect(engine['recovery']).toBeNull();
    state.now += 300_001;
    area = 'forest';
    await engine.execute();
    expect(engine['recovery']?.mode).toBe('refresh');
});

test('the first unicorn tunnel crossing gives the unlocked temple doors their own progress window', async () => {
    const { engine, state, host } = fixture();
    host.automaticRecovery = () => true;
    state.picked = new Set(['upass']);
    const status = spyOn(Quests, 'status').mockImplementation(name => name === upass.record.name ? 'inProgress' : 'complete');
    restores.push(() => status.mockRestore());
    let here = UP_TILE.WELL;
    const steps: string[] = [];
    const tile = spyOn(Game, 'tile').mockImplementation(() => here);
    const journal = upass.readProgress;
    upass.readProgress = async () => ({ stage: 7, flags: new Set(['dollComplete']) });
    const decide = spyOn(upass, 'decide').mockImplementation(snap => {
        const step = decidePass(snap);
        return step.kind !== 'custom' ? step : { ...step, run: async () => { steps.push(step.name); return true; } };
    });
    restores.push(() => tile.mockRestore(), () => { upass.readProgress = journal; }, () => decide.mockRestore());
    await engine.execute();
    here = new Tile(2376, 9610);
    state.now += 17_209;
    await engine.execute();
    here = UP_TILE.UNICORN_TUNNEL_RETURN;
    state.now += 386_891;
    await engine.execute();
    expect(steps).toEqual(['climb the well into the second cavern', 'take the unicorn tunnel to the temple shelf', 'pass the unlocked temple doors']);
    expect(engine['recovery']).toBeNull();
    here = UP_TILE.TEMPLE_DOOR;
    state.now += 300_001;
    await engine.execute();
    expect(engine['recovery']?.mode).toBe('refresh');
});

function fixture() {
    const originalStage = runemysteries.readStage;
    restores.push(() => { runemysteries.readStage = originalStage; });
    runemysteries.readStage = undefined;
    const state: {
        ore: number; ok: boolean; gain: boolean; skip: boolean; death: boolean;
        combat: boolean; xp: number; now: number;
        bankOpen: boolean; bankGain: boolean; wait: boolean;
        coins: number; bankCoins: number; bankActions: string[]; picked: Set<string>;
        rows: QueueRow[]; running: string | null; attempts: number;
    } = { ore: 0, ok: false, gain: false, skip: false, death: false, bankOpen: false, bankGain: false, wait: false, rows: [], running: null, attempts: 0,
        coins: 0, bankCoins: 0, bankActions: [], picked: new Set(['runemysteries', 'doric']), combat: false, xp: 0, now: 100_000 };
    const host: QuestHost = {
        log: () => {}, verbose: () => false, foodItem: () => null,
        pickedIds: () => state.picked,
        skipPending: () => state.skip,
        consumeSkip: () => { const skip = state.skip; state.skip = false; return skip; },
        consumeDeath: () => { const death = state.death; state.death = false; return death; },
        noteState: (rows, running) => { state.rows = rows; state.running = running; },
        finish: () => {}
    };
    const spies = [
        spyOn(Date, 'now').mockImplementation(() => state.now),
        spyOn(Game, 'inCombat').mockImplementation(() => state.combat),
        spyOn(Skills, 'xp').mockImplementation(() => state.xp),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 }),
        spyOn(Bank, 'isOpen').mockImplementation(() => state.bankOpen),
        spyOn(Bank, 'loaded').mockReturnValue(true),
        spyOn(Bank, 'ready').mockReturnValue(true),
        spyOn(Bank, 'items').mockImplementation(() => state.bankCoins ? [{ id: 995, name: 'Coins', count: state.bankCoins, slot: 0, comId: 5382, ops: [] }] : []),
        spyOn(Banking, 'open').mockImplementation(async () => { state.bankActions.push('open'); state.bankOpen = true; return true; }),
        spyOn(Bank, 'withdrawX').mockImplementation(async (name, qty) => {
            state.bankActions.push(`withdraw:${name}:${qty}`);
            state.bankCoins -= qty;
            state.coins += qty;
            return true;
        }),
        spyOn(Modals, 'close').mockImplementation(async () => {
            state.bankOpen = false;
            if (state.bankGain) state.ore++;
            return true;
        }),
        spyOn(GameMessages, 'recent').mockReturnValue([]),
        spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(Game, 'tile').mockReturnValue({ x: 3093, z: 3243, level: 0 }),
        spyOn(Inventory, 'used').mockReturnValue(0),
        spyOn(Inventory, 'free').mockReturnValue(28),
        spyOn(Inventory, 'items').mockImplementation(() => [
            ...(state.ore ? [new InvItem({ id: 436, name: 'Copper ore', count: state.ore, slot: 0, comId: 3214, ops: [] })] : []),
            ...(state.coins ? [new InvItem({ id: 995, name: 'Coins', count: state.coins, slot: 1, comId: 3214, ops: [] })] : [])
        ]),
        spyOn(Skills, 'level').mockReturnValue(99),
        spyOn(Skills, 'effective').mockReturnValue(99),
        spyOn(Quests, 'status').mockReturnValue('inProgress'),
        spyOn(Quests, 'points').mockReturnValue(100),
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined),
        spyOn(Execution, 'delayUntil').mockResolvedValue(true),
        spyOn(doric, 'readStage').mockReturnValue(0),
        spyOn(runemysteries, 'decide').mockImplementation(() => state.wait ? { kind: 'wait', reason: 'fixture wait' } : ({ kind: 'custom', name: 'gather ore', run: async () => {
            state.attempts++;
            if (state.gain) state.ore++;
            state.bankOpen = state.bankGain;
            return state.ok;
        } })),
        spyOn(doric, 'decide').mockReturnValue({ kind: 'custom', name: 'next quest', run: async () => false })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    const engine = new QuestEngine(host);
    for (const id of ['runemysteries', 'doric']) {
        engine['provisioned'].add(id);
        engine['deposited'].add(id);
        engine['freshened'].add(id);
    }
    return { engine, state, host };
}

async function execute(engine: QuestEngine, count: number): Promise<void> {
    for (let i = 0; i < count; i++) await engine.execute();
}

for (const oracle of ['flags', 'stage'] as const) {
    test(`does not park when the eighth false step advances only ${oracle}`, async () => {
        const { engine, state } = fixture();
        let reads = 0;
        const originalProgress = runemysteries.readProgress;
        const originalStage = runemysteries.readStage;
        restores.push(() => {
            runemysteries.readProgress = originalProgress;
            runemysteries.readStage = originalStage;
        });
        if (oracle === 'flags') {
            runemysteries.readProgress = async () => {
                reads++;
                return { stage: 1, flags: new Set(state.attempts >= 8 ? ['scroll-read'] : []) };
            };
        } else {
            runemysteries.readStage = async () => {
                reads++;
                return state.attempts >= 8 ? 2 : 1;
            };
        }
        await execute(engine, 8);
        expect(engine['runningId']).toBe('runemysteries');
        expect(reads).toBe(8);
        await engine.execute();
        expect(state.attempts).toBe(9);
        expect(engine['runningId']).toBe('runemysteries');
        expect(engine['noProgressCount']).toBe(1);
        expect(reads).toBe(9);
    });
}

test('an unreadable confirmation page still allows the next stage to clear a pending failure', async () => {
    const { engine, state, host } = fixture();
    host.automaticRecovery = () => true;
    const original = runemysteries.readStage;
    restores.push(() => { runemysteries.readStage = original; });
    let stage: number | undefined = 1;
    runemysteries.readStage = async () => stage;
    await execute(engine, 8);
    stage = undefined;
    state.wait = true;
    await engine.execute();
    expect(engine['recovery']).toBeNull();
    stage = 2;
    state.wait = false;
    await engine.execute();
    expect(engine['recovery']).toBeNull();
    expect(state.attempts).toBe(9);
    expect(engine['noProgressCount']).toBe(1);
});

test('a successful action during a journal gap clears a pending failure', async () => {
    const { engine, state, host } = fixture();
    host.automaticRecovery = () => true;
    const original = runemysteries.readStage;
    restores.push(() => { runemysteries.readStage = original; });
    runemysteries.readStage = () => state.ok ? undefined : 1;
    await execute(engine, 8);
    state.ok = true;
    await engine.execute();
    state.ok = false;
    await engine.execute();
    expect(engine['recovery']).toBeNull();
    expect(state.attempts).toBe(10);
});

test('parks eight unchanged failures and runs the next quest', async () => {
    const { engine, state } = fixture();
    await execute(engine, 9);
    expect(state.attempts).toBe(8);
    expect(state.running).toBe('doric');
    expect(state.rows.find(row => row.id === 'runemysteries')?.status).toBe('PARKED');
    expect(state.rows.find(row => row.id === 'runemysteries')?.reasons.join(' ')).toContain('gather ore');
});

test('confirms an unchanged oracle without executing a ninth failed step', async () => {
    const { engine, state } = fixture();
    const original = runemysteries.readStage;
    restores.push(() => { runemysteries.readStage = original; });
    runemysteries.readStage = async () => 1;
    await execute(engine, 9);
    expect(state.attempts).toBe(8);
    expect(engine['runningId']).toBeNull();
    await engine.execute();
    expect(state.running).toBe('doric');
    expect(state.rows.find(row => row.id === 'runemysteries')?.status).toBe('PARKED');
});

for (const interruption of ['skip', 'death'] as const) {
    test(`${interruption} clears a pending threshold confirmation`, async () => {
        const { engine, state } = fixture();
        const original = runemysteries.readStage;
        restores.push(() => { runemysteries.readStage = original; });
        runemysteries.readStage = async () => 1;
        await execute(engine, 8);
        state[interruption] = true;
        await execute(engine, 7);
        expect(engine['runningId']).toBe(interruption === 'skip' ? 'doric' : 'runemysteries');
    });
}

test('preserves false-returning retries that gain ore', async () => {
    const { engine, state } = fixture();
    state.gain = true;
    await execute(engine, 20);
    expect(state.ore).toBe(20);
    expect(state.running).toBe('runemysteries');
    expect(engine['noProgressCount']).toBe(0);
});

test('keeps a cooperative fight active through misses while combat XP advances', async () => {
    const { engine, state } = fixture();
    state.combat = true;
    for (let i = 0; i < 80; i++) {
        state.now += 1200;
        if (i % 10 === 0) state.xp++;
        await engine.execute();
    }
    expect(state.attempts).toBe(80);
    expect(engine['runningId']).toBe('runemysteries');
});

test('recognizes combat XP progress without the local health-bar combat flag', async () => {
    const {engine, state} = fixture();
    const decide = spyOn(runemysteries, 'decide').mockReturnValue({kind: 'custom', name: 'kill a goblin', run: async () => {
        state.attempts++;
        state.xp += 16;
        return false;
    }});
    restores.push(() => decide.mockRestore());
    await execute(engine, 30);
    expect(state.attempts).toBe(30);
    expect(engine['runningId']).toBe('runemysteries');
    expect(engine['noProgressCount']).toBe(0);
});

test('goblin mail gathering keeps fighting when its step yields before the drop', async () => {
    const { engine, state } = fixture();
    engine['bankKnown'] = true;
    state.coins = 500;
    state.combat = true;
    let hp = 30;
    const tile = { x: 2958, z: 3507, level: 0 };
    const spies = [
        spyOn(Game, 'tile').mockReturnValue(tile),
        spyOn(Game, 'myName').mockReturnValue('quest-combat-fixture'),
        spyOn(Reachability, 'probeable').mockReturnValue(true),
        spyOn(Reachability, 'canReach').mockReturnValue(true),
        spyOn(reader, 'worldTile').mockReturnValue(tile),
        spyOn(reader, 'selfSlot').mockReturnValue(0),
        spyOn(Input, 'interactNpc').mockReturnValue(true),
        spyOn(reader, 'groundItems').mockReturnValue([]),
        spyOn(reader, 'npcs').mockImplementation(() => [{ id: 100, index: 1, name: 'Goblin', level: 2, size: 1,
            tile: { ...tile, z: tile.z + 1 }, distance: 1, ops: ['Attack'], inCombat: true,
            health: hp, totalHealth: 30, faceEntity: 32768, anim: -1 }]),
        spyOn(Sustain, 'run').mockImplementation(async () => { hp--; state.xp += 4; }),
        spyOn(runemysteries, 'decide').mockImplementation(snap => goblinMailGatherStep(snap))
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    await execute(engine, 1);
    expect(hp).toBeLessThan(22);
    expect(engine['runningId']).toBe('runemysteries');
    expect(engine['noProgressCount']).toBe(0);
});

test('checks the bank before gathering acquirable supplies even with the coin float held', async () => {
    const {engine, state} = fixture();
    const items = runemysteries.record.items;
    restores.push(() => { runemysteries.record.items = items; });
    runemysteries.record.items = [{name: 'Copper ore', qty: 1, kind: 'acquirable'}];
    state.picked = new Set(['runemysteries']);
    state.coins = 1000;
    engine['provisioned'].delete('runemysteries');
    await engine.execute();
    expect(state.bankActions).toEqual(['open']);
    expect(engine['bankKnown']).toBe(true);
});

test('still parks a fight that makes no combat progress for over a minute', async () => {
    const { engine, state } = fixture();
    state.combat = true;
    for (let i = 0; i < 45; i++) {
        state.now += 1200;
        await engine.execute();
    }
    expect(engine['runningId']).toBe('runemysteries');
    for (let i = 0; i < 20; i++) {
        state.now += 1200;
        await engine.execute();
    }
    expect(state.rows.find(row => row.id === 'runemysteries')?.status).toBe('PARKED');
});

test('success resets the failed-attempt budget', async () => {
    const { engine, state } = fixture();
    await execute(engine, 7);
    state.ok = true;
    await engine.execute();
    state.ok = false;
    await execute(engine, 7);
    expect(engine['runningId']).toBe('runemysteries');
    await execute(engine, 2);
    expect(state.running).toBe('doric');
});

test('switching quests clears the failed-attempt budget', async () => {
    const { engine, state } = fixture();
    await execute(engine, 7);
    state.skip = true;
    await execute(engine, 7);
    expect(engine['runningId']).toBe('doric');
    await execute(engine, 2);
    expect(engine['runningId']).toBeNull();
});

test('observes partial progress after the bank settles and closes', async () => {
    const { engine, state } = fixture();
    state.bankGain = true;
    await execute(engine, 20);
    expect(state.ore).toBe(20);
    expect(engine['noProgressCount']).toBe(0);
    expect(state.running).toBe('runemysteries');
});

test('death recovery clears the failed-attempt budget', async () => {
    const { engine, state } = fixture();
    await execute(engine, 7);
    state.death = true;
    await engine.execute();
    await engine.execute();
    expect(state.bankActions).toEqual(['open']);
    await execute(engine, 7);
    expect(engine['runningId']).toBe('runemysteries');
    await execute(engine, 2);
    expect(state.running).toBe('doric');
});

test('successful unchanged steps retain their original watchdog budget', async () => {
    const { engine, state } = fixture();
    state.ok = true;
    await execute(engine, 8);
    expect(engine['runningId']).toBe('runemysteries');
    await execute(engine, 2);
    expect(state.attempts).toBe(9);
    expect(state.running).toBe('doric');
});

test('wait steps retain their separate fifteen-step budget', async () => {
    const { engine, state } = fixture();
    state.wait = true;
    await execute(engine, 14);
    expect(engine['runningId']).toBe('runemysteries');
    await execute(engine, 2);
    expect(state.running).toBe('doric');
});

test('an empty pack checks an unknown bank for the coin float before starting a quest', async () => {
    const { engine, state } = fixture();
    const { items } = runemysteries.record;
    const { coinFloat } = runemysteries;
    restores.push(() => { runemysteries.record.items = items; runemysteries.coinFloat = coinFloat; });
    runemysteries.record.items = [];
    runemysteries.coinFloat = 1000;
    state.picked = new Set(['runemysteries']);
    state.bankCoins = 6_204_130;
    engine['provisioned'].delete('runemysteries');
    engine['freshened'].delete('runemysteries');
    const used = spyOn(Inventory, 'used').mockImplementation(() => state.coins > 0 ? 1 : 0);
    restores.push(() => used.mockRestore());
    const status = spyOn(Quests, 'status').mockReturnValue('notStarted');
    restores.push(() => status.mockRestore());
    await execute(engine, 3);
    expect(state.bankActions).toEqual(['open', 'open', 'withdraw:Coins:1000']);
    expect(state.coins).toBe(1000);
    expect(state.attempts).toBe(1);
});

for (const supply of ['food', 'prayer'] as const) {
    test(`checks an unknown bank for ${supply} even when the quest needs no coins`, async () => {
        const { engine, state, host } = fixture();
        const { items } = runemysteries.record;
        const { coinFloat, food, pray } = runemysteries;
        restores.push(() => { runemysteries.record.items = items; runemysteries.coinFloat = coinFloat; runemysteries.food = food; runemysteries.pray = pray; });
        runemysteries.record.items = [];
        runemysteries.coinFloat = 0;
        runemysteries.food = supply === 'food' ? 8 : 0;
        runemysteries.pray = supply === 'prayer' ? { protect: 'melee', potions: 2 } : undefined;
        host.foodItem = () => 'Lobster';
        state.picked = new Set(['runemysteries']);
        engine['provisioned'].delete('runemysteries');
        await engine.execute();
        expect(state.bankActions).toEqual(['open']);
        expect(state.attempts).toBe(0);
    });
}

for (const scenario of [
    { name: 'unknown bank scans then withdraws banked mustHave supplies', bankKnown: false, bankCoins: 20000, coins: 0, ownsInventory: false, ticks: 3, actions: ['open', 'open', 'withdraw:Coins:1'], attempts: 1, blocked: false, held: 1 },
    { name: 'known empty bank gives up after three parks', bankKnown: true, bankCoins: 0, coins: 0, ownsInventory: false, ticks: 3, actions: [], attempts: 0, blocked: true, held: 0 },
    { name: 'carried supplies need no bank scan', bankKnown: false, bankCoins: 20000, coins: 1, ownsInventory: false, ticks: 1, actions: [], attempts: 1, blocked: false, held: 1 },
    { name: 'ownsInventory keeps control without an unknown-bank scan', bankKnown: false, bankCoins: 20000, coins: 0, ownsInventory: true, ticks: 1, actions: [], attempts: 1, blocked: false, held: 0 }
]) {
    test(scenario.name, async () => {
        const { engine, state } = fixture();
        const { items } = runemysteries.record;
        const { coinFloat, ownsInventory } = runemysteries;
        restores.push(() => { runemysteries.record.items = items; runemysteries.coinFloat = coinFloat; runemysteries.ownsInventory = ownsInventory; });
        runemysteries.record.items = [{ name: 'Coins', qty: 1, kind: 'mustHave' }];
        runemysteries.coinFloat = 0;
        runemysteries.ownsInventory = scenario.ownsInventory;
        state.picked = new Set(['runemysteries']);
        state.bankCoins = scenario.bankCoins;
        state.coins = scenario.coins;
        engine['bankKnown'] = scenario.bankKnown;
        engine['provisioned'].delete('runemysteries');
        await execute(engine, scenario.ticks);
        expect(state.bankActions).toEqual(scenario.actions);
        expect(state.coins).toBe(scenario.held);
        expect(state.attempts).toBe(scenario.attempts);
        expect(engine['blocked'].has('runemysteries')).toBe(scenario.blocked);
    });
}

test('keeps the actionable wait reason after exhausting retries', async () => {
    const { engine, state } = fixture();
    state.wait = true;
    state.picked = new Set(['runemysteries']);
    await execute(engine, 50);
    const row = state.rows.find(row => row.id === 'runemysteries');
    expect(row?.status).toBe('BLOCKED');
    expect(row?.reasons).toContain('waiting: fixture wait');
});

test('worn Excalibur passes the shared supply check and reaches the quest step', async () => {
    const { engine, state } = fixture();
    const items = runemysteries.record.items;
    restores.push(() => { runemysteries.record.items = items; });
    runemysteries.record.items = [{ name: 'Excalibur', qty: 1, kind: 'acquirable' }];
    const equipment = spyOn(Equipment, 'items').mockReturnValue([
        new InvItem({ id: 35, name: 'Excalibur', count: 1, slot: 3, comId: 1688, ops: [] })
    ]);
    restores.push(() => equipment.mockRestore());
    state.picked = new Set(['runemysteries']);
    state.coins = 1000;
    engine['bankKnown'] = true;
    engine['provisioned'].delete('runemysteries');
    expect(engine['readItemSnapshot']().counts.get('excalibur')).toBe(1);
    await engine.execute();
    expect(state.attempts).toBe(1);
    expect(state.bankActions).toEqual([]);
    expect(engine['provisioned'].has('runemysteries')).toBe(true);
});

test('escapes a completed unselected quest area before preparing the next quest', async () => {
    const { engine, state } = fixture();
    const original = doric.recover;
    restores.push(() => { doric.recover = original; });
    let inside = true;
    doric.recover = () => inside ? { kind: 'custom', name: 'leave trapped area', run: async () => { inside = false; return true; } } : null;
    state.picked = new Set(['runemysteries']);
    const status = spyOn(Quests, 'status').mockImplementation(name => name === doric.record.name ? 'complete' : 'inProgress');
    restores.push(() => status.mockRestore());
    await engine.execute();
    expect(inside).toBe(false);
    expect(state.attempts).toBe(0);
    expect(state.bankActions).toEqual([]);
    await engine.execute();
    expect(state.attempts).toBe(1);
});

test('failed escape stops with its cause instead of parking unrelated quests', async () => {
    const { engine, state, host } = fixture();
    const original = doric.recover;
    restores.push(() => { doric.recover = original; });
    doric.recover = () => ({ kind: 'custom', name: 'leave trapped area', run: async () => false });
    const messages: string[] = [];
    host.finish = reason => { messages.push(reason); };
    await execute(engine, 4);
    expect(messages).toEqual(['could not recover from Doric\'s Quest: leave trapped area after 4 attempts']);
    expect(state.attempts).toBe(0);
    expect(state.bankActions).toEqual([]);
    expect(engine['parked'].size).toBe(0);
});

test('failed completion retreat does not discard its exit and advance the queue', async () => {
    const { engine, host } = fixture();
    const original = doric.exit;
    restores.push(() => { doric.exit = original; });
    doric.exit = async () => false;
    const messages: string[] = [];
    host.finish = reason => { messages.push(reason); };
    for (let i = 0; i < 5; i++) expect(await engine['retreatToBank'](doric, 'doric', [])).toBe(false);
    expect(engine['retreated'].has('doric')).toBe(false);
    expect(messages).toEqual(['could not leave Doric\'s Quest after 4 attempts']);
});

for (const parked of [false, true]) {
    test(`resumes the quest owning the current area before queue order, parked=${parked}`, async () => {
        const { engine, state } = fixture();
        const original = doric.resumeAt;
        restores.push(() => { doric.resumeAt = original; });
        doric.resumeAt = tile => tile.x === 3093;
        if (parked) {
            engine['parked'].add('doric');
            engine['parkCounts'].set('doric', 1);
        }
        await engine.execute();
        expect(state.running).toBe('doric');
        expect(state.attempts).toBe(0);
        if (parked) expect(engine['parkCounts'].get('doric')).toBe(1);
    });
}

test('bankless quest areas bypass generic preparation without marking supplies stocked', async () => {
    const { engine, state } = fixture();
    const original = runemysteries.resumeAt;
    restores.push(() => { runemysteries.resumeAt = original; });
    runemysteries.resumeAt = () => true;
    engine['deposited'].delete('runemysteries');
    engine['provisioned'].delete('runemysteries');
    engine['freshened'].delete('runemysteries');
    const items = spyOn(Inventory, 'items').mockReturnValue([
        new InvItem({ id: 373, name: 'Swordfish', count: 1, slot: 0, comId: 3214, ops: [] })
    ]);
    restores.push(() => items.mockRestore());
    await engine.execute();
    expect(state.attempts).toBe(1);
    expect(state.bankActions).toEqual([]);
    expect(engine['provisioned'].has('runemysteries')).toBe(false);
    expect(engine['deposited'].has('runemysteries')).toBe(false);
});

for (const reason of ['blocked', 'skipped', 'unselected'] as const) {
    test(`does not attempt unrelated banking when the area owner is ${reason}`, async () => {
        const { engine, state, host } = fixture();
        const original = doric.resumeAt;
        restores.push(() => { doric.resumeAt = original; });
        doric.resumeAt = () => true;
        if (reason === 'blocked') engine['blocked'].set('doric', ['no progress after three parks']);
        if (reason === 'skipped') {
            engine['runningId'] = 'doric';
            state.skip = true;
        }
        if (reason === 'unselected') state.picked.delete('doric');
        const messages: string[] = [];
        host.finish = message => { messages.push(message); };
        await engine.execute();
        expect(messages).toHaveLength(1);
        expect(messages[0]).toContain('Doric\'s Quest');
        expect(messages[0]).toContain('cannot switch quests from this area');
        expect(state.attempts).toBe(0);
        expect(state.bankActions).toEqual([]);
    });
}

test('normal queue order is preserved outside quest-owned areas', async () => {
    const { engine, state } = fixture();
    const original = doric.resumeAt;
    restores.push(() => { doric.resumeAt = original; });
    doric.resumeAt = tile => tile.x === 7777;
    await engine.execute();
    expect(state.running).toBe('runemysteries');
    expect(state.attempts).toBe(1);
});

for (const kind of ['wait', 'custom'] as const) {
    test(`live partner ${kind} retains the quest without exhausting recovery`, async () => {
        const { engine, state, host } = fixture();
        host.automaticRecovery = () => true;
        host.waitingForPartner = () => true;
        state.picked = new Set(['runemysteries']);
        const decide = spyOn(runemysteries, 'decide').mockReturnValue(kind === 'wait'
            ? { kind, reason: 'waiting for partner', cooperative: true }
            : { kind, name: 'take-key with partner', cooperative: true, run: async () => false });
        restores.push(() => decide.mockRestore());
        for (let i = 0; i < 25; i++) {
            state.now += 15_000;
            await engine.execute();
        }
        expect(engine['recovery']).toBeNull();
        expect(engine['runningId']).toBe('runemysteries');
        expect(engine['restartCounts'].size).toBe(0);
        host.waitingForPartner = () => false;
        await execute(engine, 16);
        expect(engine['restartCounts'].get('runemysteries')).toBeGreaterThan(0);
    });
}

test('parks a stalled handoff at the rendezvous without banking the trade items', async () => {
    const { engine, state, host } = fixture();
    host.automaticRecovery = () => true;
    host.waitingForPartner = () => false;
    state.picked = new Set(['runemysteries']);
    const decide = spyOn(runemysteries, 'decide').mockReturnValue({ kind: 'custom', name: 'take-key with Kansas', cooperative: true, handoffAt: new Tile(3094,3243), run: async () => false });
    restores.push(() => decide.mockRestore());
    await engine.execute();
    for (let i = 0; i < 4; i++) {
        state.now += 90_000;
        await engine.execute();
    }
    expect(engine['parkedReasons'].get('runemysteries')).toEqual(['partner handoff stalled at the meeting point: take-key with Kansas']);
    expect(engine['recovery']).toBeNull();
    expect(engine['restartCounts'].size).toBe(0);
});

test('a live partner does not hide an unrelated stuck quest step', async () => {
    const { engine, state, host } = fixture();
    host.waitingForPartner = () => true;
    state.picked = new Set(['runemysteries']);
    await execute(engine, 8);
    expect(engine['parked'].has('runemysteries')).toBe(true);
});

test('cooperative heartbeats cannot indefinitely hide a stalled partnership', async () => {
    const { engine, state, host } = fixture();
    host.automaticRecovery = () => true;
    host.waitingForPartner = () => true;
    host.partnerProgressKey = () => 'stage:9';
    state.picked = new Set(['runemysteries']);
    const decide = spyOn(runemysteries, 'decide').mockReturnValue({ kind: 'custom', name: 'take-key', cooperative: true, run: async () => false });
    restores.push(() => decide.mockRestore());
    await engine.execute();
    state.now += 600_001;
    await engine.execute();
    expect(engine['restartCounts'].get('runemysteries')).toBe(1);
});

test('a partner advancing its stage renews the cooperative progress timeout', async () => {
    const { engine, state, host } = fixture();
    host.automaticRecovery = () => true;
    host.waitingForPartner = () => true;
    let stage = 8;
    host.partnerProgressKey = () => String(stage);
    state.picked = new Set(['runemysteries']);
    const decide = spyOn(runemysteries, 'decide').mockReturnValue({ kind: 'wait', reason: 'partner', cooperative: true });
    restores.push(() => decide.mockRestore());
    await engine.execute();
    state.now += 500_000;
    stage++;
    await engine.execute();
    state.now += 500_000;
    await engine.execute();
    expect(engine['restartCounts'].size).toBe(0);
});

test('a completed quest step returns to the tick-paced runner immediately', async () => {
    const { engine, state } = fixture();
    state.ok = true;
    state.gain = true;
    await engine.execute();
    expect(state.attempts).toBe(1);
    expect(Execution.delayTicks).not.toHaveBeenCalled();
});

test('a new session resumes a selected journal quest before starting another', async () => {
    const {engine, state} = fixture();
    const journal = spyOn(Quests, 'status').mockImplementation(name => name === doric.record.name ? 'inProgress' : 'notStarted');
    restores.push(() => journal.mockRestore());
    await engine.execute();
    expect(state.running).toBe('doric');
});

test('when two quests are in progress a new session resumes the saved quest', async () => {
    const {host, state} = fixture();
    await new QuestEngine(host, 'doric').execute();
    expect(state.running).toBe('doric');
});

test('a restart waits for the saved quest journal before selecting another ready quest', async () => {
    const {host, state} = fixture();
    const journal = spyOn(Quests, 'status').mockImplementation(name => name === doric.record.name ? 'unknown' : 'notStarted');
    restores.push(() => journal.mockRestore());
    const engine = new QuestEngine(host, 'doric');
    await engine.execute();
    expect(state.running).toBeNull();
    expect(state.bankActions).toEqual([]);
    journal.mockReturnValue('inProgress');
    await engine.execute();
    expect(state.running).toBe('doric');
});

test('a saved quest excluded from the current queue cannot override the selection', async () => {
    const {host, state} = fixture();
    state.picked.delete('doric');
    await new QuestEngine(host, 'doric').execute();
    expect(state.running).toBe('runemysteries');
});

test('reports a confirmed stall before refresh and closes it only after quest progression', async () => {
    const { engine, state, host } = fixture();
    host.automaticRecovery = () => true;
    let stage = 2;
    let line = 'Which route did you take?';
    runemysteries.readStage = () => {
        if (state.attempts >= 8) line = '';
        return stage;
    };
    const dialogue = spyOn(reader, 'chatModalTexts').mockImplementation(() => line ? [line] : []);
    restores.push(() => dialogue.mockRestore());
    state.ore = 4;
    const events: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { events.push(event); };
    const journal = spyOn(Quests, 'journal').mockImplementation(async () => {
        expect(events).toHaveLength(1);
        state.ore = 0;
        return [];
    });
    restores.push(() => journal.mockRestore());
    await execute(engine, 8);
    expect(events).toHaveLength(0);
    await execute(engine, 2);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
        quest: 'runemysteries', step: 'gather ore', stage: 2, status: 'open',
        evidence: { inventory: [[436, 4]], dialogue: ['Which route did you take?'], tile: { x: 3093, z: 3243, level: 0 } }
    });
    expect(events[0].evidence.trace).toHaveLength(8);
    expect(journal).toHaveBeenCalledTimes(1);
    await engine.execute();
    expect(events).toHaveLength(1);
    stage++;
    await engine.execute();
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ status: 'recovered', occurrence: events[0].occurrence, stage: 2, step: 'gather ore' });
});

test('death limit updates the first occurrence with the terminal cause', async () => {
    const { engine, state, host } = fixture();
    host.automaticRecovery = () => true;
    const events: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { events.push(event); };
    await engine.execute();
    for (let death = 0; death < 3; death++) {
        state.death = true;
        await engine.execute();
    }
    expect(events.map(event => event.status)).toEqual(['open', 'blocked']);
    expect(events[1].occurrence).toBe(events[0].occurrence);
    expect(events[1].evidence.outcome).toContain('3 deaths');
});

test('skipping a quest does not produce a failure report', async () => {
    const { engine, state, host } = fixture();
    host.reportQuest = () => { throw new Error('unexpected report'); };
    const log = spyOn(host, 'reportQuest');
    await engine.execute();
    state.skip = true;
    await engine.execute();
    expect(log).not.toHaveBeenCalled();
});

test('keeps a dialogue mismatch from the failed quest step after the menu closes', async () => {
    const { engine, host } = fixture();
    const mismatch = "no preferred option in [I've completed the quest. | Goodbye.]";
    const events: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { events.push(event); };
    const decide = spyOn(runemysteries, 'decide').mockReturnValue({
        kind: 'custom', name: 'talk to Radimus', run: async log => {
            log('unrelated raw sublog');
            log(mismatch);
            return false;
        }
    });
    restores.push(() => decide.mockRestore());
    await execute(engine, 8);
    expect(events).toHaveLength(1);
    expect(events[0].evidence.trace).toContainEqual({ step: 'talk to Radimus', ok: false, ms: 0, dialogueMismatch: mismatch });
    expect(JSON.stringify(events)).not.toContain('unrelated raw sublog');
});

test('only a step that worked and changed the pack is done, so that nothing needs a tick before the next one', async () => {
    const { engine, state } = fixture();
    state.ok = true;
    state.gain = true;
    await engine.execute();
    expect(engine.takeStepDone()).toBe(true);
    expect(engine.takeStepDone()).toBe(false);
    state.gain = false;
    await engine.execute();
    expect(engine.takeStepDone()).toBe(false);
    state.ok = false;
    state.gain = true;
    await engine.execute();
    expect(engine.takeStepDone()).toBe(false);
});

for (const scenario of [
    { name: 'the staff that left the hand', draws: [true], wields: [true], hand: 'Rune scimitar', steps: ['withdraw Rune scimitar', 'equip Rune scimitar', 'banking spillover', 'withdraw Coins'] },
    { name: 'a blade the server refuses', draws: [true], wields: [false, false], hand: 'Staff of air', steps: ['withdraw Rune scimitar', 'equip Rune scimitar', 'equip Rune scimitar', 'banking spillover', 'withdraw Coins'] },
    { name: 'the staff after a draw that failed once', draws: [false, true], wields: [true], hand: 'Rune scimitar', steps: ['withdraw Rune scimitar', 'withdraw Rune scimitar', 'equip Rune scimitar', 'banking spillover', 'withdraw Coins'] }
]) {
    test(`a melee quest arms an idle hand and banks ${scenario.name} before it draws its supplies`, async () => {
        const { engine, state, host } = fixture();
        const { items } = runemysteries.record;
        const { coinFloat, melee } = runemysteries;
        restores.push(() => { runemysteries.record.items = items; runemysteries.coinFloat = coinFloat; runemysteries.melee = melee; });
        runemysteries.record.items = [];
        runemysteries.coinFloat = 1000;
        runemysteries.melee = true;
        state.picked = new Set(['runemysteries']);
        const steps: string[] = [];
        host.noteState = (_rows, _id, desc) => { steps.push(desc.replace(/×\d+$/, '')); };
        const obj = (id: number, name: string, count = 1) => ({ id, name, count, slot: 3, comId: 3214, ops: ['Wield'] });
        const bank = [obj(1333, 'Rune scimitar'), obj(995, 'Coins', 5000)];
        const pack: typeof bank = [];
        const hand = [obj(1381, 'Staff of air')];
        const move = (from: typeof bank, to: typeof bank, id: number) => { to.push(...from.splice(from.findIndex(item => item.id === id), 1)); };
        const draws = [...scenario.draws], wields = [...scenario.wields];
        const spies = [
            spyOn(Bank, 'items').mockImplementation(() => bank),
            spyOn(Bank, 'withdrawXById').mockImplementation(async id => { const ok = draws.shift() ?? true; if (ok) move(bank, pack, id); return ok; }),
            spyOn(Bank, 'withdrawX').mockImplementation(async () => { move(bank, pack, 995); return true; }),
            spyOn(Bank, 'backpackReady').mockResolvedValue(true),
            spyOn(Modals, 'closeIfOpen').mockImplementation(async () => { state.bankOpen = false; }),
            spyOn(Bank, 'depositAllMatching').mockImplementation(async match => {
                for (const item of pack.filter(item => match(item.name, item.id))) move(pack, bank, item.id);
            }),
            spyOn(Inventory, 'items').mockImplementation(() => pack.map(item => new InvItem(item))),
            spyOn(Equipment, 'items').mockImplementation(() => hand.map(item => new InvItem(item))),
            spyOn(Equipment, 'equip').mockImplementation(async () => { const ok = wields.shift() ?? true; if (ok) { move(hand, pack, 1381); move(pack, hand, 1333); } return ok; })
        ];
        restores.push(...spies.map(spy => () => spy.mockRestore()));
        state.bankOpen = true;
        engine['refreshBankCounts']();
        state.bankOpen = false;
        engine['provisioned'].delete('runemysteries');
        await execute(engine, scenario.steps.length);
        expect(steps.filter(step => !step.startsWith('checking'))).toEqual(scenario.steps);
        expect(hand.map(item => item.name)).toEqual([scenario.hand]);
        expect(pack.map(item => item.name)).toEqual(['Coins']);
        await engine.execute();
        expect(steps.at(-1)).toBe('gather ore');
    });
}

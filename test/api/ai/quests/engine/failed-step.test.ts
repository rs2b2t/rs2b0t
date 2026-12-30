import { afterEach, expect, spyOn, test } from 'bun:test';
import Tile from '#/bot/geometry/Tile.js';
import { actions, reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { QuestBankReset } from '#/bot/api/ai/quests/engine/recovery.js';
import { NO_PROGRESS_WARN } from '#/bot/api/ai/quests/engine/watchdog.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Loc } from '#/bot/api/locs/Locs.js';
import { itemName } from '#/bot/data/itemName.js';
import { SHOP_DB } from '#/bot/data/shopdb.js';
import type { QueueRow } from '#/bot/api/ai/quests/engine/queue.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { deathplateau } from '#/bot/api/ai/quests/defs/deathplateau/index.js';
import { DS_LOC, DS_NPC } from '#/bot/api/ai/quests/defs/dragonslayer/areas.js';
import { dragonslayer } from '#/bot/api/ai/quests/defs/dragonslayer/index.js';
import { DEATH_DICE_MAIN } from '#/bot/api/ai/quests/defs/deathplateau/areas.js';
import { CB_QUEST, CB_TILE } from '#/bot/api/ai/quests/defs/chompybird/areas.js';
import { CookState } from '#/bot/api/ai/quests/defs/chompybird/cook.js';
import * as chompyDialogue from '#/bot/api/ai/quests/defs/chompybird/dialogue.js';
import { eadgar } from '#/bot/api/ai/quests/defs/eadgar/index.js';
import { fremenniktrials } from '#/bot/api/ai/quests/defs/fremenniktrials/index.js';
import { resetBardLatch } from '#/bot/api/ai/quests/defs/fremenniktrials/bard.js';
import * as fremennikSupplies from '#/bot/api/ai/quests/defs/fremenniktrials/supplies.js';
import { grandtree } from '#/bot/api/ai/quests/defs/grandtree/index.js';
import { GRAIL_TILE } from '#/bot/api/ai/quests/defs/holygrail/areas.js';
import * as grail from '#/bot/api/ai/quests/defs/holygrail/legs.js';
import { horror } from '#/bot/api/ai/quests/defs/horror/index.js';
import { waterfall } from '#/bot/api/ai/quests/defs/waterfall.js';
import { restlessghost } from '#/bot/api/ai/quests/defs/restlessghost.js';
import { heroquest, HERO_STAGE } from '#/bot/api/ai/quests/defs/heroquest/index.js';
import { HERO_ID, HERO_NPC, HERO_TILE } from '#/bot/api/ai/quests/defs/heroquest/areas.js';
import { HeroConfig } from '#/bot/api/ai/quests/defs/heroquest/config.js';
import { readHeroQuestProgress, resetHeroQuestProgress } from '#/bot/api/ai/quests/defs/heroquest/journal.js';
import { ArravConfig } from '#/bot/api/ai/quests/defs/shieldofarrav/config.js';
import { resetGangCache } from '#/bot/api/ai/quests/defs/shieldofarrav/index.js';
import { SV_TILE } from '#/bot/api/ai/quests/defs/shilo/areas.js';
import { IKOV_TILE } from '#/bot/api/ai/quests/defs/ikov/areas.js';
import { resetLegendsProgress } from '#/bot/api/ai/quests/defs/legends/journal.js';
import * as dungeon from '#/bot/api/ai/quests/defs/ikov/dungeon.js';
import { AbstractBot } from '#/bot/api/bot/Bot.js';
import { RandomEvents } from '#/bot/runtime/randomevents/RandomEvents.js';
import { Scheduler } from '#/bot/runtime/Scheduler.js';
import { ScriptContext } from '#/bot/runtime/ScriptContext.js';
import { StallGuard } from '#/bot/runtime/StallGuard.js';
import { Supervisor } from '#/bot/runtime/Supervisor.js';
import { PartnerCoordinator } from '#/bot/scripts/AIOQuester/partnerships.js';
import { WalkOut } from '#/bot/api/ai/quests/exec/walkout.js';
import * as primitives from '#/bot/api/ai/quests/exec/primitives.js';
import * as questSteps from '#/bot/api/ai/quests/exec/steps.js';
import { item } from '../startup-bank.fixture.js';
import { RG_NPC, RG_TILE } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import * as regicidePass from '#/bot/api/ai/quests/defs/regicide/pass.js';
import * as pockets from '#/bot/api/ai/quests/defs/regicide/pockets.js';
import { REGICIDE, RG_STAGE } from '#/bot/api/ai/quests/defs/regicide/journal.js';
import { decide as decidePass, upass } from '#/bot/api/ai/quests/defs/upass/index.js';
import { UP_TILE } from '#/bot/api/ai/quests/defs/upass/areas.js';
import * as pass from '#/bot/api/ai/quests/defs/upass/pass.js';
import { TO_RAILINGS } from '#/bot/api/ai/quests/defs/upass/railings.js';
import { doric } from '#/bot/api/ai/quests/defs/doric.js';
import { goblinMailGatherStep } from '#/bot/api/ai/quests/defs/goblindiplomacy.js';
import * as bones from '#/bot/api/ai/quests/defs/watchtower/bones.js';
import { Fight, Retreat } from '#/bot/api/combat/hunting/combat.js';
import { gapTo } from '#/bot/api/combat/hunting/logic.js';
import * as hunting from '#/bot/api/combat/hunting/supply.js';
import { GroundItem } from '#/bot/api/grounditems/GroundItems.js';
import * as workshop from '#/bot/api/ai/quests/defs/elementalworkshop/workshop.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Shop } from '#/bot/api/shop/Shop.js';
import { expectedStock, TICK_MS } from '#/bot/api/shop/StockModel.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Input } from '#/bot/input/Input.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';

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

function messengerFixture(deliveryMs: number, interruptMs = Infinity, gear = { coins: 959, bow: 843, food: 1901, worn: [1305, 1127, 1079] }) {
    const { engine, state, host } = fixture();
    state.now = 1_000_000;
    state.picked = new Set(['regicide']);
    engine['bankKnown'] = true;
    engine['freshened'].add('regicide');
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const pack = [995, 1759, 1759, 1759, 1759, 1275, 954, 954, 954, 882, 590, 233, gear.bow, 952, ...Array<number>(8).fill(gear.food)]
        .map((id, slot) => new InvItem({ ...item(id, itemName(id), slot), count: id === 995 ? gear.coins : id === 882 ? 10 : 1 }));
    const due = state.now + deliveryMs;
    const deliver = () => pack.push(new InvItem(item(3206, "King's message", pack.length)));
    const interruptAt = state.now + interruptMs;
    const active = Scheduler.active;
    const ctx = new ScriptContext();
    Scheduler.active = ctx;
    restores.push(() => { Scheduler.active = active; Supervisor.resetProgress(); });
    const spies = [
        spyOn(performance, 'now').mockImplementation(() => state.now),
        spyOn(Quests, 'status').mockImplementation(name => name === REGICIDE ? 'notStarted' : 'complete'),
        spyOn(Quests, 'journal').mockImplementation(async () => [state.now >= due
            ? 'A courier has given me a message.' : 'King Lathas will send word when I can start this quest.']),
        spyOn(Game, 'tile').mockReturnValue(RG_TILE.ARDOUGNE_BANK),
        spyOn(reader, 'worldTile').mockReturnValue(RG_TILE.ARDOUGNE_BANK),
        spyOn(RandomEvents, 'detect').mockReturnValue(null),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(Inventory, 'items').mockReturnValue(pack),
        spyOn(Inventory, 'free').mockImplementation(() => 28 - pack.length),
        spyOn(Equipment, 'items').mockReturnValue(gear.worn.map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(EventSignal, 'pending').mockImplementation(() => state.now === interruptAt),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(reader, 'chatContinueComId').mockReturnValue(-1),
        spyOn(Traversal, 'walkResilient').mockResolvedValue(false),
        spyOn(Execution, 'delayUntil').mockImplementation(async (ready, timeout = 6000) => {
            state.now = Math.min(due, state.now + timeout, state.now < interruptAt ? interruptAt : Infinity);
            if (state.now === due) deliver();
            return ready();
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    const bot = new class extends AbstractBot { loop(): void {} }();
    Supervisor.resetProgress();
    return { engine, state, incidents, ctx, bot, due, deliver };
}

test.each([
    { gapMs: 138_067, retryMs: 7_078, coins: 955, bow: 861, worn: [1303, 1035, 1033] },
    { gapMs: 518_988, retryMs: 4_086, coins: 969, bow: 857, worn: [87, 1305, 1135, 1099, 1065, 89, 78] }
])('Regicide waits through a $gapMs ms frame gap for a late summons without triggering five-minute recovery', async ({ gapMs, retryMs, coins, bow, worn }) => {
    const delayUntil = Execution.delayUntil;
    const { engine, state, ctx, incidents, due, deliver } = messengerFixture(720_000, Infinity, {
        coins, bow, food: 385, worn
    });
    const lastPumpAt = Scheduler['lastPumpAt'];
    const shifts = Scheduler.gapShifts;
    restores.push(() => { Scheduler['lastPumpAt'] = lastPumpAt; Scheduler.gapShifts = shifts; });
    ctx.loopInFlight = true;
    const wait = spyOn(Execution, 'delayUntil').mockImplementationOnce((ready, timeout) => {
        const pending = delayUntil(ready, timeout);
        Scheduler['lastPumpAt'] = state.now;
        state.now += gapMs;
        Scheduler['pump']();
        while (ctx.waiters.length && state.now < due) {
            state.now = Math.min(due, state.now + 20);
            if (state.now === due) deliver();
            Scheduler['pump']();
        }
        return pending;
    });
    restores.push(() => wait.mockRestore());
    await engine.execute();
    state.now += retryMs;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(engine['traces'].get('regicide')?.[0]).toMatchObject({ step: "wait for the King's messenger", ok: true, ms: 720_000 });
    expect(engine.coordinationProgress().get('regicide')?.stage).toBe(RG_STAGE.RECEIVED_MESSAGE);
});

test('Regicide reaches the Lathas step when the summons lands at tick 1200 without visible dialogue', async () => {
    const { engine, state, incidents, ctx, bot } = messengerFixture(720_000);
    const restart = spyOn(StallGuard, 'requestRestart').mockImplementation(() => {});
    restores.push(() => restart.mockRestore());
    for (let i = 0; i < 8; i++) {
        await Supervisor.intercept(ctx, bot)?.run();
        expect(restart.mock.calls).toEqual([]);
        await engine.execute();
        if (engine.coordinationProgress().get('regicide')?.stage === RG_STAGE.RECEIVED_MESSAGE) break;
    }
    expect(incidents).toEqual([]);
    expect(engine['traces'].get('regicide')).toMatchObject([
        { step: "wait for the King's messenger", ok: true },
        { step: 'take the commission from King Lathas' }
    ]);
    expect(ctx.lastReportedProgressAt).toBe(state.now);
});

async function interruptMessengerWait(deliveryMs: number) {
    const run = messengerFixture(deliveryMs, 318_047, { coins: 955, bow: 861, food: 385, worn: [1303, 1035, 1033] });
    const { engine, state } = run;
    const start = state.now;
    await engine.execute();
    expect(engine['traces'].get('regicide')).toMatchObject([{ step: "wait for the King's messenger", ok: false, ms: 318_047 }]);
    state.now += 7_078;
    return { ...run, start };
}

test('Regicide resumes an interrupted messenger wait after five minutes', async () => {
    const { engine, incidents } = await interruptMessengerWait(720_000);
    await engine.execute();
    expect(incidents).toEqual([]);
    await engine.execute();
    expect(engine.coordinationProgress().get('regicide')?.stage).toBe(RG_STAGE.RECEIVED_MESSAGE);
});

test('Regicide keeps the original messenger deadline across an interrupt', async () => {
    const { engine, state, start, incidents } = await interruptMessengerWait(Infinity);
    await engine.execute();
    expect(state.now - start).toBe(750_000);
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 0, step: "wait for the King's messenger" }]);
});

test('Regicide still recovers when the messenger never arrives', async () => {
    const { engine, state, incidents, ctx, bot } = messengerFixture(Infinity);
    const start = state.now;
    for (let i = 0; i < 2; i++) {
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        await engine.execute();
    }
    expect(state.now - start).toBeGreaterThanOrEqual(720_000);
    expect(state.now - start).toBeLessThan(900_000);
    expect(engine['traces'].get('regicide')).toMatchObject([{ ok: false }]);
    expect(incidents).toMatchObject([{ stage: 0, step: "wait for the King's messenger", reason: expect.stringContaining('log back in after completing Underground Pass') }]);
    expect(engine['recovery']?.mode).toBe('refresh');
});

test('Regicide accepts a summons confirmed only by the journal after the wait', async () => {
    const { engine, state, ctx, bot } = messengerFixture(Infinity);
    const start = state.now;
    const journal = spyOn(Quests, 'journal').mockImplementation(async () => state.now === start
        ? ['King Lathas will send word when I can start this quest.'] : ['A courier has given me a message.']);
    restores.push(() => journal.mockRestore());
    expect(Supervisor.intercept(ctx, bot)).toBeNull();
    await engine.execute();
    expect(Supervisor.intercept(ctx, bot)).toBeNull();
    expect(engine['traces'].get('regicide')).toMatchObject([{ ok: true }]);
});

test('a missing messenger and unreadable journal still trigger the watchdog', async () => {
    const { engine, ctx, bot } = messengerFixture(Infinity);
    const journal = spyOn(Quests, 'journal').mockResolvedValue([]);
    restores.push(() => journal.mockRestore());
    expect(Supervisor.intercept(ctx, bot)).toBeNull();
    await engine.execute();
    expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
});

test('Regicide waits for healing at the tracker before retrying the soldier without food', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['regicide']);
    engine['bankKnown'] = true;
    engine['lastBankIdCounts'].set(1891, 188);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const pack = [1759, 1759, 1759, 1759, 1275, 3208, 954, 954, 882, 590, 233, 843, 952, 3206]
        .map((id, slot) => ({ ...item(id, itemName(id), slot), count: id === 882 ? 9 : 1 }));
    let tile = RG_TILE.TRACKER;
    let reads = 0;
    const start = state.now;
    const health = () => (28 + Math.floor((state.now - start) / 60_000)) / 80;
    let attacked = false;
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === REGICIDE ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockImplementation(async () => ++reads % 2 ? ['I asked the tracker about the tracks.'] : []),
        spyOn(Game, 'tile').mockImplementation(() => tile),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false),
        spyOn(Skills, 'hpFraction').mockImplementation(health),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(slot => new InvItem(slot))),
        spyOn(Equipment, 'items').mockReturnValue([1305, 1127, 1079].map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(Execution, 'delayUntil').mockImplementation(async (ready, timeout = 6000) => {
            const until = state.now + timeout;
            while (state.now < until && !ready()) state.now += 1000;
            return ready();
        }),
        spyOn(pockets, 'travelTirannwn').mockImplementation(async dest => {
            expect(health()).toBeGreaterThanOrEqual(0.4);
            tile = dest;
            return true;
        }),
        spyOn(reader, 'npcs').mockImplementation(() => tile === RG_TILE.OLD_CAMP_WEST && !attacked ? [{
            id: RG_NPC.OLD_CAMP_GUARD, index: 1, name: 'Tyras guard', anim: -1, level: 0, size: 1, tile, distance: 1,
            ops: ['Attack'], inCombat: false, health: 110, totalHealth: 110, faceEntity: -1
        }] : []),
        spyOn(Input, 'interactNpc').mockImplementation(() => { attacked = true; return true; })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (let i = 0; i < 17 && !incidents.length && !attacked; i++) {
        await engine.execute();
        state.now += 1000;
    }
    expect(incidents).toEqual([]);
    expect(attacked).toBe(true);
    expect(engine['traces'].get('regicide')).toMatchObject([{ step: 'kill the soldier in the dense wood', ok: true }]);
});

test.each([
    { from: 'retreat', start: RG_TILE.CAMP_RETREAT, hit: 0 },
    { from: 'entrance', start: RG_TILE.CAMP_ENTRANCE, hit: 0 },
    { from: 'retreat', start: RG_TILE.CAMP_RETREAT, hit: 15 }
])('Regicide retries the camp guard from the $from without recrossing the tripwire after healing (opening hit $hit)', async ({ start, hit }) => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['regicide']);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const pack = [1759, 1759, 1759, 1759, 1275, 3208, 954, 954, 882, 590, 233, 843, 952, 3206]
        .map((id, slot) => ({ ...item(id, itemName(id), slot), count: id === 882 ? 9 : 1 }));
    let tile = start;
    let hp = 26;
    let guard = false;
    let attacked = false;
    let defeated = false;
    const crossings: string[] = [];
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === REGICIDE ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockImplementation(async () => [defeated
            ? 'Pushing my way through the undergrowth'
            : 'I asked the tracker about the tracks.']),
        spyOn(Game, 'tile').mockImplementation(() => tile),
        spyOn(Game, 'autoRetaliateOn').mockImplementation(() => defeated),
        spyOn(Skills, 'level').mockImplementation(name => name === 'hitpoints' ? 80 : 99),
        spyOn(Skills, 'effective').mockImplementation(name => name === 'hitpoints' ? hp : 99),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(slot => new InvItem(slot))),
        spyOn(Equipment, 'items').mockReturnValue([1305, 1127, 1079].map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
            state.now += 60_000;
            hp++;
            return ready();
        }),
        spyOn(pockets, 'travelTirannwn').mockImplementation(async (dest, _radius, stage) => {
            const route = pockets.planRoute(pockets.pocketAt(tile)!, pockets.pocketAt(dest)!, stage)!;
            for (const { seam } of route) {
                crossings.push(seam.loc);
                if (seam.loc === 'regicide_trap_tripwire') hp--;
            }
            tile = dest;
            return true;
        }),
        spyOn(reader, 'locs').mockImplementation(() => tile === RG_TILE.CAMP_ENTRANCE ? [
            { id: 3998, typecode: 0, name: 'Dense forest', tile: new Tile(2187, 3169), distance: 2, ops: ['Enter'] }
        ] : []),
        spyOn(Loc.prototype, 'interact').mockImplementation(op => {
            guard = op === 'Enter';
            return guard;
        }),
        spyOn(reader, 'npcs').mockImplementation(() => guard && !defeated && tile === RG_TILE.CAMP_ENTRANCE ? [{
            id: RG_NPC.CAMP_GUARD, index: 1, name: 'Tyras guard', anim: -1, level: 0, size: 1, tile, distance: 1,
            ops: ['Attack'], inCombat: false, health: 110, totalHealth: 110, faceEntity: -1
        }] : []),
        spyOn(Input, 'interactNpc').mockImplementation(() => { attacked = true; return true; }),
        spyOn(Execution, 'delayTicks').mockImplementation(async () => {
            if (!attacked || tile !== RG_TILE.CAMP_ENTRANCE) return;
            if (hit) {
                hp -= hit;
                hit = 0;
                return;
            }
            defeated = true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await execute(engine, 2);
    expect(incidents).toEqual([]);
    expect(crossings).not.toContain('regicide_trap_tripwire');
    expect(attacked).toBe(true);
    expect(engine.coordinationProgress().get('regicide')?.stage).toBe(RG_STAGE.DEFEATED_GUARD);
});

const campRetry = {
    inventory: [882, 590, 995, 861, 952, 3208, 1617, 1623, 1969, 1275, 233, 1759, 1759, 1759, 1759, 3206, 954, 954],
    worn: [1305, 1540],
    attempts: [25_946, 9112, 9127, 4895, 7325, 63_718, 11_499, 37_879],
    gap: 0
};
const campInterruptions = {
    inventory: [1759, 1759, 1759, 1759, 1275, 3208, 954, 954, 882, 590, 233, 861, 952, 1971, 1971, 1917, 1917],
    worn: [1305],
    attempts: [46_918, 9101, 25_965, 767, 25_934, 34_317, 4907, 4901],
    gap: 2400
};

test.each([
    { ...campRetry, heals: 2, result: 'retries the guard when healing during the wait' },
    { ...campRetry, heals: 0, result: 'starts recovery without healing' },
    { ...campInterruptions, heals: 2, result: 'counts healing between retries' },
    { ...campInterruptions, heals: 0, result: 'still recovers when HP stays flat between retries' },
    { ...campInterruptions, attempts: Array(8).fill(5100), heals: 1, result: 'counts a first heal just before recovery' }
])('Regicide $result after eight interrupted attempts at the camp retreat', async ({ inventory, worn, attempts, gap, heals }) => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['regicide']);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const pack = inventory.map((id, slot) => ({ ...item(id, itemName(id), slot), count: id === 882 ? 9 : id === 995 ? 7062 : 1 }));
    let interruptAt = Infinity;
    let healAt = heals ? state.now + 60_000 : Infinity;
    let hp = 26;
    function advance(to: number) {
        state.now = to;
        if (state.now >= healAt) {
            hp++;
            healAt += 60_000;
        }
    }
    const travel = spyOn(pockets, 'travelTirannwn').mockResolvedValue(false);
    const spies = [
        travel,
        spyOn(Quests, 'status').mockImplementation(name => name === REGICIDE ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue(['I asked the tracker about the tracks.']),
        spyOn(Game, 'tile').mockReturnValue(RG_TILE.CAMP_RETREAT),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false),
        spyOn(Skills, 'level').mockImplementation(name => name === 'hitpoints' ? 80 : 99),
        spyOn(Skills, 'effective').mockImplementation(name => name === 'hitpoints' ? hp : 99),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(slot => new InvItem(slot))),
        spyOn(Equipment, 'items').mockReturnValue(worn.map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(EventSignal, 'pending').mockImplementation(() => state.now === interruptAt),
        spyOn(Execution, 'delayUntil').mockImplementation(async (ready, timeout = 6000) => {
            advance(Math.min(healAt, interruptAt, state.now + timeout));
            return ready();
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (const ms of attempts) {
        interruptAt = state.now + ms;
        await engine.execute();
        advance(state.now + gap);
    }
    expect(hp).toBe(26 + heals);
    expect(travel).not.toHaveBeenCalled();
    interruptAt = Infinity;
    await engine.execute();
    if (!heals) {
        expect(incidents).toMatchObject([{ stage: 8, reason: 'no progress after failed step', evidence: { noProgress: 8 } }]);
        expect(travel).not.toHaveBeenCalled();
        return;
    }
    expect(incidents).toEqual([]);
    expect(travel.mock.calls[0]?.[0]).toEqual(RG_TILE.CAMP_ENTRANCE);
});

test.each(['brief', 'persistent'])('Regicide waits out %s combat after eight soldier failures', async combat => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['regicide']);
    engine['restartCounts'].set('regicide', 1);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const pack = [1759, 1759, 1759, 1759, 1275, 3208, 954, 954, 882, 590, 233, 861, 952,
        1971, 1971, 1971, 1971, 1917, 1917, 1917, 1917, 464, 464, 405, 3206]
        .map((id, slot) => ({ ...item(id, itemName(id), slot), count: id === 882 ? 9 : 1 }));
    let interruptAt = Infinity;
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === REGICIDE ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue(['I asked the tracker about the tracks.']),
        spyOn(Game, 'tile').mockReturnValue(RG_TILE.CAMP_RETREAT),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false),
        spyOn(Skills, 'hpFraction').mockReturnValue(0.35),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(slot => new InvItem(slot))),
        spyOn(Equipment, 'items').mockReturnValue([1303, 1035, 1033].map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(EventSignal, 'pending').mockImplementation(() => state.now === interruptAt),
        spyOn(Execution, 'delayUntil').mockImplementation(async (ready, timeout = 6000) => {
            state.now = Math.min(interruptAt, state.now + timeout);
            return ready();
        }),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable')
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (const ms of [28_282, 4907, 7276, 9205, 87_108, 7336, 734, 24_112]) {
        interruptAt = state.now + ms;
        await engine.execute();
    }
    interruptAt = Infinity;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 8, step: 'kill the soldier in the dense wood',
        reason: 'no progress after failed step', evidence: { noProgress: 8, restarts: 1 } }]);
    state.combat = true;
    for (let tick = 0; tick < 3; tick++) {
        state.now += 600;
        await engine.execute();
    }
    expect(incidents.map(event => event.evidence?.outcome ?? event.status)).toEqual(['open']);
    expect(engine['recovery']).toMatchObject({ mode: 'bank', tries: 0 });
    if (combat === 'persistent') {
        state.now += 60_000;
        await execute(engine, 3);
        expect(incidents[1]).toMatchObject({ status: 'blocked', evidence: {
            outcome: 'cannot safely restart Regicide: leave combat before resetting the loadout'
        } });
        return;
    }
    state.combat = false;
    const reset = spyOn(QuestBankReset.prototype, 'tick').mockResolvedValue(true);
    restores.push(() => reset.mockRestore());
    await engine.execute();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(engine['recovery']).toBeNull();
});

test('Regicide retries after a long heal at the camp retreat and still recovers if healing stops', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['regicide']);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const pack = [1759, 1759, 1759, 1759, 1275, 3208, 954, 954, 882, 590, 233, 843, 952, 3206]
        .map((id, slot) => ({ ...item(id, itemName(id), slot), count: id === 882 ? 9 : 1 }));
    let hp = 19;
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === REGICIDE ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue(['I asked the tracker about the tracks.']),
        spyOn(Game, 'tile').mockReturnValue(RG_TILE.CAMP_RETREAT),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false),
        spyOn(Skills, 'level').mockImplementation(name => name === 'hitpoints' ? 80 : 99),
        spyOn(Skills, 'effective').mockImplementation(name => name === 'hitpoints' ? hp : 99),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(slot => new InvItem(slot))),
        spyOn(Equipment, 'items').mockReturnValue([1305, 1127, 1079].map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(Execution, 'delayUntil').mockImplementation(async (ready, timeout = 6000) => {
            if (hp < 30) {
                state.now += hp === 19 ? 57_304 : 60_000;
                hp++;
            } else {
                state.now += timeout;
            }
            return ready();
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    const step = 'kill the soldier in the dense wood';
    await engine.execute();
    expect(engine['traces'].get('regicide')).toMatchObject([{ step, ok: false, ms: 747_304 }]);
    state.now += 3_458;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(engine['traces'].get('regicide')).toHaveLength(2);
    state.now += 120_000;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 8, step, reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Regicide leaves the camp retreat before repeated hits without food trigger recovery', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['regicide']);
    state.combat = true;
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const pack = [886, 3206, 3208, 845, 1759, 1759, 1759, 1759, 1275, 954, 954, 882, 590, 233, 952]
        .map((id, slot) => ({ ...item(id, itemName(id), slot), count: id === 886 ? 150 : id === 882 ? 9 : 1 }));
    let tile = new Tile(2217, 3166);
    let hp = 36;
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === REGICIDE ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue(['I asked the tracker about the tracks.']),
        spyOn(Game, 'tile').mockImplementation(() => tile),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false),
        spyOn(Skills, 'effective').mockImplementation(name => name === 'hitpoints' ? hp : 99),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(slot => new InvItem(slot))),
        spyOn(Equipment, 'items').mockReturnValue([new InvItem(item(1305, itemName(1305), 0))]),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(pockets, 'travelTirannwn').mockImplementation(async dest => {
            tile = dest;
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready())
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    const samples = [[35705, 36], [35712, 34], [35740, 33], [35761, 31], [35782, 29], [35801, 30],
        [35811, 29], [35817, 27], [35831, 26], [35845, 24], [35859, 23], [35866, 21]];
    for (let tick = 35705; tick <= 35866 && tile.z === 3166 && !incidents.length; tick += 7) {
        state.now = tick * 600;
        hp = samples.findLast(([at]) => at <= tick)![1];
        await engine.execute();
    }
    expect(incidents).toEqual([]);
    expect(tile).toEqual(new Tile(2217, 3163));
    expect(hp).toBe(36);
    expect(engine['noProgressCount']).toBe(0);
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

test('Regicide stage 11 buys the two missing ropes at Port Khazard when Aemad supplies none', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['regicide']);
    engine['bankKnown'] = true;
    engine['freshened'].add('regicide');
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    let here = new Tile(2615, 3294);
    const khazard = new Tile(2641, 3171);
    const pack = [1275, 843, 3224, 1931, 3220, 3230, 590, 233, 952, 1893, 987, 405, 1891, 1891, 1891, 1891, 954, 995, 882]
        .map((id, slot) => ({ ...item(id, itemName(id), slot), count: id === 995 ? 781 : id === 882 ? 3 : 1 }));
    let visits = 0;
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === REGICIDE ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue(['Lord Iorwerth has given me a book.']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Inventory, 'items').mockImplementation(() => pack.map(i => new InvItem(i))),
        spyOn(Inventory, 'free').mockImplementation(() => 28 - pack.length),
        spyOn(Equipment, 'items').mockReturnValue([new InvItem(item(1305, itemName(1305), 3))]),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            here = Tile.from(dest);
            return true;
        }),
        spyOn(Shop, 'open').mockImplementation(async npc => {
            state.now += 780;
            return here.equals(khazard) ? SHOP_DB.khazardshop.keepers.includes(npc) && ++visits > 1 : npc === 'Aemad';
        }),
        spyOn(Shop, 'buy').mockImplementation(async (name, qty) => {
            if (!here.equals(khazard) || name !== 'Rope') return 0;
            for (let i = 0; i < qty; i++) pack.push(item(954, name, pack.length));
            return qty;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (let i = 0; i < 12 && !reasons.length && Inventory.count(954) === 1; i++) await engine.execute();
    expect(engine['traces'].get('regicide')).toMatchObject([
        ...Array(NO_PROGRESS_WARN).fill({ step: 'buy 2× Rope from Aemad', ok: false }),
        { step: 'buy 2× Rope from Shop keeper', ok: false },
        { step: 'buy 2× Rope from Shop keeper', ok: true }
    ]);
    expect(reasons).toEqual([]);
    expect(Inventory.count(954)).toBe(3);
});

test('Regicide resumes stage 11 through West Ardougne when the shark top-up keeps failing', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['regicide']);
    engine['freshened'].add('regicide');
    state.bankOpen = true;
    host.automaticRecovery = () => true;
    const incidents: string[] = [];
    host.reportQuest = event => { incidents.push(event.reason); };
    let reads = 0;
    let tile = RG_TILE.ARDOUGNE_BANK;
    const pack = [995, 1275, 843, 3224, 1931, 3220, 3230, 954, 954, 882, 590, 233, 952, 385, 385, 385, 385, 385]
        .map((id, slot) => ({ ...item(id, itemName(id), slot), count: id === 995 ? 908 : id === 882 ? 2 : 1 }));
    const draw = spyOn(Bank, 'withdrawXById').mockResolvedValue(false);
    const crossing = spyOn(regicidePass, 'enterTirannwn').mockImplementation(async () => {
        tile = tile === RG_TILE.ARDOUGNE_BANK ? UP_TILE.WALL_GATE_WEST : UP_TILE.AREA1_LANDING;
        return true;
    });
    const spies = [
        draw, crossing,
        spyOn(Quests, 'status').mockImplementation(name => name === REGICIDE ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockImplementation(async () => ++reads % 2 ? ['Lord Iorwerth has given me a book.'] : []),
        spyOn(Game, 'tile').mockImplementation(() => tile),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Bank, 'items').mockReturnValue([{ ...item(385, 'Shark', 0), count: 349 }]),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(slot => new InvItem(slot))),
        spyOn(Inventory, 'free').mockReturnValue(28 - pack.length),
        spyOn(Equipment, 'items').mockReturnValue([new InvItem(item(1305, itemName(1305), 3))])
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (let i = 0; i < 20 && !incidents.length && crossing.mock.calls.length < 2; i++) await engine.execute();
    expect(draw).toHaveBeenCalledWith(385, 3);
    expect(incidents).toEqual([]);
    expect(draw).toHaveBeenCalledTimes(NO_PROGRESS_WARN);
    expect(tile).toEqual(UP_TILE.AREA1_LANDING);
});

test('Regicide attempts the temple doors after a long unicorn tunnel crossing and still detects a stall on the shelf', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['regicide']);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    let tile = new Tile(2419, 9672);
    const pack = [995, 1275, 843, 3224, 1931, 3220, 405, 405, 3230, 1971, 882, 590, 233, 952, 1917, 954, 954, ...Array<number>(7).fill(385)]
        .map((id, slot) => ({ ...item(id, itemName(id), slot), count: id === 995 ? 381 : id === 882 ? 2 : 1 }));
    const crossing = spyOn(regicidePass, 'enterTirannwn').mockResolvedValue(true);
    const walk = spyOn(pass, 'travelTo').mockResolvedValue(false);
    const spies = [
        crossing, walk,
        spyOn(Quests, 'status').mockImplementation(name => name === REGICIDE ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue(['Lord Iorwerth has given me a book.']),
        spyOn(Game, 'tile').mockImplementation(() => tile),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(slot => new InvItem(slot))),
        spyOn(Inventory, 'free').mockReturnValue(28 - pack.length),
        spyOn(Equipment, 'items').mockReturnValue([new InvItem(item(1305, itemName(1305), 3))])
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    tile = UP_TILE.AREA2_LANDING;
    await engine.execute();
    crossing.mockRestore();
    tile = UP_TILE.UNICORN_TUNNEL_RETURN;
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(walk).toHaveBeenCalledWith(UP_TILE.TEMPLE_DOOR, 3, expect.any(Function));
    tile = UP_TILE.TEMPLE_DOOR;
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{
        stage: 11, step: 'walk the Underground Pass to the Well of Voyage', reason: 'five minutes without quest, inventory or combat progress'
    }]);
});

test('Regicide attempts mining after a long quarry crossing and still recovers if mining stalls', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['regicide']);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    let tile = RG_TILE.SULPHUR;
    const pack = [3208, 464, 1971, 1971, 1917, 3230, 3224, 1931, 995, 952, 861, 3220, 3226, 3215, 1275, 954, 954, 882, 590, 233]
        .map((id, slot) => ({ ...item(id, itemName(id), slot), count: id === 995 ? 928 : id === 882 ? 9 : 1 }));
    const mine = spyOn(Loc.prototype, 'interact').mockReturnValue(false);
    const spies = [
        mine,
        spyOn(Quests, 'status').mockImplementation(name => name === REGICIDE ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue(['Lord Iorwerth has given me a book.']),
        spyOn(Game, 'tile').mockImplementation(() => tile),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(slot => new InvItem(slot))),
        spyOn(Inventory, 'free').mockReturnValue(28 - pack.length),
        spyOn(Equipment, 'items').mockReturnValue([new InvItem(item(1305, itemName(1305), 0))]),
        spyOn(pockets, 'travelTirannwn').mockImplementation(async dest => {
            state.now += 331_812;
            tile = dest;
            return true;
        }),
        spyOn(reader, 'locs').mockReturnValue([{ id: 4029, name: 'Rocks', typecode: 0, ops: ['Mine'], tile: new Tile(2322, 3268), distance: 1 }])
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get('regicide')).toMatchObject([{ step: 'cross out to the Arandar quarry', ok: true, ms: 331_812 }]);
    expect(tile).toEqual(new Tile(2323, 3269));
    state.now += 1_772;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(mine).toHaveBeenCalledWith('Mine');
    tile = new Tile(2323, 3266);
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 11, step: 'mine Limestone', reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Elemental Workshop attempts the Battered key withdrawal after a long scan and still detects a stall at Seers bank', async () => {
    const { engine, state, host } = fixture();
    const id = 'elemental_workshop';
    state.picked = new Set([id]);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    let here = new Tile(2709, 3495);
    const pack = [995, 385, 385, 385, 385, 385, 385, 590, 1511]
        .map((id, slot) => new InvItem({ ...item(id, itemName(id), slot), count: id === 995 ? 30_000 : 1 }));
    const withdraw = spyOn(Bank, 'withdrawXById').mockResolvedValue(false);
    const spies = [
        withdraw,
        spyOn(Quests, 'journal').mockResolvedValue(['I managed to get the waterwheel running.']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockReturnValue(pack),
        spyOn(Inventory, 'free').mockReturnValue(28 - pack.length),
        spyOn(Bank, 'items').mockReturnValue([{ ...item(2887, 'Battered key', 0), comId: 5382 }]),
        spyOn(Banking, 'open').mockImplementationOnce(async () => {
            state.now += 316_837;
            here = new Tile(2723, 3492);
            state.bankOpen = true;
            return true;
        }),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable')
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get(id)).toMatchObject([{ step: 'check the bank', ok: true, ms: 316_837 }]);
    state.now += 1_686;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(withdraw).toHaveBeenCalledWith(2887, 1);
    here = new Tile(2725, 3491);
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 3, step: 'withdraw Battered key×1', reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Legends stage 25 attempts the coin withdrawal after a long scan and still detects a stall at Shilo bank', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['legends']);
    state.bankCoins = 244_513;
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    let here = new Tile(2915, 3274);
    const pack = [139, 139, 139, 139, 231, 231].map((id, slot) => new InvItem(item(id, itemName(id), slot)));
    const withdraw = spyOn(Bank, 'withdrawXById').mockResolvedValue(false);
    const spies = [
        withdraw,
        spyOn(Quests, 'points').mockReturnValue(107),
        spyOn(Quests, 'status').mockImplementation(name => name === 'Legends Quest' ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue(['I can now try to grow a Yommi tree.']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockReturnValue(pack),
        spyOn(Inventory, 'free').mockReturnValue(28 - pack.length),
        spyOn(Equipment, 'items').mockReturnValue([1159, 1305, 1127, 1191, 1093].map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(Banking, 'open').mockImplementationOnce(async () => {
            state.now += 451_710;
            here = new Tile(2852, 2954);
            state.bankOpen = true;
            return true;
        }),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable')
    ];
    restores.push(resetLegendsProgress, ...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get('legends')).toMatchObject([{ step: 'check the bank', ok: true, ms: 451_710 }]);
    state.now += 1_537;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(withdraw).toHaveBeenCalledWith(995, 5_000);
    here = new Tile(2853, 2954);
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 25, step: 'withdraw Coins×5000', reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Shilo retries tomb entry after the long return from restocking and still recovers at blocked palms', async () => {
    const { engine, state, host } = fixture();
    const id = 'zombiequeen';
    state.picked = new Set([id]);
    engine['bankKnown'] = true;
    engine['freshened'].add(id);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const food = QuestFood.name;
    restores.push(() => { QuestFood.name = food; });
    QuestFood.name = 'Shrimps';
    let here = SV_TILE.ARDOUGNE_BANK;
    const pack = [995, 405, 1755, 2347, 611, ...Array<number>(8).fill(315)];
    const click = spyOn(Loc.prototype, 'interact').mockReturnValue(false);
    const spies = [
        click,
        spyOn(Quests, 'status').mockImplementation(name => name === 'Shilo Village' ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue(["The lock is made out of bone. I've placed three bones. A skeletal Nazastarool appeared."]),
        spyOn(Inventory, 'items').mockReturnValue(pack.map((id, slot) => new InvItem({ ...item(id, itemName(id), slot), count: id === 995 ? 3956 : 1 }))),
        spyOn(Equipment, 'items').mockReturnValue([616, 1329, 1121, 1073].map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(reader, 'locs').mockImplementation(() => here === SV_TILE.ARDOUGNE_BANK ? [] : [
            { id: 1, typecode: 0, name: 'Palm tree', ops: ['Search'], tile: SV_TILE.PALM_TREES, distance: 1 }
        ]),
        spyOn(Traversal, 'walkResilient').mockImplementationOnce(async () => {
            here = new Tile(2914, 3091);
            state.now += 401_443;
            return true;
        }).mockResolvedValue(true)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    const step = "enter Rashiliyia's tomb";
    await engine.execute();
    expect(engine['traces'].get(id)).toMatchObject([{ step, ok: false, ms: 401_443 }]);
    expect(click).not.toHaveBeenCalled();
    state.now += 1_696;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(click).toHaveBeenCalledWith('Search');
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 12, step, reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Shilo attempts the dolmen after a slow descent and still recovers if stuck below the rocks', async () => {
    const { engine, state, host } = fixture();
    const id = 'zombiequeen';
    state.picked = new Set([id]);
    engine['bankKnown'] = true;
    engine['freshened'].add(id);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    let here = new Tile(2929, 9515);
    const pack = [607, 608, 605, 611, 624, 952, 590, 1755, 2347, 995, ...Array<number>(8).fill(333)];
    const walk = spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    const spies = [
        walk,
        spyOn(Quests, 'status').mockImplementation(name => name === 'Shilo Village' ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue(["The lock is made out of bone. I've placed three bones."]),
        spyOn(Inventory, 'items').mockReturnValue(pack.map((id, slot) => new InvItem({ ...item(id, itemName(id), slot), count: id === 995 ? 2000 : 1 }))),
        spyOn(Equipment, 'items').mockReturnValue([1161, 616, 1323, 1121, 1073].map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(reader, 'locs').mockReturnValue([
            { id: 2, typecode: 0, name: 'Rocks', ops: ['Climb'], tile: SV_TILE.RASH_ROCKS_BOTTOM, distance: 4 }
        ]),
        spyOn(Loc.prototype, 'interact').mockImplementation(op => {
            if (op !== 'Climb') return false;
            state.now += 209_487;
            here = new Tile(2928, 9511);
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    const step = 'search the tomb dolmen';
    const startedAt = state.now;
    await engine.execute();
    expect(engine['traces'].get(id)).toMatchObject([{ step: 'climb down to the tomb chamber', ok: true, ms: 209_487 }]);
    state.now = startedAt + 410_501;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(walk.mock.calls[0]?.[0]).toEqual(SV_TILE.TOMB_DOORS);
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 12, step, reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Chompy Bird attempts the potato after the long trip to the children and still recovers if stuck in the cave', async () => {
    const { engine, state, host } = fixture();
    const id = 'chompybird';
    state.picked = new Set([id]);
    state.coins = 20_000;
    engine['bankKnown'] = true;
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const previous = CookState.kidsAsked;
    CookState.kidsAsked = false;
    restores.push(() => { CookState.kidsAsked = previous; });
    let here = CB_TILE.YANILLE_BANK;
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === CB_QUEST ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue(['I showed Rantz the chompy']),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(chompyDialogue, 'talkBoxes').mockResolvedValue(true),
        spyOn(Traversal, 'walkResilient').mockImplementationOnce(async () => {
            state.now += 292_523;
            here = CB_TILE.CAVE_MOUTH;
            return false;
        }).mockImplementationOnce(async () => {
            here = CB_TILE.BUGS;
            return true;
        }).mockImplementationOnce(async () => {
            state.now += 16_657;
            here = new Tile(2647, 9391);
            return true;
        }).mockResolvedValue(false)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await execute(engine, 2);
    const ask = 'ask Bugs and Fycie what they want';
    expect(engine['traces'].get(id)).toMatchObject([{ step: ask, ok: false, ms: 292_523 }, { step: ask, ok: true, ms: 16_657 }]);
    state.now += 2_124;
    await engine.execute();
    expect(incidents).toEqual([]);
    const step = 'pick a potato';
    expect(engine['traces'].get(id)?.[2]).toMatchObject({ step, ok: false });
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 55, step, reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Holy Grail attempts the pickup after a long whistle trip and still recovers if stuck in the renewed realm', async () => {
    const { engine, state, host } = fixture();
    const id = 'grail';
    state.picked = new Set([id]);
    engine['bankKnown'] = true;
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    let here = GRAIL_TILE.SACKS_STAND;
    const pack = [item(16, 'Magic whistle', 0), item(17, 'Grail bell', 1), item(15, 'Holy table napkin', 2)];
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === 'Holy Grail' ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue(["I honoured the Fisher King's request."]),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(Inventory, 'free').mockReturnValue(28 - pack.length),
        spyOn(Equipment, 'items').mockReturnValue([new InvItem(item(35, 'Excalibur', 3))]),
        spyOn(grail, 'whistleIn').mockImplementation(async () => {
            state.now += 581_983;
            here = GRAIL_TILE.RENEWED_ARRIVAL;
            return true;
        }),
        spyOn(grail, 'takeGrail').mockResolvedValue(false)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get(id)).toMatchObject([{ step: "blow the whistle at Karamja's six heads", ok: true, ms: 581_983 }]);
    state.now += 1_737;
    await engine.execute();
    expect(incidents).toEqual([]);
    const step = 'take the Holy Grail from the round table';
    expect(engine['traces'].get(id)?.[1]).toMatchObject({ step, ok: false });
    here = GRAIL_TILE.GRAIL_STAND;
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 9, step, reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Elemental Workshop searches crates after a long re-entry and still detects a stall inside', async () => {
    const { engine, state, host } = fixture();
    const id = 'elemental_workshop';
    state.picked = new Set([id]);
    engine['bankKnown'] = true;
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    let here = new Tile(2709, 3495);
    const pack = [
        ...Array.from({ length: 6 }, (_, i) => item(385, 'Shark', i)),
        item(2887, 'Battered key', 6), item(2886, 'Battered book', 7), item(946, 'Knife', 8),
        item(1275, 'Rune pickaxe', 9), item(2347, 'Hammer', 10),
        ...Array.from({ length: 4 }, (_, i) => item(453, 'Coal', 11 + i)),
        item(1734, 'Thread', 15), item(1733, 'Needle', 16)
    ];
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['I managed to get the waterwheel running.']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(Inventory, 'free').mockReturnValue(28 - pack.length),
        spyOn(Equipment, 'items').mockReturnValue([new InvItem(item(1333, 'Rune scimitar', 3))]),
        spyOn(workshop, 'enterWorkshop').mockImplementation(async () => {
            state.now += 327_046;
            here = new Tile(2716, 9888);
            return true;
        }),
        spyOn(workshop, 'searchCratesFor').mockResolvedValue(false)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get(id)).toMatchObject([{ step: 'enter the Elemental Workshop', ok: true, ms: 327_046 }]);
    state.now += 1_688;
    await engine.execute();
    expect(incidents).toEqual([]);
    const step = 'search crates for leather/needle';
    expect(engine['traces'].get(id)?.[1]).toMatchObject({ step, ok: false });
    here = new Tile(2718, 9892);
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 3, step, reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Elemental Workshop requests leather before unchanged searches trigger recovery', async () => {
    const { engine, state, host } = fixture();
    const id = 'elemental_workshop';
    state.picked = new Set([id]);
    host.automaticRecovery = () => true;
    const incidents: string[] = [];
    host.reportQuest = event => { incidents.push(event.reason); };
    const requests: Parameters<NonNullable<QuestHost['prepare']>>[0][] = [];
    host.prepare = async request => { requests.push(request); return 'working'; };
    const pack = [
        385, 385, 385, 385, 385, 385, 2887, 2886, 946, 1275, 2347, 453, 453, 453, 453,
        1734, 1733, 2888, 995, 1931, 1931, 1059, 690
    ].map((id, slot) => new InvItem({ ...item(id, itemName(id), slot), count: id === 995 ? 322 : 1 }));
    let here = new Tile(2718, 9892);
    const search = spyOn(Loc.prototype, 'interact').mockReturnValue(true);
    const spies = [
        search,
        spyOn(Quests, 'journal').mockResolvedValue(['I managed to get the waterwheel running.']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockReturnValue(pack),
        spyOn(Inventory, 'free').mockReturnValue(28 - pack.length),
        spyOn(Equipment, 'items').mockReturnValue([1161, 1731, 1333, 1127, 1191, 1093, 3105]
            .map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(reader, 'locs').mockReturnValue([
            { id: 3397, typecode: 0, name: 'Boxes', tile: new Tile(2724, 9894), distance: 1, ops: ['Search'] }
        ]),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            here = dest.x === 2724 ? new Tile(2723, 9894) : Tile.from(dest);
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready()),
        spyOn(QuestBankReset.prototype, 'prepare').mockResolvedValue(true)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (let i = 0; i < 10 && !requests.length && !incidents.length; i++) await engine.execute();
    expect(incidents).toEqual([]);
    expect(search).toHaveBeenCalledWith('Search');
    expect(search).toHaveBeenCalledTimes(4);
    expect(requests[0]?.items).toEqual([{ item: 'Leather', count: 1 }]);
});

test('Watch Tower buys rope at Port Khazard before failed Aemad purchases trigger recovery', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['itwatchtower']);
    engine['bankKnown'] = true;
    engine['freshened'].add('itwatchtower');
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    let here = new Tile(2614, 3292);
    const khazard = new Tile(2641, 3171);
    const rope = SHOP_DB.khazardshop.items.find(row => row.obj === 'rope')!;
    const pack = [1275, 1844, 1845, 2378, 2373, 2375, 995, 464, 1971, 385, 385, 385, 385, 385]
        .map((id, slot) => ({ ...item(id, itemName(id), slot), count: id === 995 ? 1765 : 1 }));
    let visits = 0;
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue([
            'Now I need to deal with the tribal ogres.', "I returned Og's stolen gold.", 'I gave the bones to Toban.'
        ]),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockImplementation(() => pack.map(i => new InvItem(i))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            here = Tile.from(dest);
            return true;
        }),
        spyOn(Shop, 'open').mockImplementation(async npc => {
            state.now += 750;
            return here.equals(khazard) ? SHOP_DB.khazardshop.keepers.includes(npc) && ++visits > 1 : npc === 'Aemad';
        }),
        spyOn(Shop, 'buy').mockImplementation(async name => {
            if (!here.equals(khazard) || name !== rope.name) return 0;
            pack.push(item(954, name, pack.length));
            return 1;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (let i = 0; i < 12 && !reasons.length && !Inventory.contains(954); i++) await engine.execute();
    const trace = engine['traces'].get('itwatchtower');
    expect(trace?.[0]).toMatchObject({ step: 'buy 1× Rope from Aemad', ok: false });
    expect(reasons).toEqual([]);
    expect(trace?.slice(-2)).toMatchObject([
        { step: 'buy 1× Rope from Shop keeper', ok: false },
        { step: 'buy 1× Rope from Shop keeper', ok: true }
    ]);
    expect(Inventory.count(954)).toBe(1);
});

test.each(['pending', 'handling'])('Watch Tower retries the Gorad food withdrawal after a maze interrupt (%s)', async phase => {
    const { engine, state, host } = fixture();
    const id = 'itwatchtower';
    state.picked = new Set([id]);
    engine['freshened'].add(id);
    engine['bankKnown'] = true;
    engine['lastBankIdCounts'].set(1891, 400);
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    const outside = new Tile(2500, 2988);
    let here = outside;
    const pack = [item(2375, 'Relic part 3', 0), { ...item(995, 'Coins', 1), count: 767 }];
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue([
            'Now I need to deal with the tribal ogres.', "I returned Og's stolen gold.",
            'I gave the bones to Toban.', 'Grew wants me to knock out a tooth.'
        ]),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Inventory, 'items').mockImplementation(() => pack.map(i => new InvItem(i))),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(EventSignal, 'pending').mockImplementation(opts =>
            (phase === 'pending' || !!opts?.includeHandling) && RandomEvents.detect()?.kind === 'maze'),
        spyOn(Banking, 'open').mockImplementationOnce(async () => {
            here = new Tile(2929, 4552);
            state.now += 130_907;
            return false;
        }),
        spyOn(Navigator, 'findPath').mockResolvedValue({ ok: false, reason: 'unreachable', expanded: 0 }),
        spyOn(Bank, 'withdrawXById').mockImplementation(async (id, qty) => {
            for (let i = 0; i < qty; i++) pack.push(item(id, itemName(id), pack.length));
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(RandomEvents.detect()?.kind).toBe('maze');
    expect(engine['traces'].get(id)).toMatchObject([{ step: 'withdraw Cake×8', ok: false }]);
    expect(reasons).toEqual([]);
    expect(engine['parked'].has(id)).toBe(false);
    expect(engine['runningId']).toBe(id);
    here = outside;
    await engine.execute();
    expect(Inventory.countById(1891)).toBe(8);
});

test('Watch Tower starts the dragon hunt after a long bank scan and still detects a stall at Yanille', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['itwatchtower']);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    let here = new Tile(3220, 3220);
    const hunt = spyOn(bones, 'huntDragonBones').mockImplementation(async (_food, log) => {
        log('Need 32 quest points to unlock the Dragonfire shield.');
        log('need a Dragonfire shield and a usable one-handed weapon for the dragon-bone hunt');
        return false;
    });
    const spies = [
        hunt,
        spyOn(Quests, 'journal').mockResolvedValue([
            'Now I need to deal with the tribal ogres.', "I returned Og's stolen gold.", 'Toban wants the dragon bones.'
        ]),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Bank, 'items').mockReturnValue([{ ...item(385, 'Shark', 0), count: 672, comId: 5382 }]),
        spyOn(Banking, 'open').mockImplementationOnce(async () => {
            state.now += 383_529;
            here = new Tile(2612, 3092);
            state.bankOpen = true;
            return true;
        }),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable')
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get('itwatchtower')).toMatchObject([{ step: 'check the bank', ok: true, ms: 383_529 }]);
    state.now += 1_688;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(hunt).toHaveBeenCalledTimes(1);
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 2, step: 'kill a blue dragon for Dragon bones', reason: 'five minutes without quest, inventory or combat progress' }]);
    expect(incidents[0].evidence).toMatchObject({
        dragonSlayer: Quests.status('Dragon Slayer'), questPoints: Quests.points(),
        levels: { mining: Skills.level('mining'), smithing: Skills.level('smithing'), crafting: Skills.level('crafting'), attack: Skills.level('attack') },
        trace: [{ ok: true }, { ok: false, detail: 'Need 32 quest points to unlock the Dragonfire shield.' }]
    });
});

test.each([
    { outcome: 'opens on retry', stop: null, opens: true, expectedUses: 2 },
    { outcome: 'stays shut', stop: null, opens: false, expectedUses: 2 },
    { outcome: 'low HP', stop: null, opens: false, expectedUses: 1 },
    { outcome: 'walk stops two tiles short', stop: new Tile(2926, 9802), opens: true, expectedUses: 1 },
    { outcome: 'walk fails far from the gate', stop: new Tile(2928, 9771), opens: false, expectedUses: 0 }
])('Watch Tower Dusty key gate: $outcome', async ({ outcome, stop, opens, expectedUses }) => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['itwatchtower']);
    engine['freshened'].add('itwatchtower');
    state.bankOpen = true;
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    const bank = new Tile(2945, 3368);
    const gate = new Tile(2924, 9803);
    let here = bank;
    let uses = 0;
    const carried = (id: number, slot: number) => ({ ...item(id, itemName(id), slot), comId: 3214 });
    let pack: ReturnType<typeof carried>[] = [];
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue([
            'Now I need to deal with the tribal ogres.', "I returned Og's stolen gold.", 'Toban wants the dragon bones.'
        ]),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'setAutoRetaliate').mockReturnValue(true),
        spyOn(Game, 'setCombatStyle').mockReturnValue(true),
        spyOn(Game, 'sceneReady').mockReturnValue(true),
        spyOn(Skills, 'effective').mockImplementation(skill => skill === 'hitpoints' && uses && outcome === 'low HP' ? 40 : 99),
        spyOn(reader, 'equipment').mockReturnValue([carried(1323, 3), carried(1540, 5)]),
        spyOn(Equipment, 'items').mockImplementation(() => reader.equipment().map(i => new InvItem(i))),
        spyOn(Bank, 'items').mockReturnValue([{ ...item(1891, 'Cake', 0), count: 487 }, item(1590, 'Dusty key', 1)]),
        spyOn(reader, 'inventory').mockImplementation(() => pack),
        spyOn(Inventory, 'items').mockImplementation(() => pack.map(i => new InvItem(i))),
        spyOn(hunting, 'bankRoutine').mockImplementation(async host => {
            host.pickWeapon?.([itemName(1323)]);
            pack = [1590, ...Array<number>(12).fill(1891)].map(carried);
            state.bankOpen = false;
        }),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            if (here.equals(bank)) {
                state.now += 264_000;
                if (stop) {
                    here = stop;
                    state.combat = true;
                    return false;
                }
            }
            here = Tile.from(dest);
            return true;
        }),
        spyOn(reader, 'locs').mockReturnValue([{ id: 2623, name: 'Gate', typecode: 0, ops: ['Open'], tile: gate, distance: 0 }]),
        spyOn(InvItem.prototype, 'useOn').mockImplementation(function (this: InvItem) {
            if (this.id !== 1590 || !here.equals(gate)) return false;
            if (++uses === (stop ? 1 : 2) && outcome !== 'stays shut') here = new Tile(2923, 9803);
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async (ready, ms) => {
            if (!ready()) state.now += ms ?? 0;
            return ready();
        }),
        spyOn(reader, 'groundItems').mockImplementation(() => here.x === 2911 && here.z === 9809 ? [
            { id: 536, name: 'Dragon bones', count: 1, tile: here, distance: 1, ops: ['Take'] }
        ] : []),
        spyOn(GroundItem.prototype, 'interact').mockImplementation(async () => { pack.push(carried(536, 13)); return true; }),
        spyOn(hunting, 'leaveLair').mockResolvedValue(true),
        spyOn(Banking, 'open').mockImplementation(async () => {
            state.now += 292_674;
            state.combat = false;
            here = bank;
            state.bankOpen = true;
            return true;
        }),
        spyOn(Bank, 'depositAllMatching').mockImplementation(async matches => {
            pack = pack.filter(i => !matches(i.name ?? '', i.id));
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await execute(engine, 2);
    const trace = engine['traces'].get('itwatchtower');
    if (!trace?.[0]?.ok) await engine.execute();
    expect(reasons).toEqual(opens ? [] : ['five minutes without quest, inventory or combat progress']);
    expect(trace).toMatchObject([{ step: 'kill a blue dragon for Dragon bones', ok: opens }]);
    expect(pack.map(i => i.id)).toEqual(opens ? [536] : []);
    expect(uses).toBe(expectedUses);
});

test.each([
    { remaining: 0, cakes: 315, durations: [734_535, 886_297, 767_448, 719_487] },
    { remaining: 1, cakes: 492, durations: [750_923, 804_189, 687_684, 700_881] },
    { remaining: 17, cakes: 90, durations: [774_712, 828_723, 769_266, 623_522] }
])('Watch Tower retries a banked retreat once without combat XP across bank tiles (rations left=$remaining)', async ({ remaining, cakes, durations }) => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['itwatchtower']);
    engine['freshened'].add('itwatchtower');
    state.bankOpen = true;
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const bank = new Tile(2945, 3368);
    const booth = new Tile(2946, 3369);
    let here = bank;
    let trips = 0;
    const foodId = remaining > 1 ? 1895 : 1891;
    const left = () => trips < 3 && remaining > 1 ? 0 : remaining;
    let stock = cakes;
    const carried = (id: number, slot: number) => ({ ...item(id, itemName(id), slot), comId: 3214 });
    let pack: ReturnType<typeof carried>[] = [];
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue([
            'Now I need to deal with the tribal ogres.', "I returned Og's stolen gold.", 'Toban wants the dragon bones.'
        ]),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'setAutoRetaliate').mockReturnValue(true),
        spyOn(Game, 'setCombatStyle').mockReturnValue(true),
        spyOn(reader, 'equipment').mockReturnValue([carried(1329, 3), carried(1540, 5)]),
        spyOn(reader, 'groundItems').mockReturnValue([]),
        spyOn(Equipment, 'items').mockImplementation(() => reader.equipment().map(i => new InvItem(i))),
        spyOn(Bank, 'items').mockImplementation(() => [{ ...item(foodId, itemName(foodId), 0), count: stock }, item(1590, 'Dusty key', 1)]),
        spyOn(reader, 'inventory').mockImplementation(() => pack),
        spyOn(Inventory, 'items').mockImplementation(() => pack.map(i => new InvItem(i))),
        spyOn(hunting, 'bankRoutine').mockImplementation(async host => {
            host.pickWeapon?.([itemName(1329)]);
            const count = host.foodWithdraw();
            stock -= count;
            pack = [1590, ...Array<number>(count).fill(foodId)].map(carried);
            state.bankOpen = false;
        }),
        spyOn(hunting, 'enterLair').mockImplementation(async () => {
            state.now += 300_000;
            here = new Tile(2894, 9798);
            state.combat = true;
            if (left() > 1) pack.pop();
            else pack = [carried(1590, 0), carried(left() ? 1893 : 1895, 1)];
            return true;
        }),
        spyOn(Sustain, 'run').mockImplementation(async () => {
            if (!state.combat) return;
            if (trips < 3) state.xp++;
            here = new Tile(2897, 9797);
            if (left() === 1) pack[1] = carried(1895, 1);
            else pack.pop();
        }),
        spyOn(Fight.prototype, 'validate').mockReturnValue(false),
        spyOn(Traversal, 'walkResilient').mockResolvedValue(false),
        spyOn(Retreat.prototype, 'execute').mockResolvedValue(undefined),
        spyOn(hunting, 'leaveLair').mockImplementation(async () => {
            if (left() > 1) pack.pop();
            expect(pack).toHaveLength(1 + left());
            state.combat = false;
            here = new Tile(2914, 3428);
            return true;
        }),
        spyOn(Banking, 'open').mockImplementation(async () => {
            state.now += (durations[trips] ?? 719_487) - 300_000;
            here = ++trips % 2 ? booth : bank;
            state.bankOpen = true;
            return true;
        }),
        spyOn(Bank, 'depositAllMatching').mockImplementation(async matches => {
            stock += pack.length - 1;
            pack = pack.filter(i => !matches(i.name ?? '', i.id));
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    const step = 'kill a blue dragon for Dragon bones';
    await execute(engine, 5);
    expect(engine['traces'].get('itwatchtower')).toMatchObject(durations.map(ms => ({ step, ok: false, ms })));
    expect(here).toEqual(bank);
    expect(pack).toEqual([]);
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(trips).toBe(5);
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 2, step, reason: 'five minutes without quest, inventory or combat progress' }]);
});

test.each([
    { stock: 12_909, retry: 20, success: true },
    { stock: 24, retry: 12, success: false }
])('Watch Tower restocks after a foodless retreat to Falador with $stock initial shrimps', async ({ stock, retry, success }) => {
    const { engine, state, host } = fixture();
    const id = 'itwatchtower';
    state.picked = new Set([id]);
    engine['freshened'].add(id);
    state.bankOpen = true;
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    const bank = new Tile(2945, 3368);
    let here = bank;
    const carried = (id: number, slot: number) => ({ ...item(id, itemName(id), slot), comId: 3214 });
    let pack: ReturnType<typeof carried>[] = [];
    let shrimps = stock;
    let rounds = 0;
    const loads: number[] = [];
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue([
            'Now I need to deal with the tribal ogres.', "I returned Og's stolen gold.", 'Toban wants the dragon bones.'
        ]),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'setAutoRetaliate').mockReturnValue(true),
        spyOn(Game, 'setCombatStyle').mockReturnValue(true),
        spyOn(reader, 'equipment').mockReturnValue([carried(1329, 3), carried(1540, 5)]),
        spyOn(Equipment, 'items').mockImplementation(() => reader.equipment().map(i => new InvItem(i))),
        spyOn(reader, 'inventory').mockImplementation(() => pack),
        spyOn(Inventory, 'items').mockImplementation(() => pack.map(i => new InvItem(i))),
        spyOn(reader, 'bankItems').mockImplementation(() => [
            { ...item(315, 'Shrimps', 0), count: shrimps }, item(1590, 'Dusty key', 1), { ...item(383, 'Raw shark', 2), count: 110 }
        ]),
        spyOn(Bank, 'items').mockImplementation(() => reader.bankItems()),
        spyOn(Bank, 'withdrawX').mockResolvedValue(false),
        spyOn(Bank, 'openNearest').mockImplementation(async () => { state.bankOpen = true; return true; }),
        spyOn(Bank, 'close').mockImplementation(async () => { state.bankOpen = false; return true; }),
        spyOn(Bank, 'withdraw').mockImplementation((name, op) => {
            if (name !== 'Shrimps' || !shrimps) return false;
            const qty = Math.min(shrimps, op === 'Withdraw-10' ? 10 : op === 'Withdraw-5' ? 5 : 1);
            for (let i = 0; i < qty; i++) pack.push(carried(315, pack.length));
            shrimps -= qty;
            return true;
        }),
        spyOn(Bank, 'withdrawById').mockImplementation(id => { pack.push(carried(id, pack.length)); return true; }),
        spyOn(Bank, 'depositAllMatching').mockImplementation(async matches => {
            pack = pack.filter(i => !matches(i.name ?? '', i.id));
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready()),
        spyOn(Traversal, 'walkResilient').mockResolvedValue(true),
        spyOn(hunting, 'enterLair').mockImplementation(async () => {
            loads.push(Inventory.countById(315));
            rounds = 0;
            here = new Tile(2904, 9802);
            state.combat = true;
            return true;
        }),
        spyOn(Fight.prototype, 'validate').mockReturnValue(true),
        spyOn(Fight.prototype, 'blocksLoot').mockReturnValue(false),
        spyOn(Fight.prototype, 'execute').mockImplementation(async () => {
            if (++rounds === 1) pack.splice(0, 12);
            else state.xp++;
        }),
        spyOn(reader, 'groundItems').mockImplementation(() => rounds === 2 ? [
            { id: 536, name: 'Dragon bones', count: 1, tile: here, distance: 1, ops: ['Take'] }
        ] : []),
        spyOn(GroundItem.prototype, 'interact').mockImplementation(async () => { pack.push(carried(536, pack.length)); return true; }),
        spyOn(Retreat.prototype, 'execute').mockResolvedValue(undefined),
        spyOn(hunting, 'leaveLair').mockImplementation(async () => { state.combat = false; return true; }),
        spyOn(Banking, 'open').mockImplementation(async () => {
            state.now += loads.length === 1 ? 688_252 : 711_210;
            here = bank;
            state.bankOpen = true;
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (let i = 0; i < 4 && !Inventory.countById(536) && !reasons.length; i++) await engine.execute();
    expect(reasons).toEqual(success ? [] : ['five minutes without quest, inventory or combat progress']);
    expect(loads).toEqual([12, retry]);
    expect(pack.map(i => i.id)).toEqual(success ? [536] : []);
});

test('Watch Tower restocks at Falador when only two of the banked lobsters are cooked', async () => {
    const { engine, state, host } = fixture();
    const id = 'itwatchtower';
    state.picked = new Set([id]);
    engine['freshened'].add(id);
    engine['prepared'].add(id);
    state.bankOpen = true;
    const incidents: string[] = [];
    const requests: { item: string; count: number }[] = [];
    host.reportQuest = event => { incidents.push(event.reason); };
    host.foodItem = () => 'Lobster';
    host.prepare = async request => { if (request.food) requests.push(request.food); return 'working'; };
    const carried = (id: number, slot: number) => new InvItem({ ...item(id, itemName(id), slot), comId: 3214 });
    let pack: InvItem[] = [];
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue([
            'Now I need to deal with the tribal ogres.', "I returned Og's stolen gold.", 'Toban wants the dragon bones.'
        ]),
        spyOn(Game, 'tile').mockReturnValue(new Tile(2945, 3368)),
        spyOn(reader, 'equipment').mockReturnValue([carried(1323, 3).snap, carried(1540, 5).snap]),
        spyOn(Equipment, 'items').mockImplementation(() => reader.equipment().map(i => new InvItem(i))),
        spyOn(Inventory, 'items').mockImplementation(() => pack),
        spyOn(Bank, 'items').mockReturnValue([
            { ...item(379, 'Lobster', 0), count: 2 }, { ...item(381, 'Raw lobster', 1), count: 68 },
            { ...item(335, 'Raw trout', 2), count: 323 }, item(1590, 'Dusty key', 3)
        ]),
        spyOn(hunting, 'bankRoutine').mockImplementation(async host => {
            host.pickWeapon?.([itemName(1323)]);
            pack = [379, 379, 1590].map(carried);
            state.bankOpen = false;
        }),
        spyOn(Bank, 'depositAllMatching').mockImplementation(async () => { pack = []; }),
        spyOn(QuestBankReset.prototype, 'prepare').mockImplementation(async () => { state.bankOpen = true; return true; })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (let tick = 0; tick < 10 && !requests.length && !incidents.length; tick++) await engine.execute();
    expect(incidents).toEqual([]);
    expect(requests).toEqual([{ item: 'Lobster', count: 12 }]);
});

test('Watch Tower retries the dragon hunt on first reaching Falador bank and still recovers if stalled there', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['itwatchtower']);
    engine['freshened'].add('itwatchtower');
    state.bankOpen = true;
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    let here = new Tile(2612, 3092);
    const walk = async (dest: WorldTile) => {
        here = Tile.from(dest);
        state.now += 187_226;
        return true;
    };
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue([
            'Now I need to deal with the tribal ogres.', "I returned Og's stolen gold.", 'Toban wants the dragon bones.'
        ]),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Equipment, 'items').mockReturnValue([1145, 1323, 1121, 1073, 882].map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(Bank, 'items').mockReturnValue([{ ...item(1891, 'Cake', 0), count: 728, comId: 5382 }]),
        spyOn(Bank, 'depositAllMatching').mockResolvedValue(undefined),
        spyOn(Bank, 'openNearest').mockImplementation(async () => { state.bankOpen = true; return true; }),
        spyOn(Bank, 'backpackReady').mockResolvedValue(true),
        spyOn(Bank, 'close').mockImplementation(async () => { state.bankOpen = false; return true; }),
        spyOn(Traversal, 'walkResilient').mockImplementation(walk),
        spyOn(primitives, 'talkStrict').mockResolvedValue(false),
        spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready()),
        spyOn(Banking, 'open').mockImplementation(async opts => {
            if (!opts?.stand) return false;
            await walk(opts.stand);
            state.bankOpen = true;
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    const step = 'kill a blue dragon for Dragon bones';
    await execute(engine, 2);
    expect(engine['traces'].get('itwatchtower')).toMatchObject([{ step, ok: false, ms: 561_678 }]);
    expect(here).toEqual(new Tile(2946, 3369));
    expect(engine['noProgressCount']).toBe(0);
    state.now += 1_705;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(engine['traces'].get('itwatchtower')?.[1]).toMatchObject({ step, ok: false, ms: 374_452 });
    here = new Tile(2945, 3368);
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 2, step, reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Druidic Ritual attempts the chicken withdrawal after a long bank scan and still detects a stall at Falador', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['druid']);
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    let here = new Tile(3220, 3220);
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['Sanfew told me for the ritual']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Bank, 'items').mockReturnValue([{ ...item(2138, 'Raw chicken', 0), count: 10, comId: 5382 }]),
        spyOn(Banking, 'open').mockImplementationOnce(async () => {
            state.now += 343_044;
            here = new Tile(2946, 3369);
            state.bankOpen = true;
            return true;
        }),
        spyOn(Bank, 'withdrawX').mockImplementation(async (name, qty) => {
            state.bankActions.push(`withdraw:${name}:${qty}`);
            return false;
        }),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable')
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get('druid')).toMatchObject([{ step: 'check the bank', ok: true, ms: 343_044 }]);
    state.now += 1_656;
    await engine.execute();
    expect(reasons).toEqual([]);
    expect(state.bankActions).toContain('withdraw:Raw chicken:1');
    state.now += 300_001;
    await engine.execute();
    expect(reasons).toEqual(['five minutes without quest, inventory or combat progress']);
});

test.each(['respawn', 'early drop', 'failed pickup', 'empty camp'])('Druidic Ritual bear hunt handles %s', async source => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['druid']);
    engine['bankKnown'] = true;
    host.automaticRecovery = () => true;
    const incidents: string[] = [];
    host.reportQuest = event => { incidents.push(event.reason); };
    const pack = [new InvItem(item(2138, 'Raw chicken', 0))];
    const bear = {
        index: 7, id: 105, name: 'Bear', level: 21, size: 2, anim: -1, tile: new Tile(3160, 3234), distance: 3,
        ops: [null, 'Attack'], inCombat: false, health: 27, totalHealth: 27, faceEntity: -1
    };
    const meat = { id: 2136, name: 'Raw bear meat', count: 1, ops: [null, null, 'Take'], tile: new Tile(3159, 3233), distance: 2 };
    const start = state.now;
    const respawnAt = source === 'empty camp' ? Infinity : start + 98 * 600;
    let dropped = false;
    const hasDrop = () => dropped || source === 'failed pickup' || (source === 'early drop' && state.now >= start + 48 * 600);
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['Sanfew told me for the ritual']),
        spyOn(Game, 'tile').mockReturnValue(new Tile(3157, 3235)),
        spyOn(Inventory, 'items').mockReturnValue(pack),
        spyOn(Traversal, 'walkResilient').mockResolvedValue(true),
        spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { state.now += ticks * 600; }),
        spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition()),
        spyOn(reader, 'npcs').mockImplementation(() => (state.now >= respawnAt || source === 'failed pickup') && !dropped ? [bear] : []),
        spyOn(reader, 'groundItems').mockImplementation(() => hasDrop() ? [meat] : []),
        spyOn(reader, 'toLocal').mockReturnValue({ lx: 23, lz: 33 }),
        spyOn(Game, 'setCombatStyle').mockReturnValue(true),
        spyOn(Input, 'interactNpc').mockImplementation((index, op) => {
            dropped = index === 7 && op === 2;
            return dropped;
        }),
        spyOn(Input, 'takeObj').mockImplementation((_x, _z, id, op) => {
            if ((!dropped && source !== 'early drop') || id !== 2136 || op !== 3) return false;
            pack.push(new InvItem(item(2136, 'Raw bear meat', 1)));
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (let i = 0; i < 9 && pack.length === 1 && !incidents.length; i++) {
        await engine.execute();
        state.now += 1_200;
    }
    if (source === 'empty camp') {
        expect(incidents).toHaveLength(1);
        expect(Inventory.contains('Raw bear meat')).toBe(false);
        return;
    }
    expect(incidents).toEqual([]);
    if (source === 'early drop') expect(state.now).toBeLessThan(respawnAt);
    expect(Inventory.contains('Raw bear meat')).toBe(true);
    expect(engine['traces'].get('druid')?.at(-1)).toMatchObject({ step: 'hunt Bear for Raw bear meat', ok: true });
});

test('Druidic Ritual retries the rat hunt after a long walk and still detects a stall at the camp', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['druid']);
    engine['bankKnown'] = true;
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    let here = new Tile(2946, 3369);
    const pack = [item(2136, 'Raw bear meat', 0), item(2138, 'Raw chicken', 1)];
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['Sanfew told me for the ritual they would need me to place raw meats in the Cauldron of Thunder.']),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(reader, 'groundItems').mockReturnValue([]),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(Traversal, 'walkResilient').mockImplementationOnce(async () => {
            here = new Tile(3199, 3176);
            state.now += 396_679;
            return true;
        }).mockResolvedValue(true)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    const step = 'hunt Giant rat for Raw rat meat';
    await engine.execute();
    expect(engine['traces'].get('druid')).toMatchObject([{ step, ok: false, ms: 396_679 }]);
    expect(engine['noProgressCount']).toBe(0);
    state.now += 1_718;
    await engine.execute();
    expect(reasons).toEqual([]);
    expect(engine['traces'].get('druid')?.[1]?.step).toBe(step);
    here = new Tile(3206, 3175);
    state.now += 300_001;
    await engine.execute();
    expect(reasons).toEqual(['five minutes without quest, inventory or combat progress']);
});

test('Druidic Ritual retries at the prison door after a long walk and still detects a blocked door', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['druid']);
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    engine['bankKnown'] = true;
    let here = new Tile(2946, 3369);
    const pack = [item(2136, 'Raw bear meat', 0), item(2134, 'Raw rat meat', 1), item(2138, 'Raw chicken', 2), item(2132, 'Raw beef', 3)];
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['Sanfew told me for the ritual']),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(reader, 'locs').mockReturnValue([]),
        spyOn(primitives, 'walkWithHops').mockImplementation(async dest => {
            here = dest;
            state.now += 298_789;
            return true;
        }),
        spyOn(Traversal, 'walkResilient').mockResolvedValue(false)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    const step = 'dip Raw bear meat in the Cauldron of Thunder';
    await engine.execute();
    expect(here).toEqual(new Tile(2888, 9831));
    expect(engine['traces'].get('druid')).toMatchObject([{ step, ok: false, ms: 298_789 }]);
    state.now += 1_737;
    await engine.execute();
    expect(engine['recovery']).toBeNull();
    expect(engine['traces'].get('druid')?.[1]?.step).toBe(step);
    here = new Tile(2887, 9831);
    state.now += 300_001;
    await engine.execute();
    expect(reasons).toEqual(['five minutes without quest, inventory or combat progress']);
});

test.each(['closed', 'empty'])('Hetty buys one Eye of newt from Jatix when Betty stays %s', async mode => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['hetty']);
    engine['bankKnown'] = true;
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    let here = new Tile(3011, 3260);
    const jatix = new Tile(2899, 3427);
    const eye = SHOP_DB.herbloreshop.items.find(row => row.obj === 'eye_of_newt')!;
    const pack = [995, 300, 1957].map((id, slot) => ({ ...item(id, itemName(id), slot), count: id === 995 ? 1000 : 1 }));
    let visits = 0;
    const spies = [
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockImplementation(() => pack.map(i => new InvItem(i))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            here = Tile.from(dest);
            state.now += 301_000;
            return true;
        }),
        spyOn(Shop, 'open').mockImplementation(async npc => {
            state.now += 700;
            if (here.equals(jatix)) return SHOP_DB.herbloreshop.keepers.includes(npc) && ++visits > 1;
            return npc === 'Betty' && mode === 'empty';
        }),
        spyOn(Shop, 'isOpen').mockReturnValue(true),
        spyOn(Shop, 'close').mockResolvedValue(undefined),
        spyOn(reader, 'shopInv').mockImplementation(() => here.equals(jatix)
            ? [{ ...item(221, eye.name, 2), count: eye.baseline, comId: 3900, ops: ['Buy 1'] }] : []),
        spyOn(Input, 'invButton').mockImplementation(id => {
            pack.push(item(id, itemName(id), pack.length));
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (let i = 0; i < 10 && !reasons.length && !Inventory.contains(221); i++) await engine.execute();
    expect(reasons).toEqual([]);
    expect(engine['traces'].get('hetty')).toMatchObject([
        ...Array(NO_PROGRESS_WARN).fill({ step: 'buy 1× Eye of newt from Betty', ok: false }),
        { step: 'buy 1× Eye of newt from Jatix', ok: false },
        { step: 'buy 1× Eye of newt from Jatix', ok: true }
    ]);
    expect(Inventory.count(221)).toBe(1);
});

test('Hetty gets a dialogue retry after a long walk while the journal still reads notStarted', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['hetty']);
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    engine['bankKnown'] = true;
    let here = new Tile(3093, 3243);
    const pack = [item(221, 'Eye of newt', 0), { ...item(995, 'Coins', 1), count: 1000 }];
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === "Witch's Potion" ? 'notStarted' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue([]),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(primitives, 'gotoNpc').mockImplementationOnce(async () => {
            here = new Tile(2965, 3206);
            state.now += 334_459;
            return true;
        }).mockResolvedValue(true),
        spyOn(primitives, 'talkThrough').mockResolvedValue(true)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get('hetty')).toMatchObject([{ step: 'talk to Hetty', ok: true, ms: 334_459 }]);
    await engine.execute();
    expect(engine['recovery']).toBeNull();
    expect(engine['traces'].get('hetty')?.[1]?.step).toBe('talk to Hetty');
    state.now += 300_001;
    await engine.execute();
    expect(reasons).toEqual(['five minutes without quest, inventory or combat progress']);
});

test('Troll Stronghold attempts the Cake withdrawal after a long walk and still detects a stall at Falador West', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['troll']);
    state.coins = 488;
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const food = QuestFood.name;
    restores.push(() => { QuestFood.name = food; });
    QuestFood.name = 'Cake';
    let here = new Tile(2907, 10035);
    let retaliate = true;
    const withdraw = spyOn(Bank, 'withdrawX').mockResolvedValue(false);
    const spies = [
        withdraw,
        spyOn(Game, 'autoRetaliateOn').mockImplementation(() => retaliate),
        spyOn(Game, 'setAutoRetaliate').mockImplementation(on => { retaliate = on; return true; }),
        spyOn(Quests, 'status').mockImplementation(name => name === 'Troll Stronghold' ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue([
            'I got climbing boots from Tenzing.', 'I defeated the troll champion.', 'I found my way into the Troll Stronghold.'
        ]),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'free').mockReturnValue(27),
        spyOn(Equipment, 'items').mockReturnValue([1161, 1309, 1121, 1073, 3105].map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(Bank, 'items').mockReturnValue([{ ...item(1891, 'Cake', 0), count: 196, comId: 5382 }]),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Banking, 'open').mockImplementationOnce(async () => {
            expect(retaliate).toBe(false);
            state.now += 370_236;
            here = new Tile(2946, 3369);
            state.bankOpen = true;
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get('troll')).toMatchObject([{ step: 'check the bank', ok: true, ms: 370_236 }]);
    state.now += 1_645;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(retaliate).toBe(true);
    expect(withdraw).toHaveBeenCalledWith('Cake', 8);
    here = new Tile(2947, 3369);
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 20, step: 'withdraw Cake×8', reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Family Crest attempts the Rune pickaxe withdrawal after a long scan and still detects a stall at Ardougne bank', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['crest']);
    engine['freshened'].add('crest');
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    let here = new Tile(2965, 9811);
    const pack = [779, 995, 305, 311, 371, 303]
        .map((id, slot) => new InvItem({ ...item(id, itemName(id), slot), count: id === 995 ? 975 : 1 }));
    const withdraw = spyOn(Bank, 'withdrawXById').mockResolvedValue(false);
    const spies = [
        withdraw,
        spyOn(Quests, 'journal').mockResolvedValue(['Avan will give me his crest piece if I can bring him a ruby ring.']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(Traversal, 'teleportsEnabled').mockReturnValue(false),
        spyOn(Inventory, 'items').mockReturnValue(pack),
        spyOn(Inventory, 'free').mockReturnValue(28 - pack.length),
        spyOn(Bank, 'items').mockReturnValue([{ ...item(1275, 'Rune pickaxe', 0), comId: 5382 }]),
        spyOn(Banking, 'open').mockImplementationOnce(async () => {
            state.now += 333_186;
            here = new Tile(2654, 3283);
            state.bankOpen = true;
            return true;
        }),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable')
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get('crest')).toMatchObject([{ step: 'check the bank', ok: true, ms: 333_186 }]);
    state.now += 1_582;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(withdraw).toHaveBeenCalledWith(1275, 1);
    here = new Tile(2655, 3283);
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 7, step: 'withdraw Rune pickaxe×1', reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Family Crest reaches ruby preparation after a long walk to an empty gem merchant', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['crest']);
    engine['bankKnown'] = true;
    engine['freshened'].add('crest');
    engine['prepared'].add('crest');
    host.automaticRecovery = () => true;
    host.prepare = async () => 'working';
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    let here = new Tile(3269, 3167);
    const pack = [779, 995, 446, 446, 1592, 1597].map((id, slot) => ({
        ...item(id, itemName(id), slot), count: id === 995 ? 49_995 : 1
    }));
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['Avan will give me his crest piece if I can bring him a ruby ring.']),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Traversal, 'teleportsEnabled').mockReturnValue(false),
        spyOn(Traversal, 'walkResilient').mockImplementationOnce(async () => {
            here = new Tile(2669, 3305);
            state.now += 384_284;
            return true;
        }).mockResolvedValue(false),
        spyOn(Shop, 'open').mockResolvedValue(true),
        spyOn(Shop, 'buy').mockResolvedValue(0),
        spyOn(QuestBankReset.prototype, 'prepare').mockResolvedValue(true)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get('crest')).toMatchObject([{ step: 'buy 1× Ruby from Gem merchant', ok: false, ms: 384_284 }]);
    state.now += 1_586;
    await engine.execute();
    expect(reasons).toEqual([]);
    await execute(engine, 2);
    expect(engine['preparation']?.request.items).toContainEqual({ item: 'Ruby', count: 2 });
});

test('Family Crest gets Death runes from Betty when purchases at Aubury make no progress', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['crest']);
    engine['bankKnown'] = true;
    engine['freshened'].add('crest');
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    let here = new Tile(3253, 3403);
    const inventory: [number, number][] = [
        [779, 1], [405, 1], [1275, 1], [780, 1], [303, 1], [385, 9], [556, 600],
        [995, 150_000], [1592, 1], [1597, 1], [555, 200], [557, 200], [554, 250]
    ];
    const pack = inventory.map(([id, count], slot) => ({ ...item(id, itemName(id), slot), count }));
    const shops: string[] = [];
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['Avan gave me his crest piece in return for a ruby ring.']),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(Inventory, 'items').mockImplementation(() => pack.map(i => new InvItem(i))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Traversal, 'teleportsEnabled').mockReturnValue(false),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            here = Tile.from(dest);
            state.now += 301_000;
            return true;
        }),
        spyOn(Shop, 'open').mockImplementation(async npc => {
            shops.push(npc);
            return true;
        }),
        spyOn(Shop, 'buy').mockImplementation(async (name, count) => {
            if (here.distanceTo(new Tile(3012, 3259)) > 3 || shops.filter(npc => npc === 'Betty').length < 2) return 0;
            pack.push({ ...item(560, name, pack.length), count });
            return count;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (let i = 0; i < 9 && !Inventory.count('Death rune'); i++) await engine.execute();
    expect(shops).toEqual(['Aubury', 'Aubury', 'Betty', 'Betty']);
    expect(reasons).toEqual([]);
    expect(Inventory.count('Death rune')).toBe(60);
    expect(engine['traces'].get('crest')?.at(-1)).toMatchObject({ step: 'buy 60× Death rune from Betty', ok: true });
});

test('Horror from the Deep buys the remaining 51 Death runes from Betty after Aubury stalls', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['horror']);
    engine['bankKnown'] = true;
    host.automaticRecovery = () => true;
    const incidents: string[] = [];
    host.reportQuest = event => { incidents.push(`${event.step}: ${event.reason}`); };
    let here = new Tile(3254, 3401);
    const inventory = [
        [995, 18_518], [385, 4], [2347, 1], [3848, 1], [1275, 1], [590, 1], [1925, 1], [1205, 1],
        [882, 5], [556, 350], [555, 120], [557, 120], [554, 130], [560, 29]
    ];
    const pack = inventory.map(([id, count], slot) => ({ ...item(id, itemName(id), slot), count }));
    const deaths = pack.find(i => i.id === 560)!;
    const shops: string[] = [];
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue([
            'Larrissa is very worried about her boyfriend.', '@str@I need to repair the bridge.', 'Use the key I got from Gunnjorn.'
        ]),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false),
        spyOn(Inventory, 'items').mockImplementation(() => pack.map(i => new InvItem(i))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Traversal, 'teleportsEnabled').mockReturnValue(false),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            here = Tile.from(dest);
            state.now += 301_000;
            return true;
        }),
        spyOn(Shop, 'open').mockImplementation(async npc => {
            shops.push(npc);
            return true;
        }),
        spyOn(Shop, 'buy').mockImplementation(async (name, count) => {
            if (name !== 'Death rune' || here.distanceTo(new Tile(3012, 3259)) > 3) return 0;
            if (shops.filter(npc => npc === 'Betty').length < 2) return 0;
            deaths.count += count;
            return count;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (let i = 0; i < 9 && deaths.count === 29 && !incidents.length; i++) await engine.execute();
    expect(incidents).toEqual([]);
    expect(shops).toEqual(['Aubury', 'Aubury', 'Betty', 'Betty']);
    expect(Inventory.count('Death rune')).toBe(80);
    expect(engine['traces'].get('horror')?.at(-1)).toMatchObject({ step: 'buy 51× Death rune from Betty', ok: true });
});

test('Horror retries smithing after reaching the Varrock anvil and still detects a stall there', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['horror']);
    engine['bankKnown'] = true;
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    let here = new Tile(2945, 3368);
    const pack = [995, 373, 373, 373, 373, 2347, 2353, 2353, 2353, 2353].map((id, slot) => ({
        ...item(id, itemName(id), slot), count: id === 995 ? 20_000 : 1
    }));
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === horror.record.name ? 'notStarted' : 'complete'),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(reader, 'locs').mockReturnValue([]),
        spyOn(Traversal, 'walkResilient').mockImplementationOnce(async dest => {
            here = Tile.from(dest);
            state.now += 356_509;
            return true;
        }).mockResolvedValue(false)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(here).toEqual(new Tile(3188, 3425));
    expect(engine['traces'].get('horror')).toMatchObject([{ step: 'smith 8 nails', ok: false, ms: 356_509 }]);
    state.now += 1_654;
    await engine.execute();
    expect(reasons).toEqual([]);
    expect(engine['traces'].get('horror')?.[1]?.step).toBe('smith 8 nails');
    state.now += 300_001;
    await engine.execute();
    expect(reasons).toEqual(['five minutes without quest, inventory or combat progress']);
});

test('Horror retries an idle anvil batch before the five-minute watchdog fires', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['horror']);
    engine['bankKnown'] = true;
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    let here = new Tile(2945, 3368);
    const pack = [995, 373, 373, 373, 373, 2347, 2353, 2353, 2353, 2353].map((id, slot) => ({
        ...item(id, itemName(id), slot), count: id === 995 ? 20_000 : 1
    }));
    let panel = -1;
    let batches = 0;
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === horror.record.name ? 'notStarted' : 'complete'),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false),
        spyOn(Inventory, 'items').mockImplementation(() => pack.map(i => new InvItem(i))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            if (here.distanceTo(dest)) state.now += 170_496;
            here = Tile.from(dest);
            return true;
        }),
        spyOn(reader, 'locs').mockReturnValue([{ id: 2783, name: 'Anvil', typecode: 0, ops: [], tile: new Tile(3189, 3425), distance: 1 }]),
        spyOn(InvItem.prototype, 'useOn').mockImplementation(() => { panel = 1; return true; }),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: panel, side: -1, chat: -1 })),
        spyOn(reader, 'mainSkillMultiItems').mockImplementation(() => panel < 0 ? [] : [
            { ...item(1539, 'Nails', 0), ops: ['Make-1', 'Make-5', 'Make-10'] }
        ]),
        spyOn(Input, 'invButton').mockImplementation(id => {
            if (id !== 1539) return false;
            panel = -1;
            batches++;
            state.now += 1200;
            return true;
        }),
        spyOn(Execution, 'delayUntil').mockImplementation(async (done, timeout = 6000) => {
            for (let elapsed = 0; !done() && elapsed < timeout; elapsed += 600) {
                state.now += 600;
                if (batches === 4 && (elapsed + 600) % 2400 === 0) {
                    const bar = pack.findIndex(i => i.id === 2353);
                    if (bar >= 0) pack[bar] = { ...item(1539, 'Nails', bar), count: 2 };
                }
            }
            return done();
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await execute(engine, 3);
    expect(batches).toBe(3);
    expect(Inventory.count('Steel bar')).toBe(4);
    await engine.execute();
    expect(reasons).toEqual([]);
    expect(Inventory.count('Nails')).toBe(8);
    expect(engine['traces'].get('horror')?.at(-1)).toMatchObject({ step: 'smith 8 nails', ok: true });
});

test('Horror from the Deep retries the arrow purchase after reaching Lowe and still detects a stall there', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['horror']);
    engine['bankKnown'] = true;
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    let here = new Tile(2725, 3492);
    const pack = [995, 3848, 590, 1925, 1205, 2347].map((id, slot) => ({
        ...item(id, itemName(id), slot), count: id === 995 ? 19_732 : 1
    }));
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue([
            'Larrissa is very worried about her boyfriend.', '@str@I need to repair the bridge.', 'Use the key I got from Gunnjorn.'
        ]),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Traversal, 'teleportsEnabled').mockReturnValue(false),
        spyOn(Traversal, 'walkResilient').mockImplementationOnce(async () => {
            here = new Tile(3235, 3422);
            state.now += 535_917;
            return true;
        }).mockResolvedValue(false)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    const step = 'buy 5× Bronze arrow from Lowe';
    await engine.execute();
    expect(engine['traces'].get('horror')).toMatchObject([{ step, ok: false, ms: 535_917 }]);
    state.now += 1_618;
    await engine.execute();
    expect(reasons).toEqual([]);
    expect(engine['traces'].get('horror')?.[1]?.step).toBe(step);
    here = new Tile(3232, 3423);
    state.now += 300_001;
    await engine.execute();
    expect(reasons).toEqual(['five minutes without quest, inventory or combat progress']);
});

test('Horror credits the south causeway once so prayer restoration can run after a long trip to Larrissa', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['horror']);
    engine['bankKnown'] = true;
    host.automaticRecovery = () => true;
    const incidents: string[] = [];
    host.reportQuest = event => { incidents.push(`${event.step}: ${event.reason}`); };
    let here = new Tile(2784, 3211);
    let prayer = 44;
    const pack = [
        [373, 8], [3848, 1], [590, 1], [1205, 1], [882, 5], [556, 350], [555, 120], [557, 120],
        [554, 130], [560, 80], [562, 80], [558, 300], [1939, 1], [1775, 1], [995, 20_000], [139, 4]
    ].map(([id, count], slot) => ({ ...item(id, itemName(id), slot), count }));
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue([
            'Larrissa is very worried about her boyfriend.', '@str@I need to repair the bridge.', 'Use the key I got from Gunnjorn.'
        ]),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false),
        spyOn(Skills, 'level').mockImplementation(skill => skill === 'prayer' ? 44 : 99),
        spyOn(Skills, 'effective').mockImplementation(skill => skill === 'prayer' ? prayer : skill === 'magic' ? 31 : 99),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Equipment, 'items').mockReturnValue([1731, 1387].map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Navigator, 'findPath').mockResolvedValue({ ok: false, reason: 'unreachable', expanded: 0 }),
        spyOn(Traversal, 'teleportsEnabled').mockReturnValue(false),
        spyOn(Traversal, 'walkResilient').mockImplementationOnce(async () => {
            state.now += 449_036;
            here = new Tile(2522, 3594);
            prayer--;
            return false;
        }).mockResolvedValue(false)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get('horror')).toMatchObject([{ step: 'talk to Larrissa', ok: false, ms: 449_036 }]);
    state.now += 1_793;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(engine['traces'].get('horror')?.[1]?.step).toBe('restore full prayer at an altar');
    here = new Tile(2522, 3595);
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toEqual(['restore full prayer at an altar: five minutes without quest, inventory or combat progress']);
});

test('Horror retries the lighthouse doorway after a round trip to restore prayer', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['horror']);
    engine['bankKnown'] = true;
    host.automaticRecovery = () => true;
    const incidents: string[] = [];
    host.reportQuest = event => { incidents.push(`${event.step}: ${event.reason}`); };
    const outside = new Tile(2510, 3634);
    const altar = new Tile(2694, 3462);
    const door = new Tile(2509, 3636);
    let here = new Tile(2663, 3307);
    let prayer = 99;
    const pack = [
        [1205, 1], [560, 80], [385, 8], [2347, 1], [3848, 1], [590, 1], [1925, 1], [882, 4],
        [556, 226], [555, 104], [557, 111], [554, 129], [562, 74], [1305, 1], [1163, 1], [1127, 1],
        [1093, 1], [995, 5590], [229, 1]
    ].map(([id, count], slot) => ({ ...item(id, itemName(id), slot), count }));
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['I must defeat these sea monsters']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false),
        spyOn(Skills, 'effective').mockImplementation(skill => skill === 'prayer' ? prayer : 99),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Equipment, 'items').mockReturnValue([616, 1393, 3105, 892].map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Navigator, 'findPath').mockImplementation(async (_, to) => ({ ok: true, cost: altar.distanceTo(to), expanded: 1, waypoints: [], hops: [] })),
        spyOn(Traversal, 'teleportsEnabled').mockReturnValue(false),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            if (here.distanceTo(dest) <= 1) return true;
            if (altar.equals(dest)) {
                state.now += 253_315;
                here = altar;
            } else if (door.translate(0, -1).equals(dest)) {
                state.now += here.equals(altar) ? 242_399 : 607_845;
                if (!here.equals(altar)) prayer--;
                here = outside;
            } else return false;
            return true;
        }),
        spyOn(reader, 'locs').mockImplementation(() => [
            { id: 409, typecode: 0, name: 'Altar', ops: ['Pray-at'], tile: altar, distance: here.distanceTo(altar) },
            { id: 4577, typecode: 0, name: 'Doorway', ops: ['Walk-through'], tile: door, distance: here.distanceTo(door) }
        ].filter(loc => loc.distance <= 10)),
        spyOn(Loc.prototype, 'interact').mockImplementation(action => {
            if (action === 'Pray-at') {
                prayer = 99;
                state.now += 763;
            } else if (action === 'Walk-through') here = new Tile(2445, 4597);
            else return false;
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await execute(engine, 4);
    expect(engine['traces'].get('horror')).toMatchObject([
        { step: 'enter the lighthouse', ok: false, ms: 607_845 },
        { step: 'restore full prayer at an altar', ok: false, ms: 253_315 },
        { step: 'restore full prayer at an altar', ok: true, ms: 763 },
        { step: 'enter the lighthouse', ok: false, ms: 242_399 }
    ]);
    expect(here).toEqual(outside);
    state.now += 1_693;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(here).toEqual(new Tile(2445, 4597));
});

test('Horror credits cavern arrival once before starting the Dagannoth mother fight', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['horror']);
    engine['bankKnown'] = true;
    host.automaticRecovery = () => true;
    const incidents: string[] = [];
    host.reportQuest = event => { incidents.push(`${event.step}: ${event.reason}`); };
    const door = new Tile(2510, 3634);
    const altar = new Tile(2694, 3462);
    let here = door;
    let prayer = 98;
    const pack = [
        [1205, 1], [3848, 1], [590, 1], [882, 4], [556, 496], [555, 86], [557, 81], [554, 129],
        [560, 80], [562, 41], [558, 197], [141, 1], [139, 2], [379, 8], [995, 20000]
    ].map(([id, count], slot) => ({ ...item(id, itemName(id), slot), count }));
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['I must defeat these sea monsters']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false),
        spyOn(Skills, 'effective').mockImplementation(skill => skill === 'prayer' ? prayer : 99),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Equipment, 'items').mockReturnValue([1731, 1387].map((id, slot) => new InvItem(item(id, itemName(id), slot)))),
        spyOn(Traversal, 'teleportsEnabled').mockReturnValue(false),
        spyOn(questSteps, 'executeStep').mockResolvedValue(false)
            .mockImplementationOnce(async () => { here = altar; state.now += 242_465; return false; })
            .mockImplementationOnce(async () => { prayer = 99; state.now += 1_217; return true; })
            .mockImplementationOnce(async () => { here = door; state.now += 254_060; return false; })
            .mockImplementationOnce(async () => { here = new Tile(2445, 4597); state.now += 1_877; return true; })
            .mockImplementationOnce(async () => { here = new Tile(2519, 4619, 1); state.now += 11_580; return true; })
            .mockImplementationOnce(async () => { here = new Tile(2515, 4632); state.now += 24_150; return true; })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (let i = 0; i < 6; i++) {
        await engine.execute();
        state.now += 1_555;
    }
    expect(engine['traces'].get('horror')?.at(-1)).toMatchObject({ step: 'open the strange wall', ok: true });
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(engine['traces'].get('horror')?.at(-1)?.step).toBe('kill the Dagannoth mother');
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toEqual(['kill the Dagannoth mother: five minutes without quest, inventory or combat progress']);
});

for (const { quest, stage, start, arrival, elapsed } of [
    { quest: eadgar, stage: 0, start: new Tile(2946, 3369), arrival: new Tile(2897, 3427, 1), elapsed: 337153 },
    { quest: grandtree, stage: 140, start: new Tile(2487, 3465, 2), arrival: new Tile(2491, 9864), elapsed: 355727 },
    { quest: grandtree, stage: 140, start: new Tile(2491, 9864), arrival: new Tile(2464, 9896), elapsed: 300001 },
    { quest: horror, stage: 5, start: new Tile(2663, 3307), arrival: new Tile(2509, 3635), elapsed: 390246 },
    { quest: waterfall, stage: 4, start: new Tile(2946, 3369), arrival: new Tile(2512, 3481), elapsed: 470744 },
    { quest: restlessghost, stage: undefined, start: new Tile(3250, 3194), arrival: new Tile(3120, 9567), elapsed: 473328 },
    { quest: eadgar, stage: 60, start: new Tile(2647, 3348), arrival: new Tile(2898, 3474), elapsed: 349097 },
    { quest: heroquest, stage: 6, start: new Tile(3048, 3235), arrival: new Tile(2834, 3335), elapsed: 346112 }
]) {
    test(`${quest.record.id} allows one retry after the long trip to ${arrival.x},${arrival.z}`, async () => {
        const { engine, state, host } = fixture();
        const id = quest.record.id;
        state.picked = new Set([id]);
        host.automaticRecovery = () => true;
        engine['provisioned'].add(id);
        engine['deposited'].add(id);
        engine['freshened'].add(id);
        let here = start;
        const original = quest.readProgress;
        quest.readProgress = () => stage === undefined ? undefined : { stage, flags: new Set<string>() };
        restores.push(() => { quest.readProgress = original; });
        const spies = [
            spyOn(Game, 'autoRetaliateOn').mockImplementation(() => quest !== horror && (quest !== grandtree || here.level === 2)),
            spyOn(Game, 'tile').mockImplementation(() => here),
            spyOn(Quests, 'status').mockImplementation(name => name === quest.record.name ? 'inProgress' : 'complete'),
            spyOn(quest, 'decide').mockReturnValue({ kind: 'custom', name: 'travel', run: async () => {
                state.attempts++;
                return false;
            } })
        ];
        restores.push(...spies.map(spy => () => spy.mockRestore()));
        await engine.execute();
        expect(state.attempts).toBe(1);
        here = arrival;
        state.now += elapsed;
        await engine.execute();
        expect(state.attempts).toBe(2);
        state.now += 300001;
        await engine.execute();
        expect(engine['recovery']?.mode).toBe('refresh');
    });
}

test('Eadgar retries Pick Wheat after the Falador trip and still recovers if stuck in the field', async () => {
    const { engine, state, host } = fixture();
    const id = 'eadgar';
    state.picked = new Set([id]);
    engine['bankKnown'] = true;
    engine['provisioned'].add(id);
    engine['deposited'].add(id);
    engine['freshened'].add(id);
    host.automaticRecovery = () => true;
    const incidents: string[] = [];
    host.reportQuest = event => { incidents.push(`${event.step}: ${event.reason}`); };
    const food = QuestFood.name;
    QuestFood.name = 'Shrimps';
    restores.push(() => { QuestFood.name = food; });
    let here = new Tile(2946, 3369);
    let pack = [995, 1511, ...Array<number>(5).fill(2138), ...Array<number>(16).fill(315), 946]
        .map((obj, slot) => new InvItem({ ...item(obj, itemName(obj), slot), count: obj === 995 ? 928 : 1 }));
    const bank: InvItem[] = [];
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === eadgar.record.name ? 'inProgress' : 'complete'),
        spyOn(eadgar, 'readProgress').mockReturnValue({ stage: 60, flags: new Set(['eadgar-freed']) }),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(Equipment, 'items').mockReturnValue([1329, 1123, 1073, 3105].map((obj, slot) => new InvItem(item(obj, itemName(obj), slot)))),
        spyOn(Inventory, 'items').mockImplementation(() => pack),
        spyOn(Inventory, 'free').mockImplementation(() => 28 - pack.length),
        spyOn(Inventory, 'countById').mockImplementation(obj => pack.reduce((n, i) => n + (i.id === obj ? i.count : 0), 0)),
        spyOn(Navigator, 'findPath').mockResolvedValue({ ok: true, cost: 1, expanded: 1, waypoints: [], hops: [] }),
        spyOn(Bank, 'backpackReady').mockResolvedValue(true),
        spyOn(Bank, 'depositAllMatching').mockImplementation(async matches => {
            bank.push(...pack.filter(i => matches(i.name ?? '', i.id)));
            pack = pack.filter(i => !matches(i.name ?? '', i.id));
        }),
        spyOn(Bank, 'withdrawXById').mockImplementation(async (obj, qty) => {
            if (bank.length < qty || bank.some(i => i.id !== obj)) return false;
            pack.push(...bank.splice(0, qty));
            return true;
        }),
        spyOn(reader, 'locs').mockReturnValue([]),
        spyOn(Traversal, 'walkResilient').mockImplementation(async () => {
            here = new Tile(2645, 3349);
            state.now += 426_375;
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    await engine.execute();
    expect(bank.map(i => i.id)).toEqual(Array(6).fill(315));
    expect(Inventory.free()).toBe(10);
    await engine.execute();
    expect(engine['traces'].get(id)?.at(-1)).toMatchObject({ step: 'Pick Wheat', ok: false, ms: 426_375 });
    state.now += 1_420;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(engine['traces'].get(id)?.at(-1)).toMatchObject({ step: 'Pick Wheat', ok: false, ms: 0 });
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toEqual(['Pick Wheat: five minutes without quest, inventory or combat progress']);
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

test('Priest in Peril credits the long trip to Aubury once and still recovers if stuck there', async () => {
    const { engine, state, host } = fixture();
    const id = 'priestperil';
    state.picked = new Set([id]);
    engine['bankKnown'] = true;
    engine['provisioned'].add(id);
    engine['deposited'].add(id);
    engine['freshened'].add(id);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const shop = new Tile(3255, 3399);
    let here = new Tile(3439, 9895);
    const pack = [1925, 995, 1895, ...Array<number>(7).fill(1891), 1275]
        .map((obj, slot) => ({ ...item(obj, itemName(obj), slot), count: obj === 995 ? 1000 : 1 }));
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === 'Priest in Peril' ? 'inProgress' : 'complete'),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(Inventory, 'free').mockReturnValue(28 - pack.length),
        spyOn(reader, 'locs').mockReturnValue([]),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(Bank, 'withdrawX').mockResolvedValue(false),
        spyOn(Bank, 'close').mockImplementation(async () => { state.bankOpen = false; return true; }),
        spyOn(primitives, 'walkWithHops').mockImplementation(async dest => {
            if (here.equals(shop)) return false;
            here = dest;
            if (dest.equals(new Tile(3253, 3402))) {
                state.now += 315_036;
                here = shop;
            }
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get(id)).toMatchObject([{ step: 'locate phase', ok: false, ms: 315_036 }]);
    state.now += 1_282;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(engine['traces'].get(id)).toHaveLength(2);
    here = new Tile(3254, 3400);
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ step: 'locate phase', reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Demon Slayer retries the bone hand-in after the long trip to Traiborn and still recovers if stuck there', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['demon']);
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    engine['provisioned'].add('demon');
    engine['deposited'].add('demon');
    engine['freshened'].add('demon');
    const pack = [{ ...item(995, 'Coins', 0), count: 999 }, item(2400, 'Key', 1),
        ...Array.from({ length: 25 }, (_, i) => item(526, 'Bones', i + 2))];
    let here = new Tile(3185, 3440);
    const spies = [
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(Inventory, 'free').mockReturnValue(1),
        spyOn(Reach, 'locOp').mockImplementationOnce(async () => {
            state.now += 284_351;
            here = new Tile(3105, 3160);
            return 'retry';
        }).mockImplementationOnce(async () => {
            state.now += 1_845;
            here = new Tile(3105, 3160, 1);
            return 'done';
        }),
        spyOn(Reach, 'npcDialog').mockImplementationOnce(async () => {
            state.now += 22_726;
            here = new Tile(3111, 3162, 1);
            return 'retry';
        }).mockResolvedValue('retry')
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await execute(engine, 3);
    expect(engine['traces'].get('demon')).toMatchObject([284_351, 1_845, 22_726].map(ms => ({ step: 'key hunt', ok: false, ms })));
    state.now += 1_848;
    await engine.execute();
    expect(reasons).toEqual([]);
    expect(engine['traces'].get('demon')).toHaveLength(4);
    state.now += 300_001;
    await engine.execute();
    expect(reasons).toEqual(['five minutes without quest, inventory or combat progress']);
});

test('Vampire Slayer retries the Beer withdrawal on arrival at Draynor but still recovers if stuck there', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['vampire']);
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    engine['bankKnown'] = true;
    engine['lastBankCounts'].set('beer', 29);
    engine['lastBankIdCounts'].set(1917, 29);
    let here = new Tile(3277, 3492);
    const pack = [...Array.from({ length: 8 }, (_, i) => item(385, 'Shark', i)), item(1550, 'Garlic', 8)];
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['I have spoken to Dr Harlow.']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(Inventory, 'free').mockReturnValue(19),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Banking, 'open').mockImplementation(async () => {
            here = new Tile(3093, 3243);
            state.now += 300_034;
            return false;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get('vampire')).toMatchObject([{ step: 'withdraw Beer×1', ok: false, ms: 300_034 }]);
    expect(engine['noProgressCount']).toBe(0);
    await engine.execute();
    expect(reasons).toEqual([]);
    expect(engine['traces'].get('vampire')?.[1]).toMatchObject({ step: 'withdraw Beer×1' });
    await engine.execute();
    expect(engine['recovery']?.mode).toBe('refresh');
});

test('Ikov stage 10 gets another loop after a successful bank recovery crosses the supervisor deadline', async () => {
    const { engine, state, host } = fixture();
    state.now = 1_000_000;
    state.picked = new Set(['ikov']);
    host.automaticRecovery = () => true;
    engine['restartCounts'].set('ikov', 1);
    engine['bankKnown'] = true;
    engine['lastBankIdCounts'].set(857, 1);
    engine['provisioned'].add('ikov');
    engine['freshened'].add('ikov');
    engine['deposited'].add('ikov');
    const tile = new Tile(2721, 3493);
    const pack = [new InvItem(item(86, 'Pendant of lucien', 0)), new InvItem(item(88, 'Boots of lightness', 1))];
    const bank = [new InvItem(item(857, 'Yew shortbow', 0))];
    const active = Scheduler.active;
    const ctx = new ScriptContext();
    Scheduler.active = ctx;
    restores.push(() => { Scheduler.active = active; Supervisor.resetProgress(); });
    const restart = spyOn(StallGuard, 'requestRestart').mockImplementation(() => {});
    const spies = [
        restart,
        spyOn(performance, 'now').mockImplementation(() => state.now),
        spyOn(RandomEvents, 'detect').mockReturnValue(null),
        spyOn(reader, 'worldTile').mockReturnValue(tile),
        spyOn(Game, 'tile').mockReturnValue(tile),
        spyOn(Quests, 'journal').mockResolvedValue(['He has given me a pendant so I can enter the temple.']),
        spyOn(dungeon, 'unlockSouthGate').mockImplementation(async () => { state.now += 270_000; return false; }),
        spyOn(Inventory, 'items').mockImplementation(() => [...pack]),
        spyOn(reader, 'inventorySnapshotReady').mockReturnValue(true),
        spyOn(reader, 'inventorySize').mockReturnValue(28),
        spyOn(Navigator, 'findPath').mockResolvedValue({ ok: true, cost: 4, expanded: 1, waypoints: [], hops: [] }),
        spyOn(Bank, 'backpackReady').mockResolvedValue(true),
        spyOn(Bank, 'items').mockImplementation(() => bank.map(i => i.snap)),
        spyOn(Bank, 'depositAllMatching').mockImplementation(async () => { bank.push(...pack.splice(0)); }),
        spyOn(Bank, 'setNoteMode').mockResolvedValue(undefined),
        spyOn(Bank, 'withdrawXById').mockResolvedValueOnce(false).mockImplementation(async id => {
            const index = bank.findIndex(i => i.id === id);
            if (index < 0) return false;
            pack.push(...bank.splice(index, 1));
            return true;
        }),
        spyOn(Bank, 'close').mockImplementation(async () => { state.now += 62_943; state.bankOpen = false; return true; })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    const bot = new class extends AbstractBot { loop(): void {} }();
    Supervisor.resetProgress();
    for (let i = 0; i < 4; i++) {
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        await engine.execute();
    }
    expect(engine.coordinationProgress().get('ikov')?.stage).toBe(10);
    expect(engine['recovery']?.tries).toBe(1);
    expect(pack).toHaveLength(0);
    expect(ctx.lastReportedProgressAt).toBe(0);
    await engine.execute();
    expect(engine['recovery']).toBeNull();
    expect(pack.map(i => i.id)).toEqual([86, 88]);
    await Supervisor.intercept(ctx, bot)?.run();
    expect(restart.mock.calls).toEqual([]);
    state.now += 600_001;
    expect(Supervisor.intercept(ctx, bot)?.label).toBe('watchdog recovery');
});

test('Ikov resumes root farming after a long walk to the hobgoblins and still recovers if stuck there', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['ikov']);
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    engine['bankKnown'] = true;
    engine['lastBankIdCounts'].set(225, 10);
    engine['provisioned'].add('ikov');
    engine['freshened'].add('ikov');
    engine['deposited'].add('ikov');
    let here = IKOV_TILE.ARDOUGNE_BANK;
    const worn = [item(86, 'Pendant of lucien', 2), item(1303, 'Rune longsword', 3),
        item(1065, 'Dragon vambraces', 9), item(89, 'Boots of lightness', 10), { ...item(78, 'Ice arrows', 13), count: 2 }];
    const pack = [{ ...item(78, 'Ice arrows', 0), count: 16 }, item(857, 'Yew shortbow', 1),
        ...Array.from({ length: 10 }, (_, i) => item(385, 'Shark', i + 2)), { ...item(995, 'Coins', 12), count: 20_000 }];
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['Winelda will teleport me across if I first get her twenty limpwurt roots.']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(reader, 'equipment').mockReturnValue(worn),
        spyOn(Equipment, 'items').mockReturnValue(worn.map(i => new InvItem(i))),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(Inventory, 'free').mockReturnValue(15),
        spyOn(reader, 'groundItems').mockReturnValue([]),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            if (!IKOV_TILE.HOBGOBLINS.equals(dest)) return false;
            state.now += 322_855;
            here = new Tile(2911, 3283);
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    const step = 'farm limpwurt roots (10/20)';
    expect(engine['traces'].get('ikov')).toMatchObject([{ step, ok: true, ms: 322_855 }]);
    state.now += 1_677;
    await engine.execute();
    expect(reasons).toEqual([]);
    expect(engine['traces'].get('ikov')?.[1]).toMatchObject({ step, ok: false });
    state.now += 300_001;
    await engine.execute();
    expect(reasons).toEqual(['five minutes without quest, inventory or combat progress']);
});

test('Ikov attempts the armour withdrawal after crossing the south gate and still recovers if stuck there', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['ikov']);
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    let here = IKOV_TILE.TEMPLE_LADDER;
    const worn = [item(86, 'Pendant of lucien', 2), item(89, 'Boots of lightness', 10)];
    const pack = [{ ...item(995, 'Coins', 0), count: 277 }, item(946, 'Knife', 1), item(590, 'Tinderbox', 2),
        item(33, 'Lit candle', 3), ...Array.from({ length: 4 }, (_, i) => item(385, 'Shark', i + 4))];
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['He has given me a pendant so I can enter the temple.']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(reader, 'weight').mockReturnValue(-1),
        spyOn(reader, 'equipment').mockReturnValue(worn),
        spyOn(Equipment, 'items').mockReturnValue(worn.map(i => new InvItem(i))),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(Bank, 'items').mockReturnValue([
            item(857, 'Yew shortbow', 0), item(1135, 'Dragonhide body', 1),
            item(1099, 'Dragonhide chaps', 2), item(1065, 'Dragon vambraces', 3)
        ]),
        spyOn(Navigator, 'findPath').mockResolvedValue({ ok: true, cost: 100, expanded: 1, waypoints: [], hops: [] }),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Banking, 'open').mockImplementationOnce(async () => {
            state.now += 80_563;
            here = IKOV_TILE.ARDOUGNE_BANK;
            state.bankOpen = true;
            return true;
        }).mockResolvedValue(false),
        spyOn(dungeon, 'southGateOpen').mockImplementation(() => here === IKOV_TILE.SOUTH_GATE_SOUTH),
        spyOn(dungeon, 'unlockSouthGate').mockImplementation(async () => {
            state.now += 219_075;
            here = IKOV_TILE.SOUTH_GATE_SOUTH;
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await execute(engine, 2);
    expect(engine['traces'].get('ikov')).toMatchObject([
        { step: 'check the bank', ok: true, ms: 80_563 },
        { step: 'unlock the south gate', ok: true, ms: 219_075 }
    ]);
    state.now += 1_728;
    await engine.execute();
    expect(reasons).toEqual([]);
    expect(engine['traces'].get('ikov')?.[2]?.step).toBe('withdraw Dragonhide body×1, Dragonhide chaps×1, Dragon vambraces×1');
    state.now += 300_001;
    await engine.execute();
    expect(reasons).toEqual(['five minutes without quest, inventory or combat progress']);
});

test('Underground Pass re-entry retries at Port Khazard when Aemad supplies no rope', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['upass']);
    engine['bankKnown'] = true;
    engine['freshened'].add('upass');
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const pack = [{ ...item(995, 'Coins', 0), count: 1000 }];
    let here = new Tile(3092, 3242);
    const khazard = new Tile(2641, 3171);
    let visits = 0;
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === upass.record.name ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue([
            'King Lathas asked me to meet a tracker named Koftik.', 'Charred remains of some arrows.', 'Something is watching me.'
        ]),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockImplementation(() => pack.map(i => new InvItem(i))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            if (here.x === 3092) state.now += 202_125;
            here = Tile.from(dest);
            return true;
        }),
        spyOn(Shop, 'open').mockImplementation(async npc => {
            state.now += 600;
            return here.equals(khazard) ? SHOP_DB.khazardshop.keepers.includes(npc) && ++visits > 1 : npc === 'Aemad';
        }),
        spyOn(Shop, 'buy').mockImplementation(async (name, qty) => {
            if (!here.equals(khazard) || name !== 'Rope') return 0;
            for (let i = 0; i < qty; i++) pack.push(item(954, name, pack.length));
            return qty;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (let i = 0; i < 12 && !incidents.length && !Inventory.contains(954); i++) await engine.execute();
    const trace = engine['traces'].get('upass');
    expect(trace?.[0]).toMatchObject({ step: 'buy 3× Rope from Aemad', ok: false });
    expect(incidents).toEqual([]);
    expect(trace?.slice(-2)).toMatchObject([
        { step: 'buy 3× Rope from Shop keeper', ok: false },
        { step: 'buy 3× Rope from Shop keeper', ok: true }
    ]);
    expect(Inventory.count(954)).toBe(3);
});

test('Underground Pass attempts the rope withdrawal after a long trip and still detects a stall at Ardougne bank', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['upass']);
    state.coins = 20_000;
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    let here = UP_TILE.LATHAS;
    const withdraw = spyOn(Bank, 'withdrawXById').mockResolvedValue(false);
    const spies = [
        withdraw,
        spyOn(Quests, 'status').mockImplementation(name => name === upass.record.name ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue(['King Lathas asked me to meet a tracker named Koftik.']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Bank, 'items').mockReturnValue([{ ...item(954, 'Rope', 0), count: 2, comId: 5382 }]),
        spyOn(Banking, 'open').mockImplementationOnce(async () => {
            state.now += 315_080;
            here = new Tile(2654, 3283);
            state.bankOpen = true;
            return true;
        }),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable')
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get('upass')).toMatchObject([{ step: 'check the bank', ok: true, ms: 315_080 }]);
    state.now += 1_677;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(withdraw).toHaveBeenCalledWith(954, 2);
    here = UP_TILE.ARDOUGNE_BANK;
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 0, step: 'withdraw Rope×2', reason: 'five minutes without quest, inventory or combat progress' }]);
});

test.each([
    { outcome: 'retry', hp: 57, landAfter: 5 },
    { outcome: 'silent', hp: 57, landAfter: Infinity },
    { outcome: 'persistent', hp: 57, landAfter: Infinity },
    { outcome: 'rested', hp: 6, landAfter: 1, crossingMs: 271_210 },
    { outcome: 'north pit', hp: 1, landAfter: 4, crossingMs: 267_054 }
])('Underground Pass gives confirmed ledge falls bounded retries ($outcome)', async ({ outcome, hp, landAfter, crossingMs }) => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['upass']);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const [cage, dig, ledge, railing] = TO_RAILINGS;
    const pit = new Tile(2373, 9642);
    const northPit = new Tile(2373, 9643);
    const rested = crossingMs !== undefined;
    let here = outcome === 'north pit' ? pit : cage.lands;
    let falls = 0;
    if (rested) {
        const sustain = spyOn(Sustain, 'run').mockResolvedValue(undefined);
        const wait = spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
            if (here.equals(ledge.stand) && hp < 6) {
                state.now += hp === 1 ? crossingMs - 22_290 - 4 * 60_000 : 60_000;
                hp++;
            }
            return ready();
        });
        restores.push(() => sustain.mockRestore(), () => wait.mockRestore());
    }
    if (outcome === 'silent') GameMessages.record('You fall in to the rat pit.');
    const journal = upass.readProgress;
    upass.readProgress = async () => ({ stage: 3, flags: new Set(['started', 'arrowParts']) });
    restores.push(() => { upass.readProgress = journal; GameMessages.reset(); });
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === upass.record.name ? 'inProgress' : 'complete'),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockReturnValue([new InvItem(item(952, 'Spade', 0))]),
        spyOn(Skills, 'effective').mockImplementation(skill => skill === 'hitpoints' ? hp : 50),
        spyOn(Reachability, 'canReach').mockImplementation(to => {
            if (here.equals(pit) || here.equals(northPit)) return cage.stand.equals(to);
            if (here.equals(cage.lands)) return dig.stand.equals(to);
            if (here.equals(ledge.lands)) return railing.stand.equals(to);
            return ledge.stand.equals(to);
        }),
        spyOn(Traversal, 'walkResilient').mockImplementation(async to => { here = Tile.from(to); return true; }),
        spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - 2368, lz: z - 9600 })),
        spyOn(reader, 'locs').mockReturnValue(TO_RAILINGS.map(c => ({
            id: c.loc, typecode: c.loc << 14, name: c.what, ops: [c.op], tile: c.at, distance: 1
        }))),
        spyOn(Navigator, 'findPath').mockImplementation(async (_from, to) => here.equals(to)
            ? { ok: true, waypoints: [to], cost: 0, expanded: 0, hops: [] }
            : { ok: false, reason: 'unreachable', expanded: 0 }),
        spyOn(Input, 'useItemOnLoc').mockImplementation(() => {
            here = dig.lands;
            state.now += rested ? 6_642 : 8_400;
            return true;
        }),
        spyOn(Input, 'interactLoc').mockImplementation((_x, _z, type) => {
            if (type === (cage.loc << 14)) {
                here = cage.lands;
                state.now += rested ? 21_140 : 28_180;
            } else if (type === (railing.loc << 14)) {
                here = railing.lands;
            } else {
                state.now += 22_290;
                if (falls === landAfter) here = ledge.lands;
                else {
                    falls++;
                    hp -= 5;
                    here = outcome === 'north pit' && falls === 4 ? northPit : pit;
                    if (outcome !== 'silent') GameMessages.record('You fall in to the rat pit.');
                }
            }
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    for (let i = 0; i < 30 && !incidents.length && !here.equals(ledge.lands); i++) {
        await engine.execute();
        state.now += outcome === 'north pit' ? 1_800 : 1_500;
    }
    if (rested) {
        expect(incidents).toEqual([]);
        expect(falls).toBe(landAfter);
        expect(here).toEqual(new Tile(2374, 9638));
        expect(engine['traces'].get('upass')?.at(-1)).toMatchObject({ ok: true, ms: crossingMs });
        await engine.execute();
        expect(incidents).toEqual([]);
        expect(here).toEqual(railing.lands);
    } else if (outcome === 'retry') {
        expect(incidents).toEqual([]);
        expect(falls).toBe(5);
        expect(here).toEqual(new Tile(2374, 9638));
    } else {
        expect(incidents).toMatchObject([{ stage: 3, reason: 'five minutes without quest, inventory or combat progress' }]);
        if (outcome === 'silent') expect(falls).toBe(5);
        else expect(falls).toBeGreaterThan(5);
    }
});

test('Underground Pass credits the second railing before retrying the pipe and still detects a stalled pipe', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['upass']);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const landing = new Tile(2404, 9620);
    const pipeStand = new Tile(2419, 9605);
    let here = new Tile(2423, 9660);
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === upass.record.name ? 'inProgress' : 'complete'),
        spyOn(Quests, 'journal').mockResolvedValue([
            'King Lathas asked me to meet a tracker named Koftik.', 'Charred remains of some arrows.', 'Something is watching me.'
        ]),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Reachability, 'canReach').mockImplementation(to => here.equals(to) || (here.equals(landing) && pipeStand.equals(to))),
        spyOn(questSteps, 'executeStep')
            .mockImplementationOnce(async () => { state.now += 265_886; here = new Tile(2403, 9620); return false; })
            .mockImplementationOnce(async () => { state.now += 2_584; here = landing; return true; })
            .mockImplementationOnce(async () => { state.now += 29_573; here = pipeStand; return false; })
            .mockResolvedValue(false)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    await engine.execute();
    state.now += 1_500;
    await engine.execute();
    state.now += 1_500;
    const landedAt = state.now;
    await engine.execute();
    state.now += 1_627;
    await engine.execute();
    const pipe = 'cross the pipe into the loose railings';
    expect(incidents).toEqual([]);
    expect(engine['traces'].get('upass')).toMatchObject([
        { step: 'search the cage bars for a loose railing', ok: false },
        { step: 'cross the second thieving railing', ok: true },
        { step: pipe, ok: false, ms: 29_573 },
        { step: pipe, ok: false }
    ]);
    state.now = landedAt + 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 3, step: pipe, reason: 'five minutes without quest, inventory or combat progress' }]);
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

test('Fremennik Trials retries Lalli after reaching Askeladden but recovers on a repeated pet rock loop', async () => {
    const { engine, state, host } = fixture();
    resetBardLatch();
    state.picked = new Set(['viking']);
    engine['bankKnown'] = true;
    engine['freshened'].add('viking');
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    let here = new Tile(2725, 3491);
    const pack = [995, 1351, 3688, 590, 946].map((id, slot) =>
        new InvItem({ ...item(id, itemName(id), slot), count: id === 995 ? 19_748 : 1 }));
    const spies = [
        spyOn(fremenniktrials, 'readProgress').mockReturnValue({
            stage: 1, flags: new Set(['reveller-done', 'bard-started'])
        }),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockReturnValue(pack),
        spyOn(Traversal, 'walkResilient').mockImplementation(async () => {
            here = new Tile(2770, 3623);
            state.now += 193_579;
            return true;
        }),
        spyOn(primitives, 'talkThrough').mockResolvedValue(true),
        spyOn(fremennikSupplies, 'talkUntil').mockImplementation(async () => {
            here = new Tile(2659, 3660);
            state.now += 117_041;
            return false;
        })
    ];
    restores.push(resetBardLatch, ...spies.map(spy => () => spy.mockRestore()));

    const lalli = 'ask Lalli who traded him the wool';
    const trip = [
        { step: lalli, ok: true, ms: 193_579 },
        { step: 'take a pet rock from Askeladden', ok: false, ms: 117_041 }
    ];
    await execute(engine, 2);
    expect(engine['traces'].get('viking')).toMatchObject(trip);
    state.now += 1_722;
    await execute(engine, 2);
    expect(incidents).toEqual([]);
    expect(engine['traces'].get('viking')).toMatchObject([...trip, ...trip]);
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 1, step: lalli, reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Fremennik Trials retries the raw shark purchase after reaching Rufus and still recovers if stalled there', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['viking']);
    engine['bankKnown'] = true;
    engine['freshened'].add('viking');
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    let here = new Tile(2731, 3535);
    const pack = [995, 3206, 1351, 590, 3689, 946].map((id, slot) => ({
        ...item(id, itemName(id), slot), count: id === 995 ? 19_748 : 1
    }));
    const spies = [
        spyOn(fremenniktrials, 'readProgress').mockReturnValue({
            stage: 1, flags: new Set(['reveller-done', 'bard-started'])
        }),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(i => new InvItem(i))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Traversal, 'walkResilient').mockImplementationOnce(async () => {
            here = new Tile(3507, 3497);
            state.now += 366_694;
            return true;
        }).mockResolvedValue(false),
        spyOn(Shop, 'open').mockResolvedValue(true),
        spyOn(Shop, 'buy').mockResolvedValue(0)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    const step = 'buy 1× Raw shark from Rufus';
    await engine.execute();
    expect(engine['traces'].get('viking')).toMatchObject([{ step, ok: false, ms: 366_694 }]);
    state.now += 5_545;
    await engine.execute();
    expect(reasons).toEqual([]);
    expect(engine['traces'].get('viking')?.[1]?.step).toBe(step);
    state.now += 300_001;
    await engine.execute();
    expect(reasons).toEqual(['five minutes without quest, inventory or combat progress']);
});

test('Fremennik Trials attempts the shark top-up after two slow bank checks and still recovers if stalled at Seers', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['viking']);
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const food = QuestFood.name;
    restores.push(() => { QuestFood.name = food; });
    QuestFood.name = 'Shark';
    let here = new Tile(2660, 3653);
    const pack = [946, 385, 385, 385, 385, 385, 385, 2875, 2875]
        .map((id, slot) => new InvItem(item(id, itemName(id), slot)));
    const withdraw = spyOn(Bank, 'withdrawX').mockResolvedValue(false);
    const spies = [
        withdraw,
        spyOn(fremenniktrials, 'readProgress').mockReturnValueOnce(undefined).mockReturnValue({
            stage: 2, flags: new Set(['hunter-started', 'reveller-done', 'bard-done'])
        }),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockReturnValue(pack),
        spyOn(Inventory, 'free').mockReturnValue(28 - pack.length),
        spyOn(Bank, 'items').mockReturnValue([{ ...item(385, 'Shark', 0), count: 1076, comId: 5382 }]),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Banking, 'open').mockImplementationOnce(async () => {
            state.now += 105_054;
            return false;
        }).mockImplementationOnce(async () => {
            state.now += 220_908;
            here = new Tile(2721, 3493);
            state.bankOpen = true;
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await execute(engine, 3);
    expect(engine['traces'].get('viking')).toMatchObject([
        { step: 'quest stage not readable', ok: true },
        { step: 'check the bank', ok: false, ms: 105_054 },
        { step: 'check the bank', ok: true, ms: 220_908 }
    ]);
    state.now += 8_882;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(withdraw).toHaveBeenCalledWith('Shark', 2);
    here = new Tile(2725, 3491);
    state.now += 300_001;
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 2, step: 'withdraw Shark×2', reason: 'five minutes without quest, inventory or combat progress' }]);
});

test('Fremennik Trials retries the Draugen hunt on entering the hunting grounds and recovers if stalled there', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['viking']);
    engine['bankKnown'] = true;
    engine['freshened'].add('viking');
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    let here = new Tile(2660, 3653);
    const pack = [995, 1351, 3689, 590, 946, ...Array<number>(8).fill(385), 2875, 3697]
        .map((id, slot) => new InvItem({ ...item(id, itemName(id), slot), count: id === 995 ? 19358 : 1 }));
    const worn = [1163, 87, 1303, 1127, 1197, 1079, 1065, 89].map((id, slot) => new InvItem(item(id, itemName(id), slot)));
    const spies = [
        spyOn(fremenniktrials, 'readProgress').mockReturnValue({
            stage: 2, flags: new Set(['hunter-started', 'reveller-done', 'bard-done'])
        }),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockReturnValue(pack),
        spyOn(Equipment, 'items').mockReturnValue(worn),
        spyOn(pack.at(-1)!, 'interact').mockImplementationOnce(() => {
            GameMessages.record('The talisman guides you south-east.');
            return true;
        }).mockReturnValue(false),
        spyOn(Traversal, 'walkResilient').mockImplementationOnce(async () => {
            here = new Tile(2701, 3601);
            state.now += 615_948;
            return false;
        }).mockResolvedValue(false)
    ];
    restores.push(() => GameMessages.reset(), ...spies.map(spy => () => spy.mockRestore()));

    const step = 'track and kill the Draugen';
    await engine.execute();
    expect(engine['traces'].get('viking')).toMatchObject([{ step, ok: false, ms: 615_948 }]);
    state.now += 1_360;
    await engine.execute();
    expect(reasons).toEqual([]);
    expect(engine['traces'].get('viking')?.[1]?.step).toBe(step);
    state.now += 300_001;
    await engine.execute();
    expect(reasons).toEqual(['five minutes without quest, inventory or combat progress']);
});

test.each([
    { progress: 'travel alone', xp: 0 },
    { progress: 'combat XP', xp: 4 }
])('Fremennik Trials retries once on reaching the western Draugen search area after $progress in the east', async ({ xp }) => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['viking']);
    engine['bankKnown'] = true;
    engine['freshened'].add('viking');
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    const pack = [995, 1351, 3689, 590, 1971, 1917, 946, 379, 379, ...Array<number>(6).fill(2309), 3697]
        .map((id, slot) => new InvItem({ ...item(id, itemName(id), slot), count: id === 995 ? 19357 : 1 }));
    const worn = [1305, 1127, 1093].map((id, slot) => new InvItem(item(id, itemName(id), slot)));
    const east = new Tile(2701, 3601);
    let here = new Tile(2660, 3653);
    const spies = [
        spyOn(fremenniktrials, 'readProgress').mockReturnValue({
            stage: 2, flags: new Set(['hunter-started', 'reveller-done', 'bard-done'])
        }),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Inventory, 'items').mockReturnValue(pack),
        spyOn(Equipment, 'items').mockReturnValue(worn),
        spyOn(pack.at(-1)!, 'interact').mockImplementationOnce(() => {
            GameMessages.record('The talisman guides you south-east.');
            return true;
        }).mockReturnValueOnce(false).mockImplementationOnce(() => {
            GameMessages.record('The talisman guides you north-west.');
            return true;
        }).mockReturnValue(false),
        spyOn(Traversal, 'walkResilient').mockImplementationOnce(async () => {
            here = east;
            state.xp += xp;
            state.now += 507_802;
            return false;
        }).mockImplementationOnce(async () => {
            here = new Tile(2625, 3616);
            state.now += 460_850;
            return false;
        })
    ];
    restores.push(() => GameMessages.reset(), ...spies.map(spy => () => spy.mockRestore()));

    const step = 'track and kill the Draugen';
    await execute(engine, 2);
    expect(engine['traces'].get('viking')).toMatchObject([
        { step, ok: false, ms: 507_802 }, { step, ok: false, ms: 460_850 }
    ]);
    state.now += 3_394;
    await engine.execute();
    expect(reasons).toEqual([]);
    expect(engine['traces'].get('viking')?.[2]?.step).toBe(step);
    here = east;
    state.now += 300_001;
    await engine.execute();
    expect(reasons).toEqual(['five minutes without quest, inventory or combat progress']);
});

test('Goblin Diplomacy retries farming after a long walk but still recovers if stalled in the field', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['gobdip']);
    state.coins = 1000;
    engine['bankKnown'] = true;
    engine['freshened'].add('gobdip');
    engine['deposited'].add('gobdip');
    host.automaticRecovery = () => true;
    const reasons: string[] = [];
    host.reportQuest = event => { reasons.push(event.reason); };
    let here = new Tile(3093, 3243);
    const spies = [
        spyOn(Quests, 'status').mockReturnValue('notStarted'),
        spyOn(Equipment, 'items').mockReturnValue([new InvItem(item(1329, 'Mithril scimitar', 3))]),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(reader, 'groundItems').mockReturnValue([]),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(Traversal, 'walkResilient').mockImplementationOnce(async () => {
            here = new Tile(2958, 3506);
            state.now += 379_821;
            return true;
        }).mockResolvedValue(true)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    expect(engine['traces'].get('gobdip')).toMatchObject([{ step: 'farm goblin mail', ok: false, ms: 379_821 }]);
    expect(engine['noProgressCount']).toBe(0);
    state.now += 581;
    await engine.execute();
    expect(reasons).toEqual([]);
    expect(engine['traces'].get('gobdip')?.[1]?.step).toBe('farm goblin mail');
    state.now += 300_001;
    await engine.execute();
    expect(reasons).toEqual(['five minutes without quest, inventory or combat progress']);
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

test('Dragon Slayer retries the walk from Catherby toward the Ardougne ship once, then recovers if stalled', async () => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['dragon']);
    engine['bankKnown'] = true;
    engine['freshened'].add('dragon');
    engine['deposited'].add('dragon');
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const pack = [2347, 2875, 1275, ...Array<number>(7).fill(379), 995].map((id, slot) =>
        new InvItem({ ...item(id, itemName(id), slot), count: id === 995 ? 1100 : 1 }));
    const shield = item(1540, 'Dragonfire shield', 5);
    let here = new Tile(2809, 3440);
    const spies = [
        spyOn(dragonslayer, 'readProgress').mockReturnValue({ stage: 9, flags: new Set(['secret-passage', 'has-shield']) }),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(Inventory, 'items').mockReturnValue(pack),
        spyOn(reader, 'equipment').mockReturnValue([shield]),
        spyOn(Equipment, 'items').mockReturnValue([new InvItem(shield)]),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            expect(dest).toEqual(DS_LOC.SECRET_WALL_KARAMJA_STAND);
            state.now += 746_438;
            here = new Tile(2744, 3382);
            return false;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    const step = 'kill Elvarg';
    expect(engine['traces'].get('dragon')).toMatchObject([{ step, ok: false, ms: 746_438 }]);
    state.now += 218_862;
    await engine.execute();
    expect(incidents).toEqual([]);
    expect(engine['traces'].get('dragon')).toHaveLength(2);
    here = here.translate(-1, 0);
    await engine.execute();
    expect(incidents).toMatchObject([{ stage: 9, step, reason: 'five minutes without quest, inventory or combat progress' }]);
});

test.each([
    { ...DS_LOC.ELVARG_GATE, approach: 'open', trout: 8, coins: 940 },
    { ...DS_LOC.ELVARG_GATE, approach: 'blocked', trout: 8, coins: 940 },
    { x: 2848, z: 9636, approach: 'open', trout: 14, coins: 520 },
    { x: 2848, z: 9636, approach: 'alternate', trout: 14, coins: 520 },
    { x: 2848, z: 9636, approach: 'blocked', trout: 14, coins: 520 },
    { x: 2848, z: 9637, approach: 'open', trout: 14, coins: 520 }
])('Dragon Slayer retries Elvarg from ($x, $z) with the approach $approach', async ({ x, z, approach, trout, coins }) => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['dragon']);
    state.combat = true;
    engine['bankKnown'] = true;
    engine['freshened'].add('dragon');
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const pack = [995, 2347, 1275, 1542, ...Array<number>(trout).fill(333)].map((id, slot) =>
        new InvItem({ ...item(id, itemName(id), slot), count: id === 995 ? coins : 1 }));
    const gear = [1159, 1325, 1123, 1540, 1073].map((id, slot) => item(id, itemName(id), slot));
    const elvarg = { id: 742, index: 7, name: 'Elvarg', level: 83, size: 4, anim: -1, ops: [null, 'Attack'],
        tile: DS_NPC.ELVARG, faceEntity: -1, inCombat: false, health: 120, totalHealth: 120 };
    const start = new Tile(x, z);
    let here: WorldTile = start;
    const attacks: WorldTile[] = [];
    const spies = [
        spyOn(dragonslayer, 'readProgress').mockReturnValue({ stage: 9, flags: new Set(['secret-passage', 'has-shield']) }),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(true),
        spyOn(Inventory, 'items').mockReturnValue(pack),
        spyOn(reader, 'equipment').mockReturnValue(gear),
        spyOn(Equipment, 'items').mockReturnValue(gear.map(slot => new InvItem(slot))),
        spyOn(reader, 'npcs').mockImplementation(() => [{ ...elvarg, distance: elvarg.tile.distanceTo(here) }]),
        spyOn(Execution, 'delayUntil').mockImplementation(async (check, timeout = 6000) => {
            if (!check()) state.now += timeout;
            return check();
        }),
        spyOn(Input, 'interactNpc').mockImplementation(() => {
            attacks.push(here);
            state.combat = gapTo(here, elvarg.tile, elvarg.size) === 1;
            return true;
        }),
        spyOn(DirectNavigator, 'walk').mockImplementation(dest => {
            if (approach === 'open' || (approach === 'alternate' && dest.z !== elvarg.tile.z)) here = dest;
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    await engine.execute();
    state.now += 60_001;
    await engine.execute();
    state.combat = false;
    await execute(engine, 8);
    if (approach === 'blocked') {
        expect(incidents).toMatchObject([{ stage: 9, step: 'kill Elvarg', reason: 'no progress after failed step',
            evidence: { noProgress: 8, tile: start } }]);
        expect(attacks).toHaveLength(7);
        expect(engine['traces'].get('dragon')?.slice(-7).map(entry => entry.ms)).toEqual(Array(7).fill(4000));
        return;
    }
    expect(incidents).toEqual([]);
    expect(attacks).toEqual([start, DS_NPC.ELVARG.translate(-3, approach === 'alternate' ? -1 : 0)]);
    expect(engine['noProgressCount']).toBe(0);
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

async function gambleAtInn(rolls: string) {
    const { engine, state, host } = fixture();
    state.picked = new Set(['death']);
    state.bankCoins = 818801;
    engine['freshened'].add('death');
    host.automaticRecovery = () => true;
    const incidents: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { incidents.push(event); };
    const room = new Tile(2905, 3540, 1);
    let here = room;
    let purse = 100;
    let stake = 0;
    let round = 0;
    let iou = false;
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['I bought the guard a drink.']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(Banking, 'open').mockImplementation(async () => {
            here = new Tile(2946, 3369);
            state.bankOpen = true;
            return true;
        }),
        spyOn(Traversal, 'walkResilient').mockImplementation(async () => { here = room; return true; }),
        spyOn(Inventory, 'items').mockImplementation(() => [
            ...(state.coins ? [new InvItem({ ...item(995, 'Coins', 0), count: state.coins })] : []),
            ...(iou ? [new InvItem(item(3103, 'Iou', 1))] : [])
        ]),
        spyOn(Inventory, 'count').mockImplementation(name => name === 'Coins' ? state.coins : 0),
        spyOn(ChatDialog, 'isOpen').mockReturnValue(true),
        spyOn(ChatDialog, 'options').mockReturnValue(['Would you like to gamble?']),
        spyOn(reader, 'countDialogOpen').mockImplementation(() => !stake),
        spyOn(reader, 'modals').mockImplementation(() => ({ main: stake ? DEATH_DICE_MAIN : -1, side: -1, chat: -1 })),
        spyOn(reader, 'modalButtons').mockReturnValue([
            { comId: 28, label: 'Roll Dice', menu: '', pause: false, hidden: false },
            { comId: 30, label: 'Continue', menu: '', pause: true, hidden: false }
        ]),
        spyOn(actions, 'answerCountDialog').mockImplementation(bet => { stake = bet; return true; }),
        spyOn(actions, 'ifButton').mockReturnValue(true),
        spyOn(actions, 'pauseButton').mockImplementation(() => {
            const win = rolls[round++ % rolls.length] === 'W';
            iou = win && stake > purse;
            if (!iou) {
                state.coins += win ? stake : -stake;
                purse += win ? -stake : stake;
            }
            stake = 0;
            return true;
        })
    ];
    restores.push(() => deathplateau.onStart?.(), ...spies.map(spy => () => spy.mockRestore()));
    for (let i = 0; i < 20 && !iou && !incidents.length; i++) await engine.execute();
    return { incidents, iou, round, state };
}

test('three wins after losing 2000 coins to Harold earn the IOU on the next trip', async () => {
    const { incidents, iou, round, state } = await gambleAtInn('LLLLLWWWLLL');
    expect(incidents).toEqual([]);
    expect(iou).toBe(true);
    expect(round).toBe(8);
    expect(state.bankCoins).toBe(814801);
});

test('continued losses to Harold still trigger recovery after eight repeated withdrawals', async () => {
    const { incidents, state } = await gambleAtInn('L');
    expect(incidents).toMatchObject([{ stage: 50, reason: 'no progress on withdraw Coins×2000', evidence: { noProgress: 8 } }]);
    expect(state.coins).toBe(2000);
    expect(state.bankCoins).toBe(800801);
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
    const route = spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable');
    restores.push(() => route.mockRestore());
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

test('an absent partner lets the next ready quest run without using recovery attempts', async () => {
    const { engine, state, host } = fixture();
    host.automaticRecovery = () => true;
    host.waitingForPartner = () => false;
    const decide = spyOn(runemysteries, 'decide').mockReturnValue({
        kind: 'wait', reason: 'needs a Phoenix weapon-store key from a partner', cooperative: true
    });
    restores.push(() => decide.mockRestore());
    await execute(engine, 15);
    expect(engine['recovery']).toBeNull();
    expect(engine['restartCounts'].size).toBe(0);
    expect(engine['parked'].has('runemysteries')).toBe(true);
    await engine.execute();
    expect(state.running).toBe('doric');
});

test('Shield of Arrav retries take-key after travelling from the bank and still parks a missing partner', async () => {
    const { engine, state, host } = fixture();
    const id = 'blackarmgang';
    state.picked = new Set([id]);
    state.bankCoins = 1_617_129;
    host.automaticRecovery = () => true;
    host.waitingForPartner = () => false;
    const reports: string[] = [];
    host.reportQuest = event => { reports.push(event.reason); };
    const config = { ...ArravConfig };
    restores.push(() => { Object.assign(ArravConfig, config); resetGangCache(); });
    ArravConfig.gang = 'blackarm';
    ArravConfig.partner = 'New York';
    resetGangCache();
    let here = new Tile(3093, 3243);
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['Stealing two Phoenix crossbows']),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(reader, 'players').mockReturnValue([]),
        spyOn(Inventory, 'items').mockReturnValue([0, 1, 2].map(slot => new InvItem(item(315, 'Shrimps', slot)))),
        spyOn(Navigator, 'findPath').mockResolvedValue({ ok: false, reason: 'unreachable', expanded: 0 }),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Banking, 'open').mockImplementationOnce(async () => {
            state.now += 148_709;
            return false;
        }).mockImplementationOnce(async () => {
            state.now += 66_689;
            state.bankOpen = true;
            return true;
        }),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            if (!here.equals(dest)) state.now += 165_037;
            here = Tile.from(dest);
            return true;
        }),
        spyOn(performance, 'now').mockImplementation(() => state.now),
        spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { state.now += ticks * 600; })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await execute(engine, 3);
    expect(here).toEqual(new Tile(3253, 3420));
    expect(engine['traces'].get(id)).toMatchObject([
        { step: 'check the bank', ok: false, ms: 148_709 },
        { step: 'check the bank', ok: true, ms: 66_689 },
        { step: 'take-key with New York', ok: false, ms: 255_037, tradeTimeout: expect.stringContaining('never in trade range') }
    ]);
    state.now += 1_720;
    await engine.execute();
    expect(reports).toEqual([]);
    expect(engine['traces'].get(id)?.at(-1)).toMatchObject({ step: 'take-key with New York', ms: 90_000 });
    state.now += 210_001;
    await engine.execute();
    expect(reports).toEqual(['partner handoff stalled at the meeting point: take-key with New York']);
});

test.each(['ordinary retries', 'delayed tick', 'partner matched during delay'])('Shield of Arrav resolves take-key before the supervisor runs (%s)', async scenario => {
    const id = 'blackarmgang';
    const { engine, state, host, ctx, bot, restart } = partnerFixture(id, new Tile(3253, 3420));
    const events: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { events.push(event); };
    const config = { ...ArravConfig };
    const journal = spyOn(Quests, 'journal').mockResolvedValue(['Stealing two Phoenix crossbows']);
    restores.push(() => { Object.assign(ArravConfig, config); resetGangCache(); journal.mockRestore(); });
    ArravConfig.gang = 'blackarm';
    ArravConfig.partner = 'New York';
    resetGangCache();

    const retries = scenario === 'ordinary retries' ? 3 : 2;
    for (let i = 0; i < retries; i++) {
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        await engine.execute();
        state.now += 600;
    }
    expect(events).toEqual([]);
    expect(ctx.lastReportedProgressAt).toBe(0);
    expect(Supervisor.intercept(ctx, bot)).toBeNull();
    if (scenario !== 'ordinary retries') {
        spyOn(Execution, 'delayTicks').mockImplementationOnce(async () => {
            state.now += 420_000;
            host.waitingForPartner = () => scenario === 'partner matched during delay';
        });
    }
    await engine.execute();
    await Supervisor.intercept(ctx, bot)?.run();
    expect(restart.mock.calls).toEqual([]);
    expect(state.bankActions).toEqual([]);
    if (scenario === 'partner matched during delay') {
        expect(events).toEqual([]);
        expect(engine['runningId']).toBe(id);
    } else {
        expect(events).toMatchObject([{
            quest: id, stage: 22, step: 'take-key with New York', evidence: { noProgress: retries, attempts: retries + 1 },
            reason: 'partner handoff stalled at the meeting point: take-key with New York'
        }]);
    }
});

test('parks a stalled handoff at the rendezvous without banking the trade items', async () => {
    const { engine, state, host } = fixture();
    const reports: Record<string, unknown>[] = [];
    host.reportQuest = event => reports.push(event.evidence);
    host.partnerEvidence = () => ({ name: 'Kansas', matched: false });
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
    expect(reports[0].partner).toEqual({ name: 'Kansas', matched: false });
    expect(engine['recovery']).toBeNull();
    expect(engine['restartCounts'].size).toBe(0);
});

test.each([0, 1])("Plague City buys Wydin's chocolate before recovery with %i initially in stock", async count => {
    const { engine, state, host } = fixture();
    state.picked = new Set(['elena']);
    engine['bankKnown'] = true;
    host.automaticRecovery = () => true;
    const incidents: string[] = [];
    host.reportQuest = event => { incidents.push(`${event.step}: ${event.reason}`); };
    const bar = SHOP_DB.wydinstore.items.find(row => row.obj === 'chocolate_bar')!;
    const seen = { count, atMs: state.now };
    const pack = [995, 1508, 1927, 1925, 952, 1510, 231, 233].map((id, slot) => ({
        ...item(id, itemName(id), slot), count: id === 995 ? 1820 : 1
    }));
    const spies = [
        spyOn(Quests, 'journal').mockResolvedValue(['Bravek might give me clearance if I make his hangover cure.']),
        spyOn(Game, 'tile').mockReturnValue(new Tile(3012, 3204)),
        spyOn(WalkOut, 'bankRoute').mockResolvedValue('routable'),
        spyOn(Inventory, 'items').mockImplementation(() => pack.map(slot => new InvItem(slot))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Shop, 'open').mockImplementation(async npc => npc === 'Wydin'),
        spyOn(Shop, 'isOpen').mockReturnValue(true),
        spyOn(Shop, 'close').mockImplementation(async () => { state.now += 800; }),
        spyOn(reader, 'shopInv').mockImplementation(() => [
            { ...item(1973, bar.name, 7), count: expectedStock(bar, seen, state.now), ops: ['Buy 1'], comId: 3900 }
        ]),
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async (ready, limit) => {
            for (let i = 0; i < limit && !ready(); i++) state.now += TICK_MS;
            return ready();
        }),
        spyOn(Input, 'invButton').mockImplementation(id => {
            pack.push(item(id, bar.name, pack.length));
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    for (let i = 0; i < 12 && !Inventory.contains(1973) && !incidents.length; i++) await engine.execute();
    expect(incidents).toEqual([]);
    expect(Inventory.count(1973)).toBe(1);
    expect(state.now - seen.atMs).toBe((count ? 0 : bar.restockTicks * TICK_MS) + 800);
    expect(engine['traces'].get('elena')).toMatchObject([{ step: 'buy 1× Chocolate bar from Wydin', ok: true }]);
});

function partnerFixture(id: string, tile: Tile) {
    const { engine, state, host } = fixture();
    state.picked = new Set([id]);
    engine['bankKnown'] = true;
    state.now = 1_000_000;
    host.automaticRecovery = () => true;
    host.waitingForPartner = () => false;
    const active = Scheduler.active;
    restores.push(() => {
        Scheduler.active = active;
        Supervisor.resetProgress();
    });
    const spies = [
        spyOn(performance, 'now').mockImplementation(() => state.now),
        spyOn(RandomEvents, 'detect').mockReturnValue(null),
        spyOn(reader, 'worldTile').mockReturnValue(tile),
        spyOn(Game, 'tile').mockReturnValue(tile),
        spyOn(reader, 'players').mockReturnValue([]),
        spyOn(reader, 'inventory').mockReturnValue([]),
        spyOn(Traversal, 'walkResilient').mockResolvedValue(true),
        spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { state.now += ticks * 600; })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    const bot = new class extends AbstractBot { loop(): void {} }();
    const ctx = new ScriptContext();
    Scheduler.active = ctx;
    const restart = spyOn(StallGuard, 'requestRestart').mockImplementation(() => {});
    restores.push(() => restart.mockRestore());
    Supervisor.resetProgress();
    return { engine, state, host, ctx, bot, restart };
}

function heroPartnerFixture(tile: Tile) {
    const run = partnerFixture('hero', tile);
    const partner = HeroConfig.partner;
    restores.push(() => { HeroConfig.partner = partner; });
    HeroConfig.partner = 'rival';
    const spies = [
        spyOn(Quests, 'status').mockImplementation(name => name === heroquest.record.name ? 'inProgress' : 'complete'),
        spyOn(heroquest, 'readProgress').mockReturnValue({ stage: HERO_STAGE.PHOENIX_CHARLIE, flags: new Set<string>() }),
        spyOn(Equipment, 'items').mockReturnValue([
            new InvItem(item(HERO_ID.OAK_LONGBOW, 'Oak longbow', 3)),
            new InvItem({ ...item(HERO_ID.STEEL_ARROW, 'Steel arrow', 13), count: 150 })
        ])
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    return run;
}

function heroHelmFixture() {
    const fixture = heroPartnerFixture(new Tile(3194, 3359, 1));
    const { host, state } = fixture;
    const helm = SHOP_DB.championshop.items.find(row => row.obj === 'black_full_helm')!;
    const pack = [{ ...item(995, 'Coins', 0), count: 4240 }, item(1127, 'Rune platebody', 1), item(1079, 'Rune platelegs', 2)];
    const incidents: string[] = [];
    host.reportQuest = event => { incidents.push(event.reason); };
    const shop = { tick: 0, restock: helm.restockTicks, closure: Infinity, interrupt: Infinity };
    const open = spyOn(Shop, 'open').mockResolvedValue(true);
    const close = spyOn(Shop, 'close').mockImplementation(async () => { state.now += 600; });
    const spies = [
        open, close,
        spyOn(heroquest, 'readProgress').mockReturnValue({ stage: HERO_STAGE.BLACKARM_SPOKEN, flags: new Set<string>() }),
        spyOn(Equipment, 'items').mockReturnValue([
            new InvItem(item(1163, 'Rune full helm', 0)), new InvItem(item(1125, 'Black platebody', 4)), new InvItem(item(1077, 'Black platelegs', 7))
        ]),
        spyOn(Inventory, 'items').mockImplementation(() => pack.map(slot => new InvItem(slot))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Shop, 'isOpen').mockImplementation(() => shop.tick < shop.closure),
        spyOn(EventSignal, 'pending').mockImplementation(() => shop.tick >= shop.interrupt),
        spyOn(reader, 'shopInv').mockImplementation(() => [
            { ...item(1165, helm.name, 1), count: Number(shop.tick >= shop.restock), ops: ['Buy 1'], comId: 3900 }
        ]),
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async (ready, limit) => {
            for (let i = 0; i < limit && !ready(); i++) {
                shop.tick++;
                state.now += 600;
            }
            return ready();
        }),
        spyOn(Input, 'invButton').mockImplementation(id => {
            pack.push(item(id, helm.name, 3));
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    return { ...fixture, incidents, shop, open, close };
}

test('Hero buys the last disguise piece on restock before failed steps trigger recovery', async () => {
    const { engine, incidents, open, ctx, bot, restart, shop } = heroHelmFixture();
    await Supervisor.intercept(ctx, bot)?.run();
    for (let i = 0; i < 9 && !Inventory.contains(1165); i++) await engine.execute();
    await Supervisor.intercept(ctx, bot)?.run();
    expect(incidents).toEqual([]);
    expect(restart).not.toHaveBeenCalled();
    expect(shop.tick).toBe(shop.restock);
    expect(Inventory.count(1165)).toBe(1);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('Valaine');
});

test.each([0, 3])('Hero buys the helm as soon as it is available at tick %i', async tick => {
    const { engine, shop } = heroHelmFixture();
    shop.restock = tick;
    await engine.execute();
    expect(shop.tick).toBe(tick);
    expect(Inventory.count(1165)).toBe(1);
});

test.each(['closure', 'interrupt', 'timeout'] as const)('Hero stops waiting for Valaine on %s', async reason => {
    const { engine, shop, close } = heroHelmFixture();
    const limit = shop.restock;
    shop.restock = Infinity;
    if (reason !== 'timeout') shop[reason] = 4;
    await engine.execute();
    expect(shop.tick).toBe(reason === 'timeout' ? limit : 4);
    expect(close).toHaveBeenCalledTimes(1);
    expect(engine['traces'].get('hero')?.at(-1)).toMatchObject({ step: 'buy 1× Black full helm', ok: false });
});

test('Hero give-key credits the trip to Brimhaven once before parking an absent rival', async () => {
    let here = new Tile(2484, 3425);
    const { engine, state, host } = heroPartnerFixture(here);
    const reports: string[] = [];
    host.reportQuest = event => { reports.push(event.reason); };
    const pack = [item(1586, 'Miscellaneous key', 0), { ...item(995, 'Coins', 1), count: 200 }];
    const spies = [
        spyOn(heroquest, 'readProgress').mockReturnValue({ stage: HERO_STAGE.BLACKARM_PAPERS_GIVEN, flags: new Set<string>() }),
        spyOn(Equipment, 'items').mockReturnValue([]),
        spyOn(Inventory, 'items').mockReturnValue(pack.map(slot => new InvItem(slot))),
        spyOn(reader, 'inventory').mockReturnValue(pack),
        spyOn(Inventory, 'used').mockReturnValue(pack.length),
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            state.now += here.equals(dest) ? 699 : 189_624;
            here = Tile.from(dest);
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await engine.execute();
    state.now += 1_720;
    await engine.execute();
    expect(here).toEqual(HERO_TILE.RENDEZVOUS);
    const timeout = { step: 'give-key with rival', ok: false, tradeTimeout: expect.stringContaining('never in trade range') };
    expect(engine['traces'].get('hero')).toMatchObject([{ ...timeout, ms: 279_624 }, { ...timeout, ms: 90_699 }]);
    state.now += 1_721;
    await engine.execute();
    expect(reports).toEqual([]);
    expect(engine['traces'].get('hero')).toHaveLength(3);
    state.now += 120_000;
    await engine.execute();
    expect(reports).toEqual(['partner handoff stalled at the meeting point: give-key with rival']);
});

test.each(['absent', 'matched', 'disconnected', 'advancing'])('Hero give-key parks before the supervisor restarts (rival %s)', async status => {
    const { engine, state, host, ctx, bot, restart } = heroPartnerFixture(HERO_TILE.RENDEZVOUS);
    let matched = status !== 'absent';
    host.waitingForPartner = () => matched;
    const start = state.now;
    host.partnerProgressKey = () => {
        const stage = status === 'advancing' && state.now - start < 580_000 ? 3 : 4;
        return matched ? `rival:${stage}:false` : '';
    };
    let noProgress = 0;
    host.noteState = (_rows, _quest, _step, count) => { noProgress = count; };
    const key = item(HERO_ID.MISC_KEY, 'Miscellaneous key', 0);
    const spies = [
        spyOn(heroquest, 'readProgress').mockReturnValue({ stage: HERO_STAGE.BLACKARM_PAPERS_GIVEN, flags: new Set<string>() }),
        spyOn(Inventory, 'items').mockReturnValue([new InvItem(key)]),
        spyOn(reader, 'inventory').mockReturnValue([key]),
        spyOn(Inventory, 'used').mockReturnValue(1)
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    for (let i = 0; i < 15 && !engine['parked'].has('hero'); i++) {
        if (status === 'disconnected' && i === 4) {
            matched = false;
            spyOn(reader, 'players').mockReturnValueOnce([{
                name: 'rival', index: 7, tile: HERO_TILE.RENDEZVOUS, distance: 0, combatLevel: 70, inCombat: false, faceEntity: -1
            }]);
        }
        await Supervisor.intercept(ctx, bot)?.run();
        expect(restart.mock.calls, `noProgress=${noProgress}`).toEqual([]);
        await engine.execute();
    }
    await Supervisor.intercept(ctx, bot)?.run();
    expect(restart.mock.calls).toEqual([]);
    if (status === 'disconnected') expect(noProgress).toBe(3);
    const budget = status === 'absent' ? 300_000 : 600_000;
    expect(state.now - start).toBeGreaterThanOrEqual(budget + (status === 'advancing' ? 580_000 : 0));
    expect(engine['parkedReasons'].get('hero')).toEqual(['partner handoff stalled at the meeting point: give-key with rival']);
    expect(state.bankActions).toEqual([]);
});

test.each(['stalled', 'advancing'])('Hero take-key handles a timeout between a failed trade and the next loop (rival %s)', async status => {
    const { engine, state, host, ctx, bot, restart } = heroPartnerFixture(HERO_TILE.RENDEZVOUS);
    const deadline = state.now + 600_000;
    host.waitingForPartner = () => true;
    host.partnerProgressKey = () => status === 'advancing' && state.now >= deadline ? 'rival:11:true' : 'rival:11:false';
    const spies = [
        spyOn(reader, 'tradeOfferOpen').mockImplementation(() => state.now >= deadline - 50_000 && state.now < deadline - 3_600),
        spyOn(reader, 'tradePartner').mockReturnValue('rival'),
        spyOn(reader, 'tradeTheirOffer').mockReturnValue([]),
        spyOn(reader, 'tradeMyOffer').mockReturnValue([]),
        spyOn(Execution, 'delay').mockImplementation(async ms => { state.now += ms; }),
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async (ready, limit) => {
            for (let i = 0; i < limit && !ready(); i++) state.now += 600;
            return ready();
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    for (let i = 0; i < 6; i++) {
        expect(Supervisor.intercept(ctx, bot)).toBeNull();
        await engine.execute();
        state.now += 600;
    }
    expect(Supervisor.intercept(ctx, bot)).toBeNull();
    await engine.execute();
    state.now += 620;
    await Supervisor.intercept(ctx, bot)?.run();
    expect(restart.mock.calls).toEqual([]);
    expect(state.now).toBe(deadline + 620);
    if (status === 'advancing') {
        expect(engine['parked'].has('hero')).toBe(false);
        expect(engine['runningId']).toBe('hero');
    } else {
        expect(engine['parkedReasons'].get('hero')).toEqual(['partner handoff stalled at the meeting point: take-key with rival']);
    }
    expect(state.bankActions).toEqual([]);
});

test('Hero releases an absent named partner after the first full meeting timeout', async () => {
    const { engine, host } = heroPartnerFixture(HERO_TILE.RENDEZVOUS);
    const reports: string[] = [];
    host.reportQuest = event => reports.push(event.reason);
    host.seekPartner = id => id === 'hero';
    await engine.execute();
    expect(engine['traces'].get('hero')?.at(-1)?.tradeTimeout).toContain('never in trade range');
    expect(engine.seekingPartner('hero')).toBe(true);
    expect(reports).toEqual(['partner handoff stalled at the meeting point: take-key with rival']);
});

test('Hero take-key searches after one full meeting timeout even when the trip cost a ferry fare', async () => {
    let here = RG_TILE.ARDOUGNE_BANK;
    const { engine, host, state } = heroPartnerFixture(here);
    state.coins = 10_340;
    host.reportQuest = () => {};
    host.seekPartner = id => id === 'hero';
    const spies = [
        spyOn(Game, 'tile').mockImplementation(() => here),
        spyOn(reader, 'worldTile').mockImplementation(() => here),
        spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            if (!here.equals(dest)) {
                state.now += 68_448;
                state.coins -= 30;
                here = Tile.from(dest);
            }
            return true;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await execute(engine, 2);
    expect(engine['traces'].get('hero')).toMatchObject([
        { step: 'take-key with rival', ms: 158_448, tradeTimeout: expect.stringContaining('never in trade range') }
    ]);
    expect(engine.seekingPartner('hero')).toBe(true);
});

test('Hero take-key reports the stalled match before releasing it for a replacement', async () => {
    const { engine, host } = heroPartnerFixture(HERO_TILE.RENDEZVOUS);
    const rival = { name: 'rival', matched: true, stage: 11, hasKey: true, tile: { x: 2770, z: 3190, level: 0 } };
    const reports: Record<string, unknown>[] = [];
    let matched = true;
    host.waitingForPartner = () => matched;
    host.partnerEvidence = () => matched ? rival : { name: 'rival', matched: false, activeQuest: 'hero' };
    host.seekPartner = (id, stalled) => {
        if (id !== 'hero' || !stalled) return false;
        matched = false;
        return true;
    };
    host.reportQuest = event => reports.push(event.evidence);

    await execute(engine, 10);
    expect(engine.seekingPartner('hero')).toBe(true);
    expect(engine['traces'].get('hero')?.at(-1)?.tradeTimeout).toContain('never in trade range');
    expect(reports.map(report => report.partner)).toEqual([rival]);
});

test.each(['take-key', 'give-key'])('Hero %s stays available for a replacement after the named partner never arrives', async handoff => {
    const { engine, state, host } = heroPartnerFixture(HERO_TILE.RENDEZVOUS);
    const giving = handoff === 'give-key';
    const gang = giving ? 'blackarm' : 'phoenix';
    const stage = giving ? 11 : 4;
    if (giving) {
        const key = item(HERO_ID.MISC_KEY, 'Miscellaneous key', 0);
        const spies = [
            spyOn(heroquest, 'readProgress').mockReturnValue({ stage, flags: new Set<string>() }),
            spyOn(Inventory, 'items').mockReturnValue([new InvItem(key)]),
            spyOn(reader, 'inventory').mockReturnValue([key]),
            spyOn(Inventory, 'used').mockReturnValue(1)
        ];
        restores.push(...spies.map(spy => () => spy.mockRestore()));
    }
    const local = new PartnerCoordinator('local', { hero: HeroConfig.partner }, state.now);
    const replacement = new PartnerCoordinator('replacement', {}, state.now);
    const events: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    const world = { world: '1', available: true, tradeActive: false };
    host.reportQuest = event => { events.push(event); };
    host.seekPartner = (id, stalled) => id === 'hero' && local.seek(id, state.now, stalled);
    host.partnerInvited = id => id === 'hero' && local.invited(id, state.now);
    host.waitingForPartner = id => id === 'hero' && local.hasLivePartner(id, state.now);
    const refresh = (seeking: boolean) => {
        const message = local.update({
            ...world, name: 'Local', gang, activeQuest: state.running,
            quests: { hero: { stage, hasKey: giving, eligible: state.running === 'hero', seeking } }
        }, state.now);
        HeroConfig.partner = local.partner('hero');
        return message;
    };

    await engine.execute();
    refresh(false);
    await execute(engine, 20);
    expect(events.map(event => event.status)).toEqual(['open']);
    expect(events[0]).toMatchObject({ stage, step: `${handoff} with rival` });
    expect(engine['traces'].get('hero')?.at(-1)?.tradeTimeout).toContain('never in trade range');
    expect(engine.seekingPartner('hero')).toBe(true);
    expect(state.running).toBeNull();

    for (let i = 0; i < 3; i++) {
        replacement.receive(refresh(engine.seekingPartner('hero')), state.now);
        local.receive(replacement.update({
            ...world, name: 'Replacement', gang: giving ? 'phoenix' : 'blackarm', activeQuest: 'hero',
            quests: { hero: { stage: giving ? 4 : 11, eligible: true, hasKey: !giving } }
        }, state.now), state.now);
    }
    await engine.execute();
    expect(engine.seekingPartner('hero')).toBe(false);
    expect(engine['steps'].get('hero')).toBe(`${handoff} with Replacement`);
    expect(state.bankActions).toEqual([]);
});

test('Hero take-key reaches the park limit without a supervisor restart', async () => {
    const { engine, state, host, ctx, bot, restart } = heroPartnerFixture(HERO_TILE.RENDEZVOUS);
    const events: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => { events.push(event); };
    for (let i = 0; i < 20 && !engine['blocked'].has('hero'); i++) {
        await Supervisor.intercept(ctx, bot)?.run();
        expect(restart.mock.calls).toEqual([]);
        const parks = engine['parkCounts'].get('hero');
        const lastProgress = ctx.lastReportedProgressAt;
        await engine.execute();
        if (engine['parkCounts'].get('hero') === parks) expect(ctx.lastReportedProgressAt).toBe(lastProgress);
    }
    expect(engine['blocked'].get('hero')).toContain('partner handoff stalled at the meeting point: take-key with rival');
    expect(state.bankActions).toEqual([]);
    host.partnerInvited = id => id === 'hero';
    await engine.execute();
    expect(engine['runningId']).toBe('hero');
    expect(engine['blocked'].has('hero')).toBe(false);
    expect(engine['parkCounts'].has('hero')).toBe(false);
    expect(events.map(event => event.status)).toEqual(['open', 'blocked']);
    const advanced = spyOn(heroquest, 'readProgress').mockReturnValue({ stage: HERO_STAGE.PHOENIX_KILLED_GRIP, flags: new Set<string>() });
    restores.push(() => advanced.mockRestore());
    await engine.execute();
    expect(events[2]).toMatchObject({ status: 'recovered', occurrence: events[1].occurrence });
});

test('Hero waits at the slit with a spare key until a rival can lure Grip', async () => {
    const { engine, host } = heroPartnerFixture(HERO_TILE.ARROW_SLIT);
    HeroConfig.partner = '';
    engine['lastBankIdCounts'].set(HERO_ID.CANDLESTICK, 1);
    const incidents: string[] = [];
    host.reportQuest = event => { incidents.push(event.reason); };
    const grip = {
        index: 7, id: HERO_NPC.GRIP, name: 'Grip', level: 26, size: 1, anim: -1, tile: HERO_TILE.GRIP, distance: 7,
        ops: ['Talk-to', 'Attack'], inCombat: false, health: 20, totalHealth: 20, faceEntity: -1
    };
    const ring = { id: HERO_ID.GRIP_KEYS, name: "Grips' keyring", count: 1, ops: ['Take'], tile: HERO_TILE.GRIP_LURE, distance: 3 };
    let dropped = false;
    const spies = [
        spyOn(Inventory, 'items').mockReturnValue([
            new InvItem(item(HERO_ID.MISC_KEY, 'Miscellaneous key', 0)),
            new InvItem({ ...item(HERO_ID.COINS, 'Coins', 1), count: 9790 })
        ]),
        spyOn(reader, 'npcs').mockReturnValue([grip]),
        spyOn(reader, 'groundItems').mockImplementation(() => dropped ? [ring] : []),
        spyOn(Input, 'interactNpc').mockImplementation((index, op) => {
            dropped = index === grip.index && op === 2 && grip.tile === HERO_TILE.GRIP_LURE;
            return dropped;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));

    await execute(engine, 3);
    expect(incidents).toEqual([]);
    expect(engine['steps'].get('hero')).toContain('partner');

    HeroConfig.partner = 'rival';
    grip.tile = HERO_TILE.GRIP_LURE;
    grip.distance = 3;
    await engine.execute();
    expect(engine['traces'].get('hero')?.at(-1)).toMatchObject({ step: 'shoot Grip through the arrow slit', ok: true });
});

test.each([0, 1, 2])('Hero recovers a stalled Grip lure without a supervisor restart (empty refreshes: %i)', async emptyReads => {
    const { engine, state, host, ctx, bot, restart } = heroPartnerFixture(HERO_TILE.ARROW_SLIT);
    let noProgress = 0;
    host.noteState = (_rows, _quest, _step, count) => { noProgress = count; };
    let refreshes = 0;
    const spies = [
        spyOn(Game, 'myName').mockReturnValue('archer'),
        spyOn(heroquest, 'readProgress').mockImplementation(readHeroQuestProgress),
        spyOn(Inventory, 'items').mockReturnValue([new InvItem(item(HERO_ID.MISC_KEY, 'Miscellaneous key', 0))]),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(reader, 'groundItems').mockReturnValue([]),
        spyOn(Quests, 'journal').mockImplementation(async () => {
            if (engine['recovery']?.mode === 'refresh' && ++refreshes <= emptyReads) return [];
            return ['Maybe another player can help me get through this door?'];
        })
    ];
    restores.push(resetHeroQuestProgress, ...spies.map(spy => () => spy.mockRestore()));
    const start = state.now;
    for (let i = 0; i < 10; i++) {
        await Supervisor.intercept(ctx, bot)?.run();
        expect(restart.mock.calls, `noProgress=${noProgress}`).toEqual([]);
        const refreshing = engine['recovery']?.mode === 'refresh';
        const lastProgress = ctx.lastReportedProgressAt;
        await engine.execute();
        if (!refreshing || refreshes <= emptyReads) expect(ctx.lastReportedProgressAt).toBe(lastProgress);
        if (engine['recovery']?.mode === 'bank') break;
    }
    expect(state.now - start).toBeGreaterThanOrEqual(720_000);
    expect(engine.coordinationProgress().get('hero')?.stage).toBe(4);
    expect(noProgress).toBe(1);
    expect(engine['restartCounts'].get('hero')).toBe(2);
    expect(engine['steps'].get('hero')).toBe('shoot Grip through the arrow slit');
    expect(engine['recovery']?.mode).toBe('bank');
});

test('an unreadable Hero journal cannot keep recovery open or report progress', async () => {
    const { engine, ctx } = heroPartnerFixture(HERO_TILE.ARROW_SLIT);
    const journal = spyOn(Quests, 'journal').mockResolvedValue([]);
    restores.push(() => journal.mockRestore());
    engine['beginRecovery']('hero', 'stalled lure');
    await execute(engine, 3);
    expect(engine['recovery']).toBeNull();
    expect(ctx.lastReportedProgressAt).toBe(0);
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
test('an unmatched Arrav bot stays discoverable after the queue drains and resumes on an invitation', async () => {
    const id = 'blackarmgang';
    const { engine, state, host } = partnerFixture(id, new Tile(3253, 3420));
    const config = { ...ArravConfig };
    restores.push(() => { Object.assign(ArravConfig, config); resetGangCache(); });
    ArravConfig.gang = 'blackarm';
    ArravConfig.partner = '';
    resetGangCache();
    const journal = spyOn(Quests, 'journal').mockResolvedValue(['Stealing two Phoenix crossbows']);
    restores.push(() => journal.mockRestore());
    let invited = false;
    let finished = 0;
    const reports: string[] = [];
    host.reportQuest = event => reports.push(event.reason);
    host.seekPartner = quest => quest === id;
    host.partnerInvited = quest => quest === id && invited;
    host.finish = () => { finished++; };
    await execute(engine, 60);
    expect(finished).toBe(0);
    expect(state.running).toBeNull();
    expect(engine.seekingPartner(id)).toBe(true);
    expect(state.rows[0].status).toBe('PARKED');
    expect(state.bankActions).toEqual([]);
    expect(reports).toEqual([]);
    state.now += 600_000;
    await execute(engine, 2);
    expect(reports).toEqual(['waiting: needs a Phoenix weapon-store key from a partner']);
    invited = true;
    await engine.execute();
    expect(state.running).toBe(id);
    expect(engine.seekingPartner(id)).toBe(false);
});

test('a delayed Hero partner report keeps the gear and location from the wait', async () => {
    const { engine, state, host } = heroPartnerFixture(HERO_TILE.RENDEZVOUS);
    HeroConfig.partner = '';
    host.seekPartner = id => id === 'hero';
    const reports: Parameters<NonNullable<QuestHost['reportQuest']>>[0][] = [];
    host.reportQuest = event => reports.push(event);
    await execute(engine, 20);
    expect(engine.seekingPartner('hero')).toBe(true);
    expect(reports).toHaveLength(0);

    const tile = spyOn(Game, 'tile').mockReturnValue(new Tile(2612, 3092));
    const gear = spyOn(Equipment, 'items').mockReturnValue([new InvItem(item(1121, 'Mithril platebody', 4))]);
    restores.push(() => tile.mockRestore(), () => gear.mockRestore());
    state.now += 600_000;
    await execute(engine, 2);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
        quest: 'hero', stage: 4,
        evidence: { tile: { x: 2793, z: 3180, level: 0 }, equipment: [[845, 1], [886, 150]] }
    });
});

test('a stalled handoff yields to other work and a later invitation resumes it without a bank reset', async () => {
    const id = 'blackarmgang';
    const { engine, state, host } = partnerFixture(id, new Tile(3253, 3420));
    const config = { ...ArravConfig };
    restores.push(() => { Object.assign(ArravConfig, config); resetGangCache(); });
    ArravConfig.gang = 'blackarm';
    ArravConfig.partner = 'Alaska';
    resetGangCache();
    const journal = spyOn(Quests, 'journal').mockResolvedValue(['Stealing two Phoenix crossbows']);
    restores.push(() => journal.mockRestore());
    host.seekPartner = quest => quest === id;
    host.partnerInvited = () => false;
    await execute(engine, 4);
    state.picked.add('doric');
    await engine.execute();
    expect(state.running).toBe('doric');
    expect(engine.seekingPartner(id)).toBe(true);
    expect(engine['recovery']).toBeNull();
    host.partnerInvited = quest => quest === id;
    engine['runningId'] = null;
    await engine.execute();
    expect(state.running).toBe(id);
});

test('Skip removes an unmatched quest from standby without restarting it', async () => {
    const id = 'blackarmgang';
    const { engine, state, host } = partnerFixture(id, new Tile(3253, 3420));
    state.skip = true;
    engine['awaitingInvitation'].set(id, null);
    engine['parked'].add(id);
    let finished = false;
    host.finish = () => { finished = true; };
    await engine.execute();
    expect(finished).toBe(true);
    expect(engine.seekingPartner(id)).toBe(false);
    expect(state.rows[0]).toMatchObject({ status: 'BLOCKED', reasons: ['skipped by user this session'] });
});

test('a stranded Hero sniper searches from the slit without a bank reset or queue exit', async () => {
    const { engine, host, state } = heroPartnerFixture(HERO_TILE.ARROW_SLIT);
    let finished = false;
    host.seekPartner = id => id === 'hero';
    host.finish = () => { finished = true; };
    const spies = [
        spyOn(Inventory, 'items').mockReturnValue([new InvItem(item(HERO_ID.MISC_KEY, 'Miscellaneous key', 0))]),
        spyOn(reader, 'npcs').mockReturnValue([]),
        spyOn(reader, 'groundItems').mockReturnValue([])
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    await engine.execute();
    state.now += 300_001;
    await execute(engine, 3);
    expect(engine.seekingPartner('hero')).toBe(true);
    expect(engine['recovery']).toBeNull();
    expect(finished).toBe(false);
    expect(state.bankActions).toEqual([]);
});

test('a live partner with ten minutes of unchanged progress can unlock a new search', async () => {
    const { engine, state, host } = heroPartnerFixture(HERO_TILE.RENDEZVOUS);
    host.waitingForPartner = () => true;
    host.partnerInvited = () => true;
    host.partnerProgressKey = () => 'stuck-at-11';
    host.seekPartner = (id, stalled) => id === 'hero' && stalled === true;
    const decide = spyOn(heroquest, 'decide').mockReturnValue({ kind: 'wait', reason: 'waiting on the key', cooperative: true });
    restores.push(() => decide.mockRestore());
    await engine.execute();
    state.now += 590_000;
    await engine.execute();
    expect(engine.seekingPartner('hero')).toBe(false);
    state.now += 11_000;
    await engine.execute();
    expect(engine.seekingPartner('hero')).toBe(true);
    expect(engine['recovery']).toBeNull();
});

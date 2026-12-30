import { afterEach, beforeEach, expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { restUntil, takeRest } from '#/bot/api/ai/quests/engine/rest.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const MINUTE = 60_000;
const restores: (() => void)[] = [];
let now: number;
let step: () => Promise<boolean>;
let logs: string[];

beforeEach(() => {
    now = 100_000;
    logs = [];
    takeRest();
    restores.push(
        stubProps(Date, { now: () => now }),
        stubProps(Execution, {
            delayTicks: async () => {},
            delayUntil: async (cond: () => boolean, ms = 6000) => {
                for (const end = now + ms; now < end && !cond();) now += 1000;
                return cond();
            }
        }),
        stubProps(Game, { inCombat: () => false, tile: () => ({ x: 3285, z: 3034, level: 0 }) }),
        stubProps(Skills, { xp: () => 0, level: () => 99, effective: () => 99 }),
        stubProps(EventSignal, { pending: () => false }),
        stubProps(reader, { modals: () => ({ main: -1, side: -1, chat: -1 }) }),
        stubProps(Bank, { isOpen: () => false }),
        stubProps(GameMessages, { recent: () => [] }),
        stubProps(Equipment, { items: () => [] }),
        stubProps(Inventory, { used: () => 0, free: () => 28, items: () => [] }),
        stubProps(Quests, { status: () => 'inProgress', points: () => 100, journal: async () => [] }),
        stubProps(runemysteries, { readStage: undefined, decide: () => ({ kind: 'custom', name: 'climb the rock', run: () => step() }) })
    );
});

afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

function engine(): QuestEngine {
    const host: QuestHost = {
        log: message => { logs.push(message); }, verbose: () => false, foodItem: () => null,
        pickedIds: () => new Set(['runemysteries']),
        skipPending: () => false, consumeSkip: () => false, consumeDeath: () => false,
        noteState: () => {}, finish: () => {}, automaticRecovery: () => true
    };
    const made = new QuestEngine(host);
    for (const set of ['provisioned', 'deposited', 'freshened'] as const) made[set].add('runemysteries');
    return made;
}

const recovered = (): boolean => logs.some(line => line.includes('five minutes without'));

test('a rest of eight minutes is not taken for a quest that stopped', async () => {
    const run = engine();
    step = () => restUntil(() => false, 8 * MINUTE).then(() => true);
    await run.execute();
    await run.execute();
    expect(now).toBe(100_000 + 16 * MINUTE);
    expect(recovered()).toBe(false);
});

test('the same time without a rest still starts recovery', async () => {
    const run = engine();
    step = async () => { now += 8 * MINUTE; return true; };
    await run.execute();
    await run.execute();
    expect(recovered()).toBe(true);
});

test('time that passes beside a rest keeps counting', async () => {
    const run = engine();
    step = async () => { now += 6 * MINUTE; return restUntil(() => false, 8 * MINUTE).then(() => true); };
    await run.execute();
    await run.execute();
    expect(recovered()).toBe(true);
});

test('a rest ends with its condition and is handed over once', async () => {
    const wake = now + 90_000;
    expect(await restUntil(() => now >= wake, 8 * MINUTE)).toBe(true);
    expect(takeRest()).toBe(90_000);
    expect(takeRest()).toBe(0);
});

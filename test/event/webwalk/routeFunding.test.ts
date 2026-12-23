import { existsSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { gunzipSync } from 'fflate';
import { reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { LUTHAS } from '#/bot/api/ai/quests/defs/piratestreasure/areas.js';
import * as primitives from '#/bot/api/ai/quests/exec/primitives.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { PathFinder, type Waypoint } from '#/bot/event/webwalk/PathFinder.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import * as liveState from '#/bot/event/webwalk/worldStateLive.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import AccountLeveler from '#/bot/scripts/AccountLeveler/AccountLeveler.js';
import { gameSupplyPort } from '#/bot/scripts/AccountLeveler/supplies.js';

const draynor = { x: 3093, z: 3243, level: 0 };
const ardougne = { x: 2655, z: 3283, level: 0 };

let here: WorldTile;
let coins: number;
let withdrawn: number;
let crossings: number;
let bankOpens: boolean;
let withdrawalLands: boolean;
let bankOpen: boolean;
const packExists = existsSync('out/collision.lcnav.gz');
const finder = packExists ? new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz'))) : null;
if (finder) loadDefaultNavEdges(finder);

beforeEach(() => {
    here = { ...draynor };
    coins = 30;
    withdrawn = 0;
    crossings = 0;
    bankOpens = true;
    withdrawalLands = true;
    bankOpen = false;
    spyOn(reader, 'worldTile').mockImplementation(() => here);
    spyOn(reader, 'combatLevel').mockReturnValue(3);
    spyOn(liveState, 'snapshotWorldStateData').mockImplementation(() => ({
        ...emptyWorldStateData(), skills: { agility: 1, magic: 1 }, items: { Coins: coins }, canSlashWeb: false
    }));
    spyOn(Inventory, 'count').mockImplementation(name => name === 'Coins' ? coins : 0);
    spyOn(Skills, 'level').mockReturnValue(1);
    spyOn(Quests, 'status').mockReturnValue('notStarted');
    spyOn(Navigator, 'findPath').mockImplementation(async (from, to, opts) => finder!.findPath(from, to, {
        ...opts, state: opts?.state ?? liveState.snapshotWorldStateData(),
        avoidDoors: new Set(opts?.avoidDoors?.map(t => `${t.x}|${t.z}`))
    }));
    spyOn(Execution, 'delayUntil').mockImplementation(async predicate => { await Promise.resolve(); return predicate(); });
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Bank, 'isOpen').mockImplementation(() => bankOpen);
    spyOn(Banking, 'open').mockImplementation(async () => { bankOpen = bankOpens; return bankOpen; });
    spyOn(Bank, 'withdrawX').mockImplementation(async (name, amount) => {
        if (name !== 'Coins' || !withdrawalLands) return false;
        withdrawn += amount;
        coins += amount;
        return true;
    });
    spyOn(Bank, 'close').mockImplementation(async () => { bankOpen = false; return true; });
    spyOn(Object.getPrototypeOf(WalkExecutor), 'followPath').mockImplementation(async (tiles: Waypoint[], dest: WorldTile) => {
        for (const tile of tiles) {
            const ship = tile.transport?.kind === 'ship';
            const fare = ship ? 30 : tile.transport?.locId === 2882 ? 10 : 0;
            if (coins < fare) return 'failed';
            coins -= fare;
            if (ship) crossings++;
            here = tile;
        }
        here = dest;
        return 'arrived';
    });
});

afterEach(() => mock.restore());

describe.skipIf(!packExists)('route funding with the real navigation pack', () => {
    test('funds the Seers bank to Draynor trip for a law crafter carrying only its talisman', async () => {
        here = { x: 2721, z: 3493, level: 0 };
        coins = 0;
        let balance = 100_000_000;
        spyOn(Bank, 'withdrawX').mockImplementation(async (item, count) => {
            if (!bankOpen || item !== 'Coins' || count > balance) return false;
            balance -= count;
            coins += count;
            withdrawn += count;
            return true;
        });
        expect(await WalkExecutor.walkTo(draynor, { avoidZones: ['white-wolf-mountain'], useTeleportCatalog: false })).toBe(true);
        expect(balance).toBe(99_999_940);
        expect(withdrawn).toBe(60);
        expect(crossings).toBe(2);
        expect(here).toEqual(draynor);
    });

    test('withdraws the first fare when every route to Karamja requires coins', async () => {
        here = { x: 2615, z: 3332, level: 0 };
        coins = 0;
        const trufitus = { x: 2809, z: 3086, level: 0 };
        expect(await WalkExecutor.walkTo(trufitus, { useTeleportCatalog: false })).toBe(true);
        expect(withdrawn).toBe(30);
        expect(crossings).toBe(1);
        expect(here).toEqual(trufitus);
    });

    test('a timeout after funding the route does not retain the missing fare diagnostic', async () => {
        coins = 0;
        spyOn(Object.getPrototypeOf(WalkExecutor), 'followPath').mockImplementation(async () => {
            here = { x: 2850, z: 3170, level: 0 };
            coins -= 30;
            return 'failed';
        });
        expect(await WalkExecutor.walkTo(ardougne, { useTeleportCatalog: false, avoidZones: ['white-wolf-mountain'] })).toBe(false);
        expect(withdrawn).toBe(60);
        expect(coins).toBe(30);
        expect(WalkExecutor.lastOutcome).toBe('failed');
        expect(WalkExecutor.lastMissingGateItems).toEqual([]);
    });

    test('keeps the missing fare diagnostic when the first withdrawal fails', async () => {
        here = { x: 2615, z: 3332, level: 0 };
        coins = 0;
        withdrawalLands = false;
        expect(await WalkExecutor.walkTo({ x: 2809, z: 3086, level: 0 }, { useTeleportCatalog: false })).toBe(false);
        expect(Banking.open).toHaveBeenCalledTimes(1);
        expect(crossings).toBe(0);
        expect(WalkExecutor.lastMissingGateItems).toEqual([{ name: 'Coins', count: 30 }]);
    });

    test('does not invent a bank route when stranded on Karamja without a fare', async () => {
        here = { x: 2809, z: 3086, level: 0 };
        coins = 0;
        expect(await WalkExecutor.walkTo(ardougne, { useTeleportCatalog: false })).toBe(false);
        expect(Banking.open).not.toHaveBeenCalled();
        expect(crossings).toBe(0);
    });

    test.each([
        { x: 2784, z: 3211, level: 0 },
        { x: 2785, z: 3210, level: 0 }
    ])('AccountLeveler resumes the Yanille giants trip after a timeout at ($x,$z) walking to Luthas', async tile => {
        const camp = { x: 2547, z: 3146, level: 0 };
        here = { x: 2772, z: 3234, level: 0 };
        coins = 0;
        spyOn(Inventory, 'countById').mockImplementation(id => id === 995 ? coins : 0);
        spyOn(Inventory, 'isFull').mockReturnValue(false);
        spyOn(Object.getPrototypeOf(WalkExecutor), 'followPath').mockImplementationOnce(async (tiles: Waypoint[], dest: WorldTile) => {
            expect(dest).toEqual(LUTHAS.anchor);
            here = tile;
            expect(tiles).toContainEqual(here);
            return 'failed';
        });
        const talk = spyOn(primitives, 'talkStrict').mockImplementation(async () => {
            expect(here).toEqual(LUTHAS.anchor);
            coins += 30;
            return true;
        });

        const leveler = new AccountLeveler();
        const plan = {
            id: 'yanille-giants', label: 'Giant at yanille giants', objective: 'herblore',
            script: 'AutoFighter', combat: true, travel: camp, settings: {}, needs: []
        };
        const start = spyOn(leveler['activity'], 'start').mockResolvedValue(undefined);
        spyOn(leveler, 'log').mockImplementation(() => {});
        await leveler['travelAndTrain'](plan, { name: plan.script, description: '', create: () => leveler });
        expect(start).toHaveBeenCalledTimes(1);
        expect(talk).toHaveBeenCalledTimes(1);
        expect(crossings).toBe(1);
        expect(coins).toBe(0);
        expect(here).toEqual(camp);
    });

    test('opens Ardougne East after timing out near Luthas while earning the fare', async () => {
        here = { x: 2788, z: 3209, level: 0 };
        coins = 0;
        spyOn(Banking, 'open').mockRestore();
        spyOn(Inventory, 'countById').mockImplementation(id => id === 995 ? coins : 0);
        spyOn(Inventory, 'isFull').mockReturnValue(false);
        spyOn(Object.getPrototypeOf(WalkExecutor), 'followPath').mockImplementationOnce(async (tiles: Waypoint[], dest: WorldTile) => {
            expect(dest).toEqual(LUTHAS.anchor);
            here = { x: 2937, z: 3150, level: 0 };
            expect(tiles).toContainEqual(here);
            return 'failed';
        });
        spyOn(primitives, 'talkStrict').mockImplementation(async () => {
            expect(here).toEqual(LUTHAS.anchor);
            coins += 30;
            return true;
        });
        spyOn(Bank, 'openNearestAccess').mockImplementation(async () => {
            expect(here).toEqual(ardougne);
            bankOpen = true;
            return bankOpen;
        });
        spyOn(Bank, 'waitReady').mockImplementation(async () => bankOpen);
        spyOn(Bank, 'setNoteMode').mockResolvedValue(undefined);

        expect(await gameSupplyPort(() => {}).bank()).toBe(true);
        expect(crossings).toBe(1);
        expect(coins).toBe(0);
        expect(bankOpen).toBe(true);
    });

    test('funds both ship fares before leaving Draynor with one fare held', async () => {
        expect(await WalkExecutor.walkTo(ardougne, { useTeleportCatalog: false })).toBe(true);
        expect(withdrawn).toBe(30);
        expect(crossings).toBe(2);
        expect(here).toEqual(ardougne);
    });

    test('does not board the first ship when the missing fare cannot be withdrawn', async () => {
        withdrawalLands = false;
        expect(await WalkExecutor.walkTo(ardougne, { useTeleportCatalog: false })).toBe(false);
        expect(crossings).toBe(0);
        expect(here).toEqual(draynor);
        expect(WalkExecutor.lastMissingGateItems).toEqual([{ name: 'Coins', count: 30 }]);
    });

    test('checks the inventory after a partially successful withdrawal', async () => {
        spyOn(Bank, 'withdrawX').mockImplementation(async () => { coins += 20; return true; });
        expect(await WalkExecutor.walkTo(ardougne, { useTeleportCatalog: false })).toBe(false);
        expect(crossings).toBe(0);
        expect(here).toEqual(draynor);
        expect(WalkExecutor.lastMissingGateItems).toEqual([{ name: 'Coins', count: 10 }]);
    });

    test('does not board the first ship when the bank cannot open', async () => {
        bankOpens = false;
        expect(await WalkExecutor.walkTo(ardougne, { useTeleportCatalog: false })).toBe(false);
        expect(crossings).toBe(0);
        expect(here).toEqual(draynor);
    });

    test('funds the bank-origin route after paying the toll to reach the bank', async () => {
        here = { x: 3267, z: 3227, level: 0 };
        expect(await WalkExecutor.walkTo(ardougne, { useTeleportCatalog: false })).toBe(true);
        expect(withdrawn).toBe(50);
        expect(crossings).toBe(2);
        expect(coins).toBe(0);
        expect(here).toEqual(ardougne);
    });

    test('keeps an already funded route', async () => {
        coins = 60;
        expect(await WalkExecutor.walkTo(ardougne, { useTeleportCatalog: false })).toBe(true);
        expect(withdrawn).toBe(0);
        expect(crossings).toBe(2);
    });
});

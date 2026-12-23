import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Input } from '#/bot/input/Input.js';
import { Game } from '#/bot/api/game/Game.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { chainFrom } from '#/bot/api/ai/quests/defs/upass/cross.js';
import { OUT_OF_CAGES, takeNextCrossing } from '#/bot/api/ai/quests/defs/upass/railings.js';
import { UP_STAGE } from '#/bot/api/ai/quests/defs/upass/journal.js';
import { climbUnicornTunnel } from '#/bot/api/ai/quests/defs/regicide/pass.js';
import * as pass from '#/bot/api/ai/quests/defs/upass/pass.js';
import * as cross from '#/bot/api/ai/quests/defs/upass/cross.js';
import Tile from '#/bot/geometry/Tile.js';
import { stubProps } from '../../../lib/stubSingletons.js';

let restoreOutcome: (() => void) | undefined;
afterEach(() => { restoreOutcome?.(); restoreOutcome = undefined; mock.restore(); GameMessages.reset(); });

test.each(['9422597', '94d2593', '954259f', '96025a0', '96625a2'])('Regicide reaches the unicorn tunnel from %s', from => {
    const steps = [];
    const visited = new Set<string>();
    while (from !== '9402589') {
        expect(visited.has(from)).toBe(false);
        visited.add(from);
        const edge = chainFrom(from, '9402589', UP_STAGE.COMPLETE);
        expect(edge).not.toBeNull();
        if (!edge) return;
        steps.push(edge);
        from = edge.to;
    }
    expect(steps.at(-1)).toMatchObject({
        loc: 3237, at: new Tile(2417, 9605), stand: new Tile(2419, 9605), lands: new Tile(2387, 9605)
    });
});

test('the early pipe still reaches the loose railings before the unicorn dies', () => {
    expect(chainFrom('9642594', '9592589', UP_STAGE.ENTERED_SECOND_AREA)).toMatchObject({
        loc: 3237, lands: new Tile(2412, 9605)
    });
    expect(chainFrom('9642594', '9402589', UP_STAGE.ENTERED_SECOND_AREA)).toBeNull();
    expect(chainFrom('9642594', '9402589', UP_STAGE.KILLED_UNICORN)?.lands).toEqual(new Tile(2387, 9605));
});

test('Regicide requests the completed Underground Pass route', async () => {
    const walk = spyOn(pass, 'travelTo').mockResolvedValue(false);
    expect(await climbUnicornTunnel(() => {})).toBe(false);
    expect(walk).toHaveBeenCalledWith(new Tile(2376, 9610), 1, expect.any(Function), UP_STAGE.COMPLETE);
});

function setupLedge() {
    const ledge = OUT_OF_CAGES[2]!;
    spyOn(Reachability, 'canReach').mockImplementation(to => ledge.stand.equals(to));
    spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - 2368, lz: z - 9600 }));
    spyOn(reader, 'locs').mockReturnValue([{
        id: ledge.loc, typecode: ledge.loc << 14, name: 'Ledge', ops: ['Cross'], tile: ledge.at, distance: 1
    }]);
}

test.each(['regen', 'food', 'timeout', 'interrupt'])('a ledge retry must survive another 5 HP fall (%s)', async outcome => {
    setupLedge();
    let hp = outcome === 'timeout' || outcome === 'interrupt' ? 5 : 3;
    let interrupted = false;
    const attempts: number[] = [];
    spyOn(Game, 'tile').mockReturnValue(new Tile(2375, 9644));
    spyOn(Skills, 'level').mockReturnValue(50);
    spyOn(Skills, 'effective').mockImplementation(() => hp);
    spyOn(EventSignal, 'pending').mockImplementation(() => interrupted);
    spyOn(Sustain, 'run').mockImplementation(async () => {
        if (outcome === 'food') hp += 12;
    });
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => {
        if (!ready() && !attempts.length) {
            if (outcome === 'regen' || outcome === 'interrupt') hp++;
            if (outcome === 'interrupt') interrupted = true;
        }
        return ready();
    });
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Navigator, 'findPath').mockResolvedValue({ ok: false, reason: 'unreachable', expanded: 0 });
    spyOn(Input, 'interactLoc').mockImplementation(() => {
        attempts.push(hp);
        hp = Math.max(0, hp - 5);
        GameMessages.record('You fall in to the rat pit.');
        return true;
    });

    expect(await takeNextCrossing(() => {})).toBe(false);
    expect(hp).toBeGreaterThan(0);
    expect(attempts).toEqual(outcome === 'regen' ? [6] : outcome === 'food' ? [15] : []);
});

test.each([false, true])('waits for the ledge to finish, with a failed roll: %s', failed => {
    setupLedge();
    spyOn(Skills, 'effective').mockReturnValue(6);
    const ledge = OUT_OF_CAGES[2]!;
    let tile = ledge.stand;
    let elapsed = 0;
    let sent = false;
    const advance = (ms: number) => {
        elapsed += ms;
        if (!sent) return;
        tile = elapsed >= 20_000 ? failed ? new Tile(2373, 9642) : ledge.lands : new Tile(2374, 9640);
        if (failed && elapsed >= 20_000) GameMessages.record('You fall in to the rat pit.');
    };
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(Navigator, 'findPath').mockImplementation(async (_from, to) => tile.equals(to)
        ? { ok: true, waypoints: [to], cost: 0, expanded: 0, hops: [] }
        : { ok: false, reason: 'unreachable', expanded: 0 });
    spyOn(Input, 'interactLoc').mockImplementation(() => {
        sent = true;
        GameMessages.record('You put your foot on the ledge and try to edge across...');
        return true;
    });
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { advance(ticks * 600); });
    spyOn(Execution, 'delayUntil').mockImplementation(async (condition, timeout = 6000) => {
        for (let waited = 0; waited < timeout && !condition(); waited += 100) advance(100);
        return condition();
    });
    return takeNextCrossing(() => {}, [ledge]).then(result => {
        expect(elapsed).toBeGreaterThanOrEqual(20_000);
        expect(result).toBe(!failed);
    });
});

test('movement from the previous action cannot count as crossing an unreachable pipe', async () => {
    let tile = new Tile(2407, 9632);
    const logs: string[] = [];
    spyOn(Game, 'tile').mockImplementation(() => tile);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    restoreOutcome = stubProps(WalkExecutor, { lastOutcome: 'failed' });
    spyOn(cross, 'crossOnce').mockResolvedValue('nowhere');
    spyOn(Navigator, 'findPath').mockResolvedValue({ ok: false, reason: 'unreachable', expanded: 0 });
    spyOn(Traversal, 'walkResilient').mockResolvedValue(false);
    spyOn(Inventory, 'items').mockReturnValue([]);
    spyOn(Reachability, 'canReach').mockReturnValue(false);
    spyOn(Reachability, 'probeable').mockReturnValue(true);
    spyOn(Reachability, 'walkable').mockReturnValue(true);
    spyOn(reader, 'locs').mockReturnValue([{
        id: 3237, typecode: 3237 << 14, name: 'Obstacle pipe', ops: ['Squeeze-through'], tile: new Tile(2388, 9605), distance: 27
    }]);
    const operate = spyOn(Input, 'interactLoc').mockReturnValue(false);
    spyOn(Execution, 'delayTicks').mockImplementation(async () => { tile = new Tile(2406, 9635); });
    spyOn(Execution, 'delayUntil').mockImplementation(async condition => condition());
    expect(await pass.travelTo(new Tile(2376, 9610), 1, line => logs.push(line))).toBe(false);
    expect(operate).not.toHaveBeenCalled();
    expect(logs.some(line => line.includes('— crossed,'))).toBe(false);
});

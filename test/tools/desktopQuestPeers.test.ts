import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { questPeers } from '../../desktop/quest-peers.cjs';
import { PartnerCoordinator, type PartnershipSnapshot } from '#/bot/scripts/AIOQuester/partnerships.js';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

function directory() {
    const dir = mkdtempSync(join(tmpdir(), 'wall-partners-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function snapshot(name: string, gang: 'phoenix' | 'blackarm'): PartnershipSnapshot {
    return { name, world: '10', gang, activeQuest: 'blackarmgang', available: true, tradeActive: false,
        quests: { blackarmgang: { eligible: true, stage: gang === 'phoenix' ? 9 : 22, hasKey: false } } };
}

test('separate WALL processes exchange reciprocal key requests and expire a crashed peer', () => {
    const dir = directory();
    const a = questPeers(dir), b = questPeers(dir), isolated = questPeers(directory());
    const phoenix = new PartnerCoordinator('a', { blackarmgang: 'jive0020' }, 0);
    const black = new PartnerCoordinator('b', { blackarmgang: 'New York' }, 0);
    const first = snapshot('New York', 'phoenix'), second = snapshot('jive0020', 'blackarm');
    for (let now = 1000; now <= 6000; now += 1000) {
        for (const { message, seen } of a.exchange(phoenix.update(first, now), now)) phoenix.receive(message, seen);
        for (const { message, seen } of b.exchange(black.update(second, now), now)) black.receive(message, seen);
    }
    expect(phoenix.peer('blackarmgang', 6000)?.quests.blackarmgang).toMatchObject({ stage: 22, hasKey: false });
    expect(black.peer('blackarmgang', 6000)?.name).toBe('New York');
    expect(isolated.exchange(null, 6000)).toEqual([]);
    expect(a.exchange(null, 22000)).toEqual([]);
    a.close();
    b.close();
    expect(readdirSync(dir)).toEqual([]);
});

test('desktop peer exchange removes a paused account without dropping other accounts on the wall', () => {
    const dir = directory();
    const a = questPeers(dir), b = questPeers(dir);
    const first = new PartnerCoordinator('a').update(snapshot('Alice', 'blackarm'), 0);
    const second = new PartnerCoordinator('b').update(snapshot('Bob', 'phoenix'), 0);
    a.exchange(first, 1000);
    a.exchange(second, 2000);
    expect(b.exchange(null, 2000)).toHaveLength(2);
    a.exchange({ ...first, available: false }, 3000);
    expect(b.exchange(null, 3000)).toEqual([{ message: second, seen: 2000 }]);
    a.close();
    expect(b.exchange(null, 4000)).toEqual([]);
});

test('a queue waiting for a replacement is visible across walls and leaves on pause', () => {
    const dir = directory();
    const a = questPeers(dir), b = questPeers(dir);
    const state = snapshot('Arizona', 'blackarm');
    state.activeQuest = null;
    state.quests.blackarmgang = { eligible: false, stage: 22, seeking: true };
    const first = new PartnerCoordinator('a').update(state, 1000);
    a.exchange(first, 1000);
    expect(b.exchange(null, 1000)).toEqual([{ message: first, seen: 1000 }]);
    a.exchange({ ...first, available: false }, 2000);
    expect(b.exchange(null, 2000)).toEqual([]);
    a.close();
    b.close();
});

test('clients without BroadcastChannel see local contenders before claiming a remote partner', () => {
    const dir = directory();
    const a = questPeers(dir), b = questPeers(dir);
    const bots = ['Arizona', 'Boston', 'Chicago', 'Denver'].map((name, i) => ({
        coordinator: new PartnerCoordinator(name),
        state: snapshot(name, i < 2 ? 'blackarm' : 'phoenix'),
        wall: i < 2 ? a : b
    }));
    for (let now = 1000; now <= 10000; now += 1000) {
        for (const { coordinator, state, wall } of bots) {
            coordinator.receiveDesktop(wall.exchange(coordinator.update(state, now), now), now);
        }
    }
    expect(bots.map(({ coordinator }) => coordinator.peer('blackarmgang', 10000)?.name)).toEqual(['Chicago', 'Denver', 'Arizona', 'Boston']);
});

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

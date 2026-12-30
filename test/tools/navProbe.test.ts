import { expect, test } from 'bun:test';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { flood, nodeId } from '../../tools/nav/probe.js';
import { collisionPack } from '../lib/syntheticCollisionPack.js';

test('walk-only components stop at the gap, while a directed shortcut reaches another island', () => {
    const start = { x: 3200, z: 3200, level: 0 };
    const next = { x: 3201, z: 3201, level: 0 };
    const end = { x: 3205, z: 3200, level: 0 };
    const finder = new PathFinder(collisionPack([start, next], [end]));
    finder.addEdges([], [{ from: next, to: end, kind: 'shortcut', locName: 'Tunnel', action: 'Enter' }]);
    expect(flood(finder, start, { walkOnly: true }).size).toBe(2);
    expect(flood(finder, start).has(nodeId(3205, 3200, 0))).toBe(true);
    expect(flood(finder, end).size).toBe(1);
    expect(flood(finder, start, { cap: 1 }).size).toBe(1);
});

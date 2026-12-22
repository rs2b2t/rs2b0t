import { describe, expect, test } from 'bun:test';
import { PathFinder, type TransportEdgeData } from '#/bot/event/webwalk/PathFinder.js';
import { twoLevelCollisionPack } from '../../fixtures/two-level-collision-pack.js';

// Two 30-coin ships in a row, as Port Sarim -> Musa Point and Brimhaven -> Ardougne are: a pack that pays one is not a pack that
// pays both, and the player must not be set down between them with nothing for the second.
const fare = { currency: { name: 'Coins', amount: 30 }, items: [{ name: 'Coins', count: 30, consumed: true }] };
const ships: TransportEdgeData[] = [
    { from: { x: 10, z: 10, level: 0 }, to: { x: 140, z: 10, level: 0 }, locName: 'Ship', action: 'Pay-fare', kind: 'ship', requires: fare },
    { from: { x: 150, z: 10, level: 0 }, to: { x: 270, z: 10, level: 0 }, locName: 'Ship', action: 'Pay-fare', kind: 'ship', requires: fare }
];
const from = { x: 5, z: 10, level: 0 };
const to = { x: 280, z: 10, level: 0 };

function coins(n: number) {
    return { members: false, skills: {}, quests: {}, freeSlots: 27, items: { Coins: n } };
}

function finder(squares: [number, number][]): PathFinder {
    const f = new PathFinder(twoLevelCollisionPack(squares));
    f.addEdges([], ships);
    return f;
}

describe('route fares', () => {
    test('a route over two ships needs both fares at once', () => {
        const f = finder([[0, 0], [2, 0], [4, 0]]); // three islands: no way but the ships
        const paid = f.findPath(from, to, { state: coins(60) });
        expect(paid).toMatchObject({ ok: true, fares: { Coins: 60 } });
        if (paid.ok) expect(paid.hops.filter(h => h.kind === 'ship')).toHaveLength(2);

        expect(f.findPath(from, to, { state: coins(42) })).toMatchObject({
            ok: false, reason: "the route's fares need 60× Coins in all (have 42)"
        });
        // One ship is one fare, and 42 pays it.
        expect(f.findPath(from, { x: 145, z: 10, level: 0 }, { state: coins(42) })).toMatchObject({ ok: true, fares: { Coins: 30 } });
        // No state counts nothing, as before.
        expect(f.findPath(from, to)).toMatchObject({ ok: true });
    });

    test('short of all the fares, a longer walk that pays none is taken instead', () => {
        const f = finder([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]]); // one landmass
        const walked = f.findPath(from, to, { state: coins(42) });
        expect(walked.ok).toBe(true);
        if (walked.ok) {
            expect(walked.fares).toBeUndefined();
            expect(walked.hops.some(h => h.kind === 'ship')).toBe(false);
        }
        expect(f.findPath(from, to, { state: coins(60) })).toMatchObject({ ok: true, fares: { Coins: 60 } });
    });

    test('a route with no fare carries no fares field', () => {
        const out = finder([[0, 0]]).findPath(from, { x: 20, z: 10, level: 0 }, { state: coins(0) });
        expect(out.ok).toBe(true);
        if (out.ok) expect('fares' in out).toBe(false);
    });
});

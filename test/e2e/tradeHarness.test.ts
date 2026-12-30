import { expect, test } from 'bun:test';
import { unitsOn } from '../../e2e/lib/marketMaker.js';
import { readDepot } from '../../e2e/lib/muleDepot.js';

test('maker offers count plain and noted units and ignore unrelated items', () => {
    const offer = [{ id: 440, count: 0 }, { id: 441, count: 5 }, { id: 995, count: 15 }];
    expect(unitsOn(offer, 440, 441)).toBe(6);
});

test('depot samples keep the highest transfer and failure counts and preserve per-mode evidence', () => {
    const log = [
        'approaching Alice at 2 tiles', 'transfer success #5', 'trade screen failure #1', 'banked 2 slots',
        'approaching Alice at 4 tiles', 'transfer success #3', 'supplied 2 batches', 'stopped'
    ].map(msg => ({ msg }));
    const api = {
        __rs2b0t: { Inventory: { items: () => [{ name: 'Air rune', count: 12 }, { name: 'Air rune', count: 0 }] } },
        rs2b0t: { client: { loginUser: 'Bob' }, runner: { state: 'stopped', ctx: { log } } }
    };
    const names = ['air rune'];
    const short = readDepot({ names, mode: 'short' }, api);
    expect(short).toMatchObject({ listed: 13, transfers: 5, screenFailures: 1, stopReason: 'supplied 2 batches' });
    expect(short).not.toHaveProperty('pack');
    const supply = readDepot({ names, mode: 'supply' }, api);
    expect(supply).toMatchObject({ ...short, pack: 2, banked: 1 });
    expect(supply).not.toHaveProperty('selfName');
    const dump = readDepot({ names, mode: 'dump' }, api);
    expect(dump).toMatchObject({ closest: 2, latest: 4, selfName: 'Bob', stopReason: 'stopped' });
});

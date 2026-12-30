import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decideForMiningLevel, DORIC_ITEM } from '#/bot/api/ai/quests/defs/doric.js';
import { runemysteries } from '#/bot/api/ai/quests/defs/runemysteries.js';
import { blockedStep } from '#/bot/api/ai/quests/engine/questSteps.js';
import { RETRY_WAITS_MS } from '#/bot/api/ai/quests/engine/setAside.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { itemIds } from '#/bot/data/itemName.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import { FIRST, SECOND, engineWorld, work, type EngineWorld } from './engine-world.fixture.js';

const MINUTE = 60_000;
const BLOCKED = blockedStep('cannot get 1 Red vine worm: only its quest gives it');

let world: EngineWorld;
beforeEach(() => { world = engineWorld(); });
afterEach(() => world.restore());

describe('a quest nothing can move on', () => {
    test('is set aside at once, named with its reason and its next try, and the next one runs', async () => {
        world.state.picked = [FIRST, SECOND];
        world.state.decide[FIRST] = () => BLOCKED;
        await world.ticks(3);
        expect(world.state.running).toBe(SECOND);
        expect(world.state.ran).toContain('custom|second');
        expect(world.row(FIRST)).toMatchObject({ status: 'BLOCKED', reasons: [BLOCKED.reason, expect.stringContaining('next try in 4m')] });
        expect(world.state.finished).toEqual([]);
    });

    test('is tried again after each wait, and the run ends only when it has no try left', async () => {
        const start = world.state.now;
        const tries: number[] = [];
        world.state.decide[FIRST] = () => {
            tries.push(Math.round((world.state.now - start) / MINUTE));
            return BLOCKED;
        };
        await world.ticks(80, MINUTE);
        const waited = tries.slice(1).map((at, i) => at - tries[i]!);
        expect(waited).toHaveLength(RETRY_WAITS_MS.length);
        for (const [i, wait] of RETRY_WAITS_MS.entries()) expect(Math.abs(waited[i]! - wait / MINUTE)).toBeLessThanOrEqual(1);
        expect(world.state.log.filter(line => line.includes('nothing else to run: trying Rune Mysteries Quest again'))).toHaveLength(3);
        expect(world.state.finished[0]).toContain('queue drained');
    });

    test('goes on where it was once its reason is gone', async () => {
        let stocked = false;
        world.state.decide[FIRST] = () => stocked ? work('go on') : BLOCKED;
        await world.ticks(2);
        stocked = true;
        await world.ticks(7, MINUTE);
        expect(world.state.ran).toContain('custom|go on');
        expect(world.state.finished).toEqual([]);
    });

    test('starts each try without what its module remembered of the last one', async () => {
        let starts = 0;
        const undo = stubProps(runemysteries, { onStart: () => { starts++; } });
        world.state.decide[FIRST] = () => BLOCKED;
        await world.ticks(4);
        expect(starts).toBe(1);
        await world.ticks(6, MINUTE);
        expect(starts).toBe(2);
        undo();
    });

    test('is waited for at a bank, walked to once', async () => {
        world.state.tile = { x: 2800, z: 2950, level: 0 };
        world.state.decide[FIRST] = () => BLOCKED;
        await world.ticks(4, MINUTE);
        expect(world.state.ran).toEqual(['scanBank']);
        expect(world.state.status).toMatch(/^next try in \d min: Rune Mysteries Quest$/);
    });

    test('is tried at once when the user restarts it during the wait', async () => {
        let asked = 0;
        world.state.decide[FIRST] = () => { asked++; return BLOCKED; };
        await world.ticks(4);
        expect(asked).toBe(1);
        const undo = stubProps(world.host, { consumeRestart: () => true });
        await world.ticks(1);
        undo();
        await world.ticks(3);
        expect(asked).toBe(2);
        expect(world.state.finished).toEqual([]);
    });

    test('is given up when the user skips it during the wait', async () => {
        world.state.picked = [FIRST, SECOND];
        world.state.decide[FIRST] = world.state.decide[SECOND] = () => BLOCKED;
        await world.ticks(6);
        const undo = stubProps(world.host, { consumeSkip: () => true });
        await world.ticks(1);
        undo();
        expect(world.row(FIRST)?.reasons).toEqual(['skipped by user this session']);
        expect(world.state.status).toContain('Doric');
        expect(world.state.finished).toEqual([]);
    });

    test('keeps its next try when the skip comes before anything waits for it', async () => {
        world.state.picked = [FIRST, SECOND];
        world.state.decide[FIRST] = () => BLOCKED;
        await world.ticks(1);
        expect(world.state.log.at(-1)).toContain('set aside');
        const undo = stubProps(world.host, { consumeSkip: () => true });
        await world.ticks(1);
        undo();
        expect(world.row(FIRST)?.reasons).toEqual([BLOCKED.reason, expect.stringContaining('next try in')]);
        expect(world.state.running).toBe(SECOND);
    });

    test('is waited for without the runtime taking the script for a wedged one, and only then', async () => {
        let reported = 0;
        const undo = stubProps(Execution, { noteProgress: () => { reported++; } });
        world.state.decide[FIRST] = () => work('first');
        await world.ticks(5, MINUTE);
        expect(reported).toBe(0);
        world.state.decide[FIRST] = () => BLOCKED;
        await world.ticks(4, MINUTE);
        expect(reported).toBe(3);
        undo();
    });

    test('is not waited for when the script that runs the quester has other work', async () => {
        Object.assign(world.host, { delegated: true });
        world.state.decide[FIRST] = () => BLOCKED;
        await world.ticks(2);
        expect(world.state.finished[0]).toContain('queue drained');
    });
});

describe('an error in a quest', () => {
    const broken = (): never => { throw new Error('no such tile'); };

    test('is survived once', async () => {
        let calls = 0;
        world.state.decide[FIRST] = () => calls++ === 1 ? broken() : work('first');
        await world.ticks(4);
        expect(world.state.running).toBe(FIRST);
        expect(world.state.ran).toHaveLength(3);
    });

    test('sets the quest aside when it comes three times in a row, and not the script', async () => {
        world.state.picked = [FIRST, SECOND];
        world.state.decide[FIRST] = broken;
        await world.ticks(5);
        expect(world.state.running).toBe(SECOND);
        expect(world.row(FIRST)?.reasons.join(' ')).toContain('threw an exception');
        expect(world.state.log.some(line => line.includes('no such tile'))).toBe(true);
    });
});

test('a quest the quest list never shows does not hold the others for ever', async () => {
    world.state.picked = [FIRST, SECOND];
    await world.ticks(1);
    world.state.journal[FIRST] = 'unknown';
    await world.ticks(1);
    expect(world.state.status).toBe('waiting for quest journal');
    await world.ticks(6, 30_000);
    expect(world.state.running).toBe(SECOND);
    expect(world.row(FIRST)?.reasons).toContain('the quest list does not show this quest');
});

describe('steps that all work and lead nowhere', () => {
    const key = itemIds('Brass key')[0]!;

    /** Picks a key up and puts it down again, so every step changes the pack. */
    function circle(): void {
        world.state.decide[FIRST] = snap => snap.invIds?.has(key)
            ? work('put the key down', () => world.state.pack.delete(key))
            : work('pick the key up', () => { world.state.pack.set(key, 1); return true; });
    }

    test('are noticed, tried from a clean state twice, and then set aside', async () => {
        world.state.picked = [FIRST, SECOND];
        circle();
        await world.ticks(45, 30_000);
        expect(world.state.log.some(line => /the same steps came round 20 times in \d+ minutes.*refresh recovery \(1\/2\)/.test(line))).toBe(true);
        await world.ticks(100, 30_000);
        expect(world.state.running).toBe(SECOND);
        expect(world.row(FIRST)?.reasons.join(' ')).toContain('neither a refresh nor a bank restart helped');
    });

    test('are left alone while the quest moves on', async () => {
        circle();
        for (let stage = 3; stage < 12; stage++) {
            await world.ticks(15, 30_000);
            world.state.stage = stage;
        }
        expect(world.state.log.filter(line => line.includes('came round'))).toEqual([]);
        expect(world.state.running).toBe(FIRST);
    });

    test('are left alone while they train a skill, like the copper mined and dropped for Doric', async () => {
        const { BRONZE_PICKAXE, CLAY, COPPER } = DORIC_ITEM;
        let xp = 0;
        const undo = stubProps(reader, { stat: () => ({ name: 'mining', effective: 1, base: 1, xp }) });
        const mine = (): boolean => { world.state.pack.set(COPPER.id, COPPER.qty + 1); xp += 17; return true; };
        const drop = (): boolean => { world.state.pack.set(COPPER.id, COPPER.qty); return true; };
        world.state.picked = [SECOND];
        world.state.pack = new Map([[BRONZE_PICKAXE.id, 1], [CLAY.id, CLAY.qty], [COPPER.id, COPPER.qty]]);
        world.state.decide[SECOND] = snap => {
            const step = decideForMiningLevel(snap, 1, xp);
            return step.kind === 'custom' ? work(step.name, step.name.startsWith('drop') ? drop : mine) : step;
        };
        await world.ticks(280, 5_500);
        undo();
        expect(world.state.ran.filter(step => step.includes('drop one surplus training Copper ore')).length).toBeGreaterThan(130);
        expect(world.state.log.filter(line => line.includes('came round'))).toEqual([]);
        expect(world.state.running).toBe(SECOND);
    });
});

test('a stage reached for the first time clears what earlier ones counted against the quest', async () => {
    world.state.decide[FIRST] = () => world.state.stage === 2 ? BLOCKED : work('next stage');
    await world.ticks(8, MINUTE);
    expect(world.engine['asides'].retryAt(FIRST)! - world.state.now).toBeGreaterThan(RETRY_WAITS_MS[0]!);
    world.state.stage = 3;
    await world.ticks(20, MINUTE);
    expect(world.state.ran.at(-1)).toBe('custom|next stage');
    world.state.decide[FIRST] = () => BLOCKED;
    await world.ticks(1);
    expect(world.engine['asides'].retryAt(FIRST)! - world.state.now).toBeLessThanOrEqual(RETRY_WAITS_MS[0]!);
});

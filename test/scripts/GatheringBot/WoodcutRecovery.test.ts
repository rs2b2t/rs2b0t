import { expect, mock, test } from 'bun:test';
import Tile from '#/bot/geometry/Tile.js';
import { TickManipController } from '#/bot/scripts/TickWoodcutter/tickmanipcontroller.js';

function woodcut() {
    let tick = 0;
    let xp = 1000;
    let now = 0;
    const tree = { id: 1309, snap: { ops: ['Chop down'] }, tile: () => new Tile(3085, 3480), distance: () => 1, interact: () => true };
    const clickTree = mock(() => {});
    const sendBatch = mock(() => true);
    const controller = new TickManipController({
        woodcuttingXp: () => xp, nowMs: () => now, findTree: () => tree, inReach: () => true,
        clickTree, sendBatch, log: () => {}, setStatus: () => {}
    });
    return {
        clickTree, sendBatch, controller,
        advance(count: number, lag = 0, anim = 1248) {
            for (let i = 0; i < count; i++) {
                tick++;
                const obs = { tick, at: tick * 600, anim, gapMs: 600 };
                now = obs.at + lag;
                controller.ackFromTick(obs);
                controller.tick(obs);
                controller.tick(obs);
            }
        },
        gainLog() { xp += 175; },
        bank() { tick += 200; }
    };
}

test.each([0, 350])('yews with no woodcutting XP fall back to ordinary chops with %p ms lag', lag => {
    const run = woodcut();
    run.advance(100, lag);
    expect(run.clickTree).not.toHaveBeenCalled();
    if (lag) expect(run.sendBatch).not.toHaveBeenCalled();
    else expect(run.sendBatch).toHaveBeenCalled();
    const batches = run.sendBatch.mock.calls.length;
    run.advance(1, lag);
    expect(run.clickTree).toHaveBeenCalledTimes(1);
    run.advance(20, lag, 867);
    expect(run.controller.debug()).toMatchObject({ working: true, resyncs: lag ? 121 : 0, ticksWithoutXp: 120 });
    expect(run.clickTree).toHaveBeenCalledTimes(1);
    expect(run.sendBatch).toHaveBeenCalledTimes(batches);
    run.advance(83, 0);
    expect(run.sendBatch.mock.calls.length).toBeGreaterThan(batches);
});

test('banking and successful cuts reset the time without woodcutting XP', () => {
    const run = woodcut();
    run.advance(80);
    run.bank();
    run.advance(80);
    run.gainLog();
    run.advance(80);
    expect(run.clickTree).not.toHaveBeenCalled();
    expect(run.sendBatch.mock.calls.length).toBeGreaterThan(70);
});

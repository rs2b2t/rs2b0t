import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { RG_ITEM, RG_TILE } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { spentStep } from '#/bot/api/ai/quests/defs/regicide/chain.js';
import { forestGate } from '#/bot/api/ai/quests/defs/regicide/isafdar.js';
import { RG_STAGE } from '#/bot/api/ai/quests/defs/regicide/journal.js';
import { ARDOUGNE, planRoute, pocketAt, travelTirannwn } from '#/bot/api/ai/quests/defs/regicide/pockets.js';
import { KIT } from '#/bot/api/ai/quests/defs/regicide/supplies.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';

let here = RG_TILE.IORWERTH;
let walks: { dest: Tile; radius: number }[] = [];
let ops = 0;
let onOp: () => void = () => {};

beforeEach(() => {
    walks = [];
    ops = 0;
    GameMessages.reset();
    spyOn(Game, 'tile').mockImplementation(() => here);
    spyOn(Sustain, 'run').mockResolvedValue(undefined);
    spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
    spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
    spyOn(Traversal, 'walkResilient').mockImplementation(async (dest, options) => {
        walks.push({ dest: Tile.from(dest), radius: options?.radius ?? 0 });
        here = Tile.from(dest).translate(options?.radius === 1 ? 1 : 0, 0);
        return true;
    });
    const loc = { interact: async () => { ops++; onOp(); return true; } };
    const query = { where: () => query, within: () => query, nearest: () => loc };
    spyOn(Locs, 'query').mockReturnValue(query as unknown as ReturnType<typeof Locs.query>);
});
afterEach(() => { mock.restore(); GameMessages.reset(); });

test.each([
    'You can see no way to get past this.',
    'You need to be level 56 agility to pass this.'
])("one '%s' closes every Dense forest for the walk", async line => {
    here = RG_TILE.IORWERTH;
    const from = pocketAt(here)!;
    const to = pocketAt(RG_TILE.CATAPULT)!;
    expect(planRoute(from, to, RG_STAGE.SPOKEN_IORWERTH2)!.some(leg => leg.seam.kind === 'forest')).toBe(true);
    expect(planRoute(from, to, RG_STAGE.SPOKEN_IORWERTH2, new Set(['forest'] as const))).toBeNull();
    let seam = planRoute(from, to, RG_STAGE.SPOKEN_IORWERTH2)![0]!;
    let refused = 0;
    onOp = () => {
        if (seam.seam.kind === 'forest') {
            refused++;
            GameMessages.record(line);
            return;
        }
        here = new Tile(seam.to.stand.x, seam.to.stand.z, 0);
        seam = planRoute(seam.to.pocket, to, RG_STAGE.SPOKEN_IORWERTH2)![0]!;
    };
    const lines: string[] = [];
    expect(await travelTirannwn(RG_TILE.CATAPULT, 1, RG_STAGE.SPOKEN_IORWERTH2, l => lines.push(l))).toBe(false);
    expect(refused).toBe(1);
    expect(lines.at(-1)).toContain('without the forest crossings');
});

test('an op that moved nobody is sent again from the stand itself', async () => {
    const pit = new Tile(2209, 3201, 0);
    here = pit;
    const dest = new Tile(2209, 3228, 0);
    const leg = planRoute(pocketAt(pit)!, pocketAt(dest)!, RG_STAGE.SPOKEN_IORWERTH2)![0]!;
    onOp = () => {
        if (here.x === leg.from.stand.x && here.z === leg.from.stand.z) {
            here = new Tile(leg.to.stand.x, leg.to.stand.z, 0);
        }
    };
    await travelTirannwn(dest, 1, RG_STAGE.SPOKEN_IORWERTH2, () => {});
    expect(walks.slice(0, 2).map(walk => walk.radius)).toEqual([1, 0]);
    expect(ops).toBe(2);
});

test('a refused forest leaves the routes that need none, and the palisade, open', () => {
    const shut = new Set(['forest'] as const);
    expect(planRoute(ARDOUGNE, pocketAt(RG_TILE.ARANDAR_SOUTH) ?? ARDOUGNE, RG_STAGE.REPORTED_IORWERTH, shut)).not.toBeNull();
});

test('every stage the forest is walked in wants Agility 56', () => {
    expect(forestGate(RG_STAGE.SPOKEN_LATHAS, 55)).toContain('have 55');
    expect(forestGate(RG_STAGE.KILLED_TYRAS, 40)).toContain('have 40');
    expect(forestGate(RG_STAGE.SPOKEN_LATHAS, 56)).toBeNull();
    expect(forestGate(RG_STAGE.SPOKEN_LATHAS, 0)).toBeNull();
    expect(forestGate(RG_STAGE.NOT_STARTED, 40)).toBeNull();
    expect(forestGate(RG_STAGE.REPORTED_IORWERTH, 40)).toBeNull();
});

test('coal and logs are banked before the walk into the forest', () => {
    const snap = {
        stage: RG_STAGE.SPOKEN_LATHAS,
        invIds: new Map([[RG_ITEM.COAL.id, 12], [RG_ITEM.LOGS.id, 3], [RG_ITEM.SHARK.id, 8]])
    } as unknown as QuestSnapshot;
    const step = spentStep(snap, KIT);
    expect(step?.kind === 'deposit' && step.keepIds).toEqual([RG_ITEM.SHARK.id]);
});

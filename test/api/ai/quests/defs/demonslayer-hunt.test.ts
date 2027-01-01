import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'fflate';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { decide, demonHuntShortfall, demonslayer, LET_GO, WIZARD_SIGHT } from '#/bot/api/ai/quests/defs/demonslayer.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { COVERS } from '#/bot/api/ai/quests/fight/covers.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Autocast } from '#/bot/api/magic/Autocast.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { tileInDangerZones } from '#/bot/event/webwalk/data/dangerZones.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';

afterEach(() => mock.restore());

const STAND = COVERS.delrith.stands[0];
const ARMED = new Set(['silverlight']);
const inSight = ({ x, z, level }: { x: number; z: number; level: number }): boolean => tileInDangerZones(x, z, level, WIZARD_SIGHT);

function snapshot(combatLevel: number | undefined, extra: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        journal: 'inProgress', inv: new Map(), worn: new Set(), noProgress: 0, bankCoins: 0,
        tile: { x: 3203, z: 3424, level: 0 }, combatLevel, ...extra
    };
}

describe('Demon Slayer dark wizard hunt', () => {
    test('15 is held and 16 goes ahead', () => {
        expect(demonHuntShortfall(snapshot(15))).toContain('combat 15');
        expect(demonHuntShortfall(snapshot(16))).toBeNull();
    });

    test('an account the young wizards hunt waits before the Gypsy spends a coin', () => {
        expect(decide(snapshot(12, { journal: 'notStarted' })).kind).toBe('wait');
        expect(decide(snapshot(30, { journal: 'notStarted' })).kind).toBe('talk');
    });

    test('an account found in the sewer still finishes its key leg', () => {
        expect(decide(snapshot(12, { tile: { x: 3237, z: 9858, level: 0 } })).kind).toBe('custom');
    });

    test('one the bearded wizards hunt shoots Delrith, and a stronger one goes up to him', () => {
        const kit = { worn: ARMED, magic: 13, bankKnown: true, bank: new Map() };
        expect(decide(snapshot(41, { ...kit, bankCoins: 5000 }))).toMatchObject({ kind: 'buy', shop: { npc: 'Aubury' } });
        const inv = new Map([['mind rune', 40], ['air rune', 80], ['fire rune', 120]]);
        expect(decide(snapshot(41, { ...kit, inv }))).toMatchObject({ kind: 'custom', name: 'shoot Delrith' });
        expect(decide(snapshot(42, { worn: ARMED }))).toMatchObject({ kind: 'custom', name: 'fight Delrith' });
    });

    test('Silverlight stays in hand, so a staff in the bank pays for nothing', () => {
        const bank = new Map([['staff of fire', 1], ['mind rune', 500], ['air rune', 500], ['fire rune', 500]]);
        const step = decide(snapshot(30, { worn: ARMED, magic: 13, bankKnown: true, bank }));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Mind rune' }, { name: 'Fire rune' }, { name: 'Air rune' }] });
    });

    test('a fight broken off beside the circle goes on with the runes left', () => {
        const inv = new Map([['mind rune', 3], ['air rune', 3]]);
        expect(decide(snapshot(30, { worn: ARMED, magic: 1, inv, tile: STAND }))).toMatchObject({ name: 'shoot Delrith' });
    });

    test('auto-retaliate is off only while it shoots', () => {
        const retaliate = demonslayer.autoRetaliate as (snap: QuestSnapshot) => boolean;
        expect(retaliate(snapshot(30, { worn: ARMED }))).toBe(false);
        expect(retaliate(snapshot(30))).toBe(true);
        expect(retaliate(snapshot(60, { worn: ARMED }))).toBe(true);
    });

    test('no bearded wizard sees the tile it shoots from or the one it waits at', () => {
        expect(inSight(STAND)).toBe(false);
        expect(inSight(LET_GO)).toBe(false);
        expect(inSight({ x: 3229, z: 3369, level: 0 })).toBe(true);
    });

    test('a wizard that holds the combat lock sends it out of its reach', async () => {
        const walks: { x: number; z: number; around: boolean }[] = [];
        spyOn(Execution, 'delayTicks').mockImplementation(async () => {});
        spyOn(EventSignal, 'pending').mockReturnValue(false);
        spyOn(Autocast, 'armed').mockReturnValue(false);
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false);
        spyOn(GameMessages, 'sawSince').mockReturnValue(true);
        spyOn(reader, 'modals').mockReturnValue({ main: -1, chat: -1, side: -1 });
        spyOn(Traversal, 'walkResilient').mockImplementation(async ({ x, z }, options) => {
            walks.push({ x, z, around: options?.avoidZones === WIZARD_SIGHT });
            return true;
        });
        const inv = new Map([['mind rune', 3], ['air rune', 3]]);
        const step = decide(snapshot(30, { worn: ARMED, magic: 1, inv, tile: STAND }));
        if (step.kind !== 'custom') throw new Error('expected the shot');
        expect(await step.run(() => {})).toBe(false);
        expect(walks).toEqual([{ x: STAND.x, z: STAND.z, around: true }, { x: LET_GO.x, z: LET_GO.z, around: true }]);
    });

    const pack = 'out/collision.lcnav.gz';
    test.skipIf(!existsSync(pack))('the walker comes round to the stand unseen from the palace, the bank and Aubury', () => {
        const finder = new PathFinder(gunzipSync(readFileSync(pack)));
        loadDefaultNavEdges(finder);
        for (const [x, z] of [[3205, 3473], [3185, 3440], [3253, 3401]] as const) {
            const route = finder.findPath({ x, z, level: 0 }, STAND, { avoidZones: WIZARD_SIGHT });
            if (!route.ok) throw new Error(route.reason);
            expect(route.waypoints.some(inSight)).toBe(false);
        }
    });

    test('an unread combat level never holds the quest', () => {
        expect(demonHuntShortfall(snapshot(undefined))).toBeNull();
        expect(demonHuntShortfall(snapshot(0))).toBeNull();
        expect(decide(snapshot(0, { journal: 'notStarted' })).kind).toBe('talk');
    });
});

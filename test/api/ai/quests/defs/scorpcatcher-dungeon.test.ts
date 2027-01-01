import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { SC_TILE } from '#/bot/api/ai/quests/defs/scorpcatcher/areas.js';
import { crossSecretWall } from '#/bot/api/ai/quests/defs/scorpcatcher/dungeon.js';
import { holdProtection, QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';
import { Game } from '#/bot/api/game/Game.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import type Tile from '#/bot/geometry/Tile.js';
import * as prompts from '#/bot/api/ai/quests/exec/prompts.js';

const npc = (id: number, name: string, distance: number): NpcSnapshot => ({
    id, index: id, name, tile: { x: 2897, z: 9797, level: 0 }, distance, level: 111, size: 4, ops: ['Attack'], anim: -1,
    inCombat: false, health: 0, totalHealth: 0, faceEntity: -1
});

describe('the dragon corridor', () => {
    let here: Tile = SC_TILE.DEEP_DUNGEON;
    let npcs: NpcSnapshot[] = [];
    let held: unknown[] = [];

    beforeEach(() => {
        here = SC_TILE.DEEP_DUNGEON;
        npcs = [];
        held = [];
        spyOn(Game, 'tile').mockImplementation(() => here);
        spyOn(reader, 'npcs').mockImplementation(() => npcs);
        spyOn(Prayer, 'active').mockReturnValue(false);
        spyOn(prompts, 'settleScene').mockResolvedValue(undefined);
        Sustain.set(async () => { held.push(QuestPrayerState.held); });
    });

    afterEach(() => {
        Sustain.set(null);
        holdProtection(null);
        mock.restore();
    });

    test('is walked under Protect from Magic only while a dragon can come', async () => {
        spyOn(Traversal, 'walkResilient').mockImplementation(async () => {
            for (npcs of [[npc(55, 'Blue dragon', 12)], [npc(55, 'Blue dragon', 6)], [npc(84, 'Black Demon', 2)]]) await Sustain.run();
            here = SC_TILE.SECRET_ROOM;
            return true;
        });
        expect(await crossSecretWall(true, () => {})).toBe(true);
        expect(held).toEqual([null, 'magic', null]);
    });
});

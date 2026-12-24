import { describe, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { Fight } from '#/bot/api/combat/hunting/combat.js';
import { Game } from '#/bot/api/game/Game.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { ScriptRegistry } from '#/bot/runtime/ScriptRegistry.js';
import CagedGreaterDemons from '#/bot/scripts/JiveDemons/CagedGreaterDemons.js';
import { CAGED_GREATER_DEMONS as site } from '#/bot/scripts/JiveDemons/sites.js';
import '#/bot/scripts/index.js';
import { derive, GUTANOTH_DEMON, inputsPresent } from '../../../tools/nav/jive-safespots.js';

test('the Combat picker creates the ranged cage hunt with magic as an option', () => {
    const entry = ScriptRegistry.get('CagedGreaterDemons')!;
    expect(entry.category).toBe('Combat');
    expect(entry.create()).toBeInstanceOf(CagedGreaterDemons);
    expect(entry.create().grindTargets()).toEqual(['greater demon']);
    expect(entry.settingsSchema?.combatStyle?.default).toBe('range');
    expect(entry.settingsSchema?.combatStyle?.options).toEqual(['range', 'mage']);
    expect(entry.settingsSchema?.loot).toBeUndefined();
});

test('the fight only takes a visible, in-range demon inside the cage', () => {
    const bot = new CagedGreaterDemons();
    const spot = site.safespots[0]!;
    const demon = { index: 1, id: 83, anim: -1, name: 'Greater demon', level: 92, size: 3,
        distance: 4, ops: ['Attack'], inCombat: false, health: 1, totalHealth: 1, faceEntity: -1 };
    const npc = spyOn(reader, 'npcs');
    const sight = spyOn(Reachability, 'lineOfSight').mockReturnValue(true);
    spyOn(Game, 'tile').mockReturnValue(spot);
    spyOn(bot, 'hpFraction').mockReturnValue(1);
    spyOn(bot, 'style').mockReturnValue('range');
    try {
        const fight = new Fight(bot, site);
        for (const [x, z, visible, expected] of [
            [2614, 9425, true, true], [2614, 9425, false, false], [2614, 9432, true, false], [2614, 9416, true, false]
        ] as const) {
            npc.mockReturnValue([{ ...demon, tile: { x, z, level: 0 } }]);
            sight.mockReturnValue(visible);
            expect(fight.validate()).toBe(expected);
        }
    } finally {
        mock.restore();
    }
});

describe.skipIf(!inputsPresent(GUTANOTH_DEMON))('Gu\'Tanoth cage collision', () => {
    test('each stand is reachable from the landing and sees all four penned spawns through the bars', () => {
        const map = derive(GUTANOTH_DEMON);
        const penned = map.spawns.map(spawn => site.targetPen!({ ...spawn, level: 0 }));
        expect(penned.filter(Boolean)).toHaveLength(4);
        expect(penned.filter(p => !p)).toHaveLength(1);
        for (const tile of site.safespots) {
            expect(map.reachable.has(`${tile.x},${tile.z}`)).toBe(true);
            const spot = map.safespots.find(p => p.x === tile.x && p.z === tile.z);
            expect(spot?.shares.map(share => share > 0)).toEqual(penned);
        }
    });
});

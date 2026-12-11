import { afterEach, expect, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Game } from '#/bot/api/game/Game.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { restoreScenario, scenario } from './scheduler.fixture.js';

afterEach(restoreScenario);

async function kbdScenario(style: string) {
    const run = await scenario('kbd-lair', style, { kbd_combatStyle: style });
    if (style === 'melee') {
        const armour = [
            { slot: 0, id: 1163, name: 'Rune full helm' },
            { slot: 4, id: 1127, name: 'Rune platebody' },
            { slot: 7, id: 1079, name: 'Rune platelegs' }
        ];
        spyOn(reader, 'equipment').mockReturnValue([...reader.equipment(), ...armour.map(item => ({ ...item, count: 1, comId: 1, ops: ['Remove'] }))]);
    }
    return run;
}

test.each(['melee', 'mage'])('%s joins a claimed KBD and keeps fighting while it faces a teammate', async style => {
    const { bot, fight, state, dragon } = await kbdScenario(style);
    Object.assign(dragon, { name: 'King black dragon', size: 5, faceEntity: 32770, tile: { x: 2718, z: 9807, level: 0 } });
    if (style === 'melee') {
        spyOn(Game, 'tile').mockReturnValue(new Tile(2714, 9829, 0));
        dragon.distance = 22;
        let reached = false;
        spyOn(Reachability, 'canReach').mockImplementation(() => reached);
        spyOn(Traversal, 'walkResilient').mockImplementation(async () => { state.walks++; reached = true; return true; });
    }
    spyOn(EventSignal, 'pending').mockImplementation(() => state.now >= 14_000);
    const attackable = fight.validate();
    await fight.execute();

    expect(attackable).toBe(true);
    expect(state.attacks).toBeGreaterThan(0);
    expect(bot.targetIdx).toBe(17);
    expect(state.walks).toBe(style === 'melee' ? 1 : 0);
});

test('a mage waits on the alcove tile when the shared KBD is out of cast range', async () => {
    const { bot, fight, state, dragon } = await kbdScenario('mage');
    Object.assign(dragon, { name: 'King black dragon', size: 5, faceEntity: 32770, tile: { x: 2718, z: 9819, level: 0 } });
    await fight.execute();
    expect(state.attacks).toBe(0);
    expect(state.walks).toBe(0);
    expect(bot.targetIdx).toBeNull();
});

test('melee leaves a claimed KBD alone when its server tile is outside the multiway zones', async () => {
    const { fight, dragon, state } = await kbdScenario('melee');
    Object.assign(dragon, { name: 'King black dragon', size: 5, faceEntity: 32770, tile: { x: 2705, z: 9817, level: 0 } });
    await fight.execute();
    expect(state.attacks).toBe(0);
});

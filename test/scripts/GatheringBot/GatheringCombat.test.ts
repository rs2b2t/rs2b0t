import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { reader, type PlayerSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game, PLAYER_FACE_BASE } from '#/bot/api/game/Game.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { MINING_LOCATIONS } from '#/bot/data/miningLocations.js';
import { knownDangerZone, tileInDangerZones } from '#/bot/event/webwalk/data/dangerZones.js';
import Tile from '#/bot/geometry/Tile.js';
import { Player } from '#/bot/api/model/Player.js';
import GatheringBot from '#/bot/scripts/GatheringBot/GatheringBot.js';
import {
    gatheringCombatPolicy,
    incomingPlayerAttacker,
    wildernessMinerAt,
    wildernessMinerStanceNeeded
} from '#/bot/scripts/GatheringBot/GatheringBotLogic.js';
import { FleeCombat, MaintainWildernessMinerStance, WaitStickyCombat } from '#/bot/scripts/GatheringBot/GatheringBotTasks.js';
import { wcTickManipProfile } from '#/bot/scripts/GatheringBot/TickManipLogic.js';
import Woodcutter from '#/bot/scripts/GatheringBot/Woodcutter.js';

const originalSelfSlot = reader.selfSlot;
const originalAutoRetaliateOn = Game.autoRetaliateOn;
const originalSetAutoRetaliate = Game.setAutoRetaliate;

afterEach(() => {
    mock.restore();
    reader.selfSlot = originalSelfSlot;
    Game.autoRetaliateOn = originalAutoRetaliateOn;
    Game.setAutoRetaliate = originalSetAutoRetaliate;
});

function draynorCombat(location: string, here: Tile, attacker: Tile) {
    const bot = new Woodcutter();
    bot['locationSetting'] = location;
    bot['tickManip'] = wcTickManipProfile('three-tick-chop');
    const wait = new WaitStickyCombat(bot);
    const flee = new FleeCombat(bot);
    const guard = {
        index: 1, id: 917, name: 'Jail guard', level: 26, size: 1, anim: -1,
        tile: attacker, distance: here.distanceTo(attacker), ops: ['Attack'],
        faceEntity: PLAYER_FACE_BASE + 7, health: 32, totalHealth: 32, inCombat: false
    };
    reader.selfSlot = () => 7;
    spyOn(reader, 'npcs').mockReturnValue([guard]);
    spyOn(Game, 'tile').mockReturnValue(here);
    spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async cond => cond());
    const combat = spyOn(Game, 'inCombat').mockReturnValue(false);
    const walk = spyOn(Traversal, 'walkTo').mockImplementation(async () => {
        combat.mockReturnValue(false);
        return true;
    });
    return { wait, flee, guard, combat, walk };
}

test('Draynor woodcutting flees when only the player has taken a hit', async () => {
    const here = new Tile(3106, 3242);
    const { wait, flee, guard, combat, walk } = draynorCombat('Draynor Oaks', here, here.translate(1, 0));
    expect(flee.validate()).toBe(false);
    combat.mockReturnValue(true);
    expect([wait.validate(), flee.validate()]).toEqual([false, true]);
    await flee.execute();
    expect(walk.mock.calls[0]?.[0].x).toBeLessThan(here.x);

    combat.mockReturnValue(true);
    guard.faceEntity = PLAYER_FACE_BASE + 8;
    expect([wait.validate(), flee.validate()]).toEqual([true, false]);
});

test.each(['open', 'blocked'])('Draynor log gathering leaves jail guard range with the bank route %s', async route => {
    const here = new Tile(3112, 3236);
    const { flee, combat, walk } = draynorCombat('Draynor (trees)', here, here.translate(-1, 0));
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - 3060, lz: z - 3200 }));
    spyOn(reader, 'collisionFlags').mockImplementation((_, z) => route === 'open' || z === 36 ? 0 : null);
    combat.mockReturnValue(true);
    expect(flee.validate()).toBe(true);
    await flee.execute();
    const [dest, options] = walk.mock.calls[0];
    const jail = knownDangerZone('draynor-jail-guards')!;
    expect(dest.x).toBeLessThan(here.x);
    expect(tileInDangerZones(dest.x + options!.radius!, dest.z, dest.level, jail.rects)).toBe(false);
    if (route === 'open') expect(dest).toEqual(new Tile(3093, 3243));
    else expect(dest.z).toBe(here.z);
});

test('Miner takes the open north passage on both kites when the King Scorpion escape northwest is blocked', async () => {
    const bot = new GatheringBot();
    bot['locationSetting'] = 'Mining Guild';
    bot['rockIds'] = new Set([2092, 2093]);
    const here = new Tile(3045, 9770);
    reader.selfSlot = () => 7;
    spyOn(reader, 'npcs').mockReturnValue([{
        index: 1, id: 144, name: 'King Scorpion', level: 32, size: 1, anim: -1,
        tile: new Tile(3046, 9769), distance: 1, ops: ['Attack'],
        faceEntity: PLAYER_FACE_BASE + 7, health: 30, totalHealth: 30, inCombat: true
    }]);
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - 3000, lz: z - 9720 }));
    spyOn(reader, 'collisionFlags').mockImplementation((x, z) => x === 45 && z >= 50 && z <= 70 ? 0 : null);
    spyOn(Game, 'tile').mockReturnValue(here);
    spyOn(Game, 'inCombat').mockReturnValue(true);
    spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async cond => cond());
    const walk = spyOn(Traversal, 'walkTo').mockResolvedValue(false);
    const flee = new FleeCombat(bot);
    expect(flee.validate()).toBe(true);
    await flee.execute();
    expect(walk.mock.calls.map(([tile]) => tile)).toEqual([new Tile(3045, 9782), new Tile(3045, 9790)]);
});

function snapshot(faceEntity: number, inCombat = true): PlayerSnapshot {
    return {
        index: 12,
        name: 'Incoming player',
        tile: { x: 3019, z: 3590, level: 0 },
        distance: 1,
        inCombat,
        combatLevel: 42,
        faceEntity
    };
}

describe('live incoming-player combat signal', () => {
    test('Player.targetsMe uses the loaded player face target and clears live', () => {
        reader.selfSlot = () => 7;
        const snap = snapshot(PLAYER_FACE_BASE + 7);
        const player = new Player(snap);

        expect(player.targetsMe()).toBe(true);
        expect(incomingPlayerAttacker([player])).toBe(true);

        snap.faceEntity = PLAYER_FACE_BASE + 8;
        expect(player.targetsMe()).toBe(false);
        expect(incomingPlayerAttacker([player])).toBe(false);

        snap.faceEntity = PLAYER_FACE_BASE + 7;
        snap.inCombat = false;
        expect(player.targetsMe()).toBe(true);
        // The attacker need not receive a hitmark. FleeCombat separately gates
        // this face-target signal on the victim's local Game.inCombat() state.
        expect(incomingPlayerAttacker([player])).toBe(true);

        snap.faceEntity = -1;
        expect(incomingPlayerAttacker([player])).toBe(false);
    });

    test('ignores idle players and an empty loaded-player list', () => {
        reader.selfSlot = () => 7;
        expect(incomingPlayerAttacker([])).toBe(false);
        expect(incomingPlayerAttacker([new Player(snapshot(-1, false))])).toBe(false);
    });
});

describe('Wilderness Miner combat ownership', () => {
    const catalog = [
        'Lava Maze Runite Mine',
        'Wilderness Hobgoblin Mine',
        'Wilderness Skeleton Mine'
    ];

    test('all three catalog Wilderness camps use the canonical override', () => {
        for (const name of catalog) {
            const location = MINING_LOCATIONS.find(candidate => candidate.name === name);
            expect(location).toBeDefined();
            expect(wildernessMinerAt({ isMiner: true, tile: location?.spot ?? null })).toBe(true);
        }
    });

    test('the catalog Edgeville Dungeon Mine is excluded', () => {
        const location = MINING_LOCATIONS.find(
            candidate => candidate.name === 'Edgeville Dungeon Mine'
        );
        expect(location).toBeDefined();
        expect(wildernessMinerAt({ isMiner: true, tile: location?.spot ?? null })).toBe(false);
    });

    test('NPC combat stays with Gather; a live player attacker switches to Flee', () => {
        const common = {
            isMiner: true,
            tile: { x: 3018, z: 3590, level: 0 },
            autoLocation: false,
            tickManipAllowCombat: false
        };
        expect(
            gatheringCombatPolicy({ ...common, incomingPlayerAttacker: false })
        ).toEqual({
            mode: 'wilderness-miner-npc',
            allowGather: true,
            flee: false
        });
        expect(
            gatheringCombatPolicy({ ...common, incomingPlayerAttacker: true })
        ).toEqual({
            mode: 'wilderness-miner-player',
            allowGather: false,
            flee: true
        });
    });
});

describe('Wilderness Miner stance maintenance', () => {
    test('activates on entry and again after a relog restores Auto Retaliate', () => {
        const common = {
            isMiner: true,
            tickManipAllowCombat: false
        };
        expect(
            wildernessMinerStanceNeeded({
                ...common,
                tile: { x: 3094, z: 3493, level: 0 },
                autoRetaliateOn: true
            })
        ).toBe(false);
        expect(
            wildernessMinerStanceNeeded({
                ...common,
                tile: { x: 3018, z: 3590, level: 0 },
                autoRetaliateOn: true
            })
        ).toBe(true);
        expect(
            wildernessMinerStanceNeeded({
                ...common,
                tile: { x: 3018, z: 3590, level: 0 },
                autoRetaliateOn: false
            })
        ).toBe(false);
        // A relog restores the varp to ON, so the same live state becomes actionable again.
        expect(
            wildernessMinerStanceNeeded({
                ...common,
                tile: { x: 3018, z: 3590, level: 0 },
                autoRetaliateOn: true
            })
        ).toBe(true);
    });

    test('never overrides an explicit tick-manip combat stance', () => {
        expect(
            wildernessMinerStanceNeeded({
                isMiner: true,
                tile: { x: 3018, z: 3590, level: 0 },
                tickManipAllowCombat: true,
                autoRetaliateOn: true
            })
        ).toBe(false);
    });

    test('also restores the Desert Mining Camp stance after relogin', () => {
        expect(wildernessMinerStanceNeeded({
            isMiner: true,
            tile: { x: 3323, z: 9458, level: 0 },
            tickManipAllowCombat: false,
            autoRetaliateOn: true,
            desertCampMiner: true
        })).toBe(true);
    });

    test('the maintenance task sends one OFF toggle per restored stance', async () => {
        let retaliateOn = true;
        const toggles: boolean[] = [];
        Game.autoRetaliateOn = () => retaliateOn;
        Game.setAutoRetaliate = enabled => {
            toggles.push(enabled);
            retaliateOn = enabled;
            return true;
        };
        const bot = {
            wildernessMinerStanceNeeded: () => retaliateOn,
            setStatus: () => {},
            log: () => {}
        } as unknown as GatheringBot;
        const task = new MaintainWildernessMinerStance(bot);

        expect(task.validate()).toBe(true);
        await task.execute();
        expect(toggles).toEqual([false]);
        expect(task.validate()).toBe(false);

        retaliateOn = true;
        expect(task.validate()).toBe(true);
        await task.execute();
        expect(toggles).toEqual([false, false]);
    });
});

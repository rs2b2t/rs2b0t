import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import {
    FLICK_FLOOR, holdProtection, PRAYER_FLOOR, protectedWalk, PROTECTION_NAME, prayerUpkeep, prayerUpkeepAction, QuestPrayerState,
    raiseProtection, releaseProtection, renewProtection, setQuestPrayer, unprayed, WALK_PRAYER
} from '#/bot/api/ai/quests/prayer.js';
import { Game, PLAYER_FACE_BASE } from '#/bot/api/game/Game.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { PrayerFlick } from '#/bot/api/prayer/PrayerFlick.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';

const base = {
    inCombat: true,
    protectActive: false,
    protectAvailable: true,
    points: 70,
    doses: 2
};

describe('PROTECTION_NAME', () => {
    test('names the three protection prayers the Prayer API knows', () => {
        expect(PROTECTION_NAME.melee).toBe('Protect from Melee');
        expect(PROTECTION_NAME.magic).toBe('Protect from Magic');
        expect(PROTECTION_NAME.missiles).toBe('Protect from Missiles');
    });
});

describe('prayerUpkeepAction', () => {
    test('raises protection on entering a fight', () => {
        expect(prayerUpkeepAction(base)).toBe('protect');
    });

    test('does nothing once protection is up and points are healthy', () => {
        expect(prayerUpkeepAction({ ...base, protectActive: true })).toBe('none');
    });

    test('drops protection the moment the fight ends, so the walk out does not drain it', () => {
        expect(prayerUpkeepAction({ ...base, inCombat: false, protectActive: true })).toBe('drop');
    });

    test('stays quiet out of combat with nothing lit', () => {
        expect(prayerUpkeepAction({ ...base, inCombat: false })).toBe('none');
    });

    test('drinks at the floor before topping the prayer back up', () => {
        expect(prayerUpkeepAction({ ...base, protectActive: true, points: PRAYER_FLOOR })).toBe('drink');
        expect(prayerUpkeepAction({ ...base, points: PRAYER_FLOOR })).toBe('drink');
    });

    test('with no doses left it holds what protection it can rather than idling', () => {
        expect(prayerUpkeepAction({ ...base, points: PRAYER_FLOOR, doses: 0 })).toBe('protect');
        expect(prayerUpkeepAction({ ...base, points: PRAYER_FLOOR, doses: 0, protectActive: true })).toBe('none');
    });

    test('an unavailable prayer never asks for a toggle that cannot land', () => {
        expect(prayerUpkeepAction({ ...base, protectAvailable: false })).toBe('none');
        expect(prayerUpkeepAction({ ...base, protectAvailable: false, points: 0 })).toBe('drink');
    });

    test('an empty bar out of combat is left alone', () => {
        expect(prayerUpkeepAction({ ...base, inCombat: false, points: 0 })).toBe('none');
    });
});

describe('a fight step holding its protection', () => {
    const held = { ...base, held: true };

    test('keeps it up between swings instead of dropping it out of combat', () => {
        expect(prayerUpkeepAction({ ...held, inCombat: false, protectActive: true })).toBe('none');
        expect(prayerUpkeepAction({ ...held, inCombat: false })).toBe('protect');
    });

    test('drinks at the same floor in or out of combat', () => {
        expect(prayerUpkeepAction({ ...held, inCombat: false, protectActive: true, points: PRAYER_FLOOR })).toBe('drink');
        expect(prayerUpkeepAction({ ...held, protectActive: true, points: PRAYER_FLOOR + 1 })).toBe('none');
    });

    test('holdProtection names the held prayer and null releases it', () => {
        holdProtection('magic');
        expect(QuestPrayerState.held).toBe('magic');
        holdProtection(null);
        expect(QuestPrayerState.held).toBeNull();
    });
});

describe('a steadily held prayer', () => {
    let tick = 10;
    let up = true;
    let presses: number[] = [];

    beforeEach(() => {
        tick = 10;
        up = true;
        presses = [];
        spyOn(Game, 'tick').mockImplementation(() => tick);
        spyOn(Prayer, 'active').mockImplementation(() => up);
        spyOn(actions, 'ifButton').mockImplementation(() => { presses.push(tick); return true; });
    });

    afterEach(() => {
        holdProtection(null);
        mock.restore();
    });

    test('is pressed down and up in one tick, and not again for three', () => {
        holdProtection('missiles', true);
        for (; tick < 20; tick++) renewProtection();
        expect(presses).toEqual([10, 10, 13, 13, 16, 16, 19, 19]);
    });

    test('is left alone while it is down, flicked, or not held at all', () => {
        up = false;
        holdProtection('missiles', true);
        renewProtection();
        up = true;
        holdProtection('melee');
        renewProtection();
        holdProtection('none');
        renewProtection();
        holdProtection(null);
        renewProtection();
        expect(presses).toEqual([]);
    });

    test('is not raised a second time while the server still answers the renewal', async () => {
        const set = spyOn(Prayer, 'set').mockResolvedValue(true);
        expect(await raiseProtection('missiles')).toBe(true);
        renewProtection();
        up = false;
        tick++;
        expect(await raiseProtection('missiles')).toBe(true);
        expect(set).not.toHaveBeenCalled();
        tick++;
        expect(await raiseProtection('missiles')).toBe(true);
        expect(set).toHaveBeenCalledWith('Protect from Missiles', true);
    });
});

describe('prayerUpkeep', () => {
    let calls: string[] = [];
    let inCombat = true;
    let flicking = false;
    let up = false;
    let points = 40;
    let doses = 0;

    beforeEach(() => {
        calls = [];
        inCombat = true;
        flicking = false;
        up = false;
        points = 40;
        doses = 0;
        spyOn(reader, 'inCombat').mockImplementation(() => inCombat);
        spyOn(reader, 'inventory').mockImplementation(() => Array.from({ length: doses }, (_, slot) => (
            { id: 2434, name: 'Prayer potion(4)', count: 1, slot, comId: 3214, ops: ['Drink'] })) as never);
        spyOn(Prayer, 'points').mockImplementation(() => points);
        spyOn(Prayer, 'max').mockReturnValue(43);
        spyOn(Prayer, 'active').mockImplementation(() => up);
        spyOn(Prayer, 'set').mockImplementation(async (name, on) => { calls.push(`${on ? 'raise' : 'drop'} ${name}`); return true; });
        spyOn(PrayerFlick, 'running').mockImplementation(() => flicking);
        spyOn(PrayerFlick, 'ending').mockReturnValue(false);
        spyOn(PrayerFlick, 'start').mockImplementation(name => { flicking = true; calls.push(`flick ${name}`); });
        spyOn(PrayerFlick, 'stop').mockImplementation(() => { if (flicking) calls.push('stop'); flicking = false; });
    });

    afterEach(() => {
        holdProtection(null);
        setQuestPrayer(null, null);
        mock.restore();
    });

    test.each(['melee', 'missiles', 'magic'] as const)('the protection from %s is flicked once, and that spends no tick', async protect => {
        setQuestPrayer({ protect }, null);
        expect(await prayerUpkeep()).toBe(false);
        expect(await prayerUpkeep()).toBe(false);
        expect(calls).toEqual([`flick ${PROTECTION_NAME[protect]}`]);
    });

    test('the flick ends with the fight', async () => {
        setQuestPrayer({ protect: 'melee' }, null);
        await prayerUpkeep();
        inCombat = false;
        await prayerUpkeep();
        expect(calls).toEqual(['flick Protect from Melee', 'stop']);
    });


    test('a fight that casts its own spells keeps Protect from Melee steady', async () => {
        holdProtection('melee', true);
        expect(await prayerUpkeep()).toBe(true);
        expect(calls).toEqual(['raise Protect from Melee']);
        holdProtection('melee');
        await prayerUpkeep();
        expect(calls.at(-1)).toBe('flick Protect from Melee');
    });

    test('a steady prayer comes down with the fight, and behind an open dialogue once that is over', async () => {
        let chat = -1;
        spyOn(reader, 'modals').mockImplementation(() => ({ main: -1, side: -1, chat }));
        up = true;
        holdProtection('melee', true);
        await releaseProtection();
        expect(calls).toEqual(['drop Protect from Melee']);
        chat = 4882;
        holdProtection('melee', true);
        await releaseProtection();
        expect(calls.slice(1)).toEqual(['flick Protect from Melee', 'stop']);
    });

    describe('in a quest that declares no prayer', () => {
        const ICE_WARRIOR = 125;
        let hitpoints = 40;

        beforeEach(() => {
            hitpoints = 40;
            setQuestPrayer(WALK_PRAYER, null);
            spyOn(Skills, 'effective').mockImplementation(() => hitpoints);
            spyOn(reader, 'selfSlot').mockReturnValue(7);
            spyOn(reader, 'npcs').mockReturnValue([{
                id: ICE_WARRIOR, index: 1, name: 'Ice warrior', tile: { x: 3049, z: 9567, level: 0 }, distance: 1, level: 57, size: 1, ops: ['Attack'],
                anim: -1, inCombat: false, health: 0, totalHealth: 0, faceEntity: PLAYER_FACE_BASE + 7
            }]);
        });

        test('Protect from Melee goes up once five of the blows coming could kill, and stays to the end of the fight', async () => {
            await prayerUpkeep();
            expect(calls).toEqual([]);
            hitpoints = 30;
            await prayerUpkeep();
            hitpoints = 40;
            await prayerUpkeep();
            expect(calls).toEqual(['flick Protect from Melee']);
            inCombat = false;
            await prayerUpkeep();
            expect(calls.slice(1)).toEqual(['stop']);
        });

        test('a prayer that something else put up is left up', async () => {
            up = true;
            await prayerUpkeep();
            expect(calls).toEqual([]);
        });

        test('nothing goes up in a leg that does without', async () => {
            hitpoints = 10;
            expect(await unprayed(() => prayerUpkeep())).toBe(false);
            expect(calls).toEqual([]);
            await prayerUpkeep();
            expect(calls).toEqual(['flick Protect from Melee']);
        });
    });

    test('a guarded walk holds its prayer while the threat is near, and runs the hook it borrowed', async () => {
        const held: unknown[] = [];
        const host = async () => { held.push(QuestPrayerState.held); };
        let near = false;
        Sustain.set(host);
        expect(await protectedWalk('magic', () => near, async () => {
            for (near of [false, true, false]) await Sustain.run();
            return true;
        })).toBe(true);
        expect(held).toEqual([null, 'magic', null]);
        expect(Sustain.hook).toBe(host);
        Sustain.set(null);
    });

    test('a flicked prayer drinks only near empty', async () => {
        setQuestPrayer({ protect: 'melee' }, null);
        flicking = true;
        doses = 1;
        points = PRAYER_FLOOR;
        expect(await prayerUpkeep()).toBe(false);
        points = FLICK_FLOOR;
        const drink = spyOn(InvItem.prototype, 'interact').mockReturnValue(true);
        expect(await prayerUpkeep()).toBe(true);
        expect(drink).toHaveBeenCalledWith('Drink');
    });
});

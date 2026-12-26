import { expect, test } from 'bun:test';
import { isThreeTickRollAnim, makeOneForCarrierLog, threeTickFlyProfile, THREE_TICK_ROLL_ANIMS } from '#/bot/scripts/GatheringBot/TickManipLogic.js';

test('4-tick fly profile uses the knife cycle and a 3-tick roll cadence', () => {
    const profile = threeTickFlyProfile();
    expect(profile.method).toBe('three-tick-fly');
    expect(profile.threeTickFlyCycle).toBe(true);
    expect(profile.useKnifeDelay).toBe(true);
    expect(profile.timedReclick).toBe(true);
    expect(profile.nativeCycleTicks).toBe(3);
});

test('3-tick helpers cover every fishing roll animation and both carrier log menus', () => {
    expect(THREE_TICK_ROLL_ANIMS).toEqual([618, 619, 620, 621, 623]);
    for (const seq of THREE_TICK_ROLL_ANIMS) {
        expect(isThreeTickRollAnim(seq)).toBe(true);
    }
    expect(isThreeTickRollAnim(622)).toBe(false);
    expect(isThreeTickRollAnim(1248)).toBe(false);
    expect(makeOneForCarrierLog('Logs')).toBe(8889);
    expect(makeOneForCarrierLog('Oak logs')).toBe(8874);
    expect(makeOneForCarrierLog(null)).toBe(8874);
});

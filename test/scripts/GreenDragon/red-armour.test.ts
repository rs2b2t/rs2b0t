import { expect, test } from 'bun:test';
import { redArmourGroupFor, redArmourGroups } from '#/bot/scripts/JiveDragons/redArmour.js';

function bestOwned(defence: number, dragonSlayerDone: boolean, ids: number[]) {
    return redArmourGroups(defence, dragonSlayerDone).map(({ slot, candidates }) => [
        slot, candidates.find(item => ids.includes(item.id))?.name
    ]);
}

test('prefers plain full rune to equivalent decorated pieces, med helm, chain and adamant', () => {
    expect(bestOwned(40, true, [2619, 1163, 1147, 1161, 2623, 1127, 1113, 1123, 2625, 1093, 1073])).toEqual([
        ['hat', 'Rune full helm'], ['torso', 'Rune platebody'], ['legs', 'Rune plateskirt']
    ]);
});

test('before Dragon Slayer every rune plate variant yields to rune chain, including god armour', () => {
    expect(bestOwned(40, false, [1147, 1161, 2661, 2615, 1127, 3481, 1113, 1123, 2663, 1073])).toEqual([
        ['hat', 'Rune med helm'], ['torso', 'Rune chainbody'], ['legs', 'Saradomin legs']
    ]);
});

test.each([30, 39])('uses adamant at %i defence, including trimmed pieces and a skirt', defence => {
    expect(bestOwned(defence, false, [1163, 2613, 1145, 1113, 1123, 1093, 1091])).toEqual([
        ['hat', 'Adam full helm (g)'], ['torso', 'Adamant platebody'], ['legs', 'Adamant plateskirt']
    ]);
});

test('all three required slots lack a wearable candidate below 30 defence', () => {
    expect(bestOwned(29, true, [1145, 1111, 1073])).toEqual([
        ['hat', undefined], ['torso', undefined], ['legs', undefined]
    ]);
});

test('only plain pieces are candidates for purchase', () => {
    const hats = redArmourGroups(40, true).find(({ slot }) => slot === 'hat')!.candidates;
    expect(hats.filter(item => item.plain).map(item => item.id)).toEqual([1163, 1147, 1161, 1145]);
});

test('recognizes worn armour by slot, including cosmetic and god armour', () => {
    expect([1161, 2665, 1127, 3481, 3474, 1093, 1540, 1153].map(redArmourGroupFor))
        .toEqual(['hat', 'hat', 'torso', 'torso', 'legs', 'legs', undefined, undefined]);
});

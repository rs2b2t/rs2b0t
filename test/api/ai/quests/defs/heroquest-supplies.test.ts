import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { Skills } from '#/bot/api/skills/Skills.js';

import { HERO_ID, HERO_NAMED } from '#/bot/api/ai/quests/defs/heroquest/areas.js';
import { disguiseOwned, disguiseStep } from '#/bot/api/ai/quests/defs/heroquest/blackarm.js';
import { eelLevelGate, eelStep } from '#/bot/api/ai/quests/defs/heroquest/eel.js';
import { combatKitStep, featherStep } from '#/bot/api/ai/quests/defs/heroquest/feather.js';
import { decide, heroquest, HERO_STAGE } from '#/bot/api/ai/quests/defs/heroquest/index.js';
import { snipeKitOwned, snipeKitStep, gardenFoodStep } from '#/bot/api/ai/quests/defs/heroquest/phoenix.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { heroSnapshot as snap } from './heroquest-snapshot.fixture.js';

function name(step: QuestStep | null): string {
    return JSON.stringify(step ?? {});
}

// Why: the food is one setting shared by every test file, and a file that runs later expects its default.
const chosenFood = QuestFood.name;
afterAll(() => { QuestFood.name = chosenFood; });

describe('the Black Arm disguise', () => {
    test('an empty pack buys the platebody first', () => {
        expect(name(disguiseStep(snap()))).toContain(HERO_NAMED.BLACK_PLATEBODY);
    });

    test('a bought piece is worn rather than bought again', () => {
        expect(disguiseStep(snap({ invIds: new Map([[HERO_ID.BLACK_PLATEBODY, 1]]) })))
            .toMatchObject({ kind: 'equip', item: HERO_NAMED.BLACK_PLATEBODY });
    });

    test('a banked piece is withdrawn', () => {
        expect(disguiseStep(snap({ bankIds: new Map([[HERO_ID.BLACK_PLATEBODY, 1]]) })))
            .toMatchObject({ kind: 'withdraw' });
    });

    test('all three worn is nothing left to do', () => {
        const worn = new Set([HERO_ID.BLACK_PLATEBODY, HERO_ID.BLACK_PLATELEGS, HERO_ID.BLACK_FULL_HELM]);
        expect(disguiseStep(snap({ wornIds: worn }))).toBeNull();
        expect(disguiseOwned(snap({ wornIds: worn }))).toBe(true);
    });
});

// Why: `World.restock` skips a null slot, so a shared shop that sells its last unit is a one-shot
// source, the legs list both stockists and the buy leg falls through to the second.
describe('the Black Arm platelegs', () => {
    test('the legs name both stockists', () => {
        const step = disguiseStep(snap({ wornIds: new Set([HERO_ID.BLACK_PLATEBODY]) }));
        expect(name(step)).toContain(HERO_NAMED.BLACK_PLATELEGS);
        expect(step).toMatchObject({ kind: 'custom' });
    });
});

describe('the Phoenix snipe kit', () => {
    test('an empty pack buys the bow first', () => {
        expect(name(snipeKitStep(snap()))).toContain(HERO_NAMED.OAK_LONGBOW);
    });

    test('a worn bow moves on to the arrows', () => {
        expect(name(snipeKitStep(snap({ wornIds: new Set([HERO_ID.OAK_LONGBOW]) }))))
            .toContain(HERO_NAMED.STEEL_ARROW);
    });

    test('bow and arrows worn is nothing left to do', () => {
        const worn = new Set([HERO_ID.OAK_LONGBOW, HERO_ID.STEEL_ARROW]);
        expect(snipeKitStep(snap({ wornIds: worn }))).toBeNull();
        expect(snipeKitOwned(snap({ wornIds: worn }))).toBe(true);
    });
});

// Why: each branch reads what is carried, so a restart anywhere in the chain picks it up where it
// stopped rather than starting the herb grind again.
describe('the lava eel chain', () => {
    test('a cooked eel anywhere ends the chain', () => {
        expect(eelStep(snap({ bankIds: new Map([[HERO_ID.LAVA_EEL, 1]]) }))).toBeNull();
    });

    test('a raw eel is cooked', () => {
        expect(name(eelStep(snap({ invIds: new Map([[HERO_ID.RAW_LAVA_EEL, 1]]) })))).toContain('cook');
    });

    test('an oiled rod with no bait buys bait', () => {
        expect(eelStep(snap({ invIds: new Map([[HERO_ID.OILY_ROD, 1]]) })))
            .toMatchObject({ kind: 'buy', item: HERO_NAMED.FISHING_BAIT });
    });

    // Why: the lava spots are behind `deepdungeondoor`, which opens only to the dusty key.
    test('an oiled rod with bait and no keys goes for the Jailer', () => {
        const step = eelStep(snap({ invIds: new Map([[HERO_ID.OILY_ROD, 1], [HERO_ID.FISHING_BAIT, 40]]) }));
        expect(name(step)).toContain('Jailer');
    });

    test('the jail key frees Velrak', () => {
        const step = eelStep(snap({
            invIds: new Map([[HERO_ID.OILY_ROD, 1], [HERO_ID.FISHING_BAIT, 40], [HERO_ID.JAIL_KEY, 1]])
        }));
        expect(name(step)).toContain('Velrak');
    });

    test('a banked dusty key is withdrawn rather than re-earned', () => {
        expect(eelStep(snap({
            invIds: new Map([[HERO_ID.OILY_ROD, 1], [HERO_ID.FISHING_BAIT, 40]]),
            bankIds: new Map([[HERO_ID.DUSTY_KEY, 1]])
        }))).toMatchObject({ kind: 'withdraw' });
    });

    test('an oiled rod with bait and the dusty key fishes', () => {
        const step = eelStep(snap({
            invIds: new Map([[HERO_ID.OILY_ROD, 1], [HERO_ID.FISHING_BAIT, 40], [HERO_ID.DUSTY_KEY, 1]])
        }));
        expect(name(step)).toContain('fish a lava eel');
    });

    test('oil plus a rod makes the oiled rod', () => {
        const step = eelStep(snap({ invIds: new Map([[HERO_ID.BLAMISH_OIL, 1], [HERO_ID.FISHING_ROD, 1]]) }));
        expect(name(step)).toContain('rub the blamish oil');
    });

    test('oil with no rod buys a rod', () => {
        expect(eelStep(snap({ invIds: new Map([[HERO_ID.BLAMISH_OIL, 1]]) })))
            .toMatchObject({ kind: 'buy', item: HERO_NAMED.FISHING_ROD });
    });

    test('an unfinished potion with no slime asks Gerrant for one', () => {
        expect(name(eelStep(snap({ invIds: new Map([[HERO_ID.HARRALANDER_VIAL, 1]]) })))).toContain('Gerrant');
    });

    test('an unfinished potion and slime makes the oil', () => {
        const step = eelStep(snap({ invIds: new Map([[HERO_ID.HARRALANDER_VIAL, 1], [HERO_ID.SLIME, 1]]) }));
        expect(name(step)).toContain('mix the slime');
    });

    test('a clean harralander with no vial buys one', () => {
        expect(eelStep(snap({ invIds: new Map([[HERO_ID.HARRALANDER, 1]]) })))
            .toMatchObject({ kind: 'buy', item: HERO_NAMED.VIAL_WATER });
    });

    test('a grimy herb is identified', () => {
        expect(name(eelStep(snap({ invIds: new Map([[HERO_ID.UNID_HARRALANDER, 1]]) })))).toContain('identify');
    });

    // Why: twenty-five level-13 druids add up with no food in the pack.
    test('an empty pack withdraws food before the druids', () => {
        QuestFood.name = 'Lobster';
        expect(eelStep(snap())).toMatchObject({ kind: 'withdraw' });
    });

    // Why: nothing sells harralander and it has no ground spawn, so the druids are the only source.
    test('a fed pack farms chaos druids', () => {
        QuestFood.name = 'Lobster';
        expect(name(eelStep(snap({ inv: new Map([['lobster', 16]]) })))).toContain('chaos druids');
    });
});

describe("food for the garden's Guard dogs", () => {
    const at = (x: number, z: number) => ({ x, z, level: 0 }) as QuestSnapshot['tile'];
    const held = (n: number, banked: number, over: Partial<QuestSnapshot> = {}) => {
        QuestFood.name = 'Lobster';
        return gardenFoodStep(snap({ combatLevel: 60, inv: new Map([['lobster', n]]), bank: new Map([['lobster', banked]]), ...over }));
    };

    test('is drawn below four, and left alone from there', () => {
        expect(held(1, 50)).toEqual({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 7 }] });
        expect(held(0, 5)).toEqual({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 5 }] });
        expect(held(4, 50)).toBeNull();
    });

    test('is asked for by name when neither the pack nor the bank has enough', () => {
        expect(held(1, 2)).toMatchObject({ kind: 'wait', reason: expect.stringContaining('4 Lobster') });
    });

    test('is nothing the dogs make an account of more than twice their level carry', () => {
        expect(held(0, 50, { combatLevel: 89 })).toBeNull();
        expect(held(0, 50, { combatLevel: 88 })).not.toBeNull();
        expect(held(0, 50, { combatLevel: undefined })).not.toBeNull();
    });

    test('never turns an account back that is past the panel', () => {
        for (const [x, z] of [[2786, 3190], [2781, 3195], [2781, 3197]] as const) {
            expect(held(0, 50, { tile: at(x, z) })).toBeNull();
        }
    });
});

describe('the lava eel level gate', () => {
    const levels = (over: Partial<{ herblore: number; fishing: number; cooking: number }> = {}) => ({ herblore: 25, fishing: 53, cooking: 53, ...over });

    test('below Herblore 25 the herb, vial and slime errands wait on the level', () => {
        for (const herblore of [3, 19, 20, 24]) {
            const step = eelStep(snap({ invIds: new Map([[HERO_ID.UNID_HARRALANDER, 1]]) }), levels({ herblore }));
            expect(step).toMatchObject({ kind: 'wait', reason: `the lava eel wants Herblore 25 (have ${herblore})` });
        }
        expect(eelStep(snap({ invIds: new Map([[HERO_ID.HARRALANDER_VIAL, 1]]) }), levels({ herblore: 10 }))).toMatchObject({ kind: 'wait' });
        expect(eelStep(snap(), levels({ herblore: 10 }))).toMatchObject({ kind: 'wait' });
    });

    test('below Fishing 53 or Cooking 53 nothing is walked for, and every short level is named', () => {
        const none = levels({ herblore: 10, fishing: 40, cooking: 52 });
        expect(eelStep(snap(), none)).toMatchObject({
            kind: 'wait', reason: 'the lava eel wants Herblore 25 (have 10), Fishing 53 (have 40), Cooking 53 (have 52)'
        });
        const rod = snap({ invIds: new Map([[HERO_ID.OILY_ROD, 1], [HERO_ID.FISHING_BAIT, 40]]) });
        expect(eelStep(rod, levels({ fishing: 52 }))).toMatchObject({ kind: 'wait', reason: 'the lava eel wants Fishing 53 (have 52)' });
        expect(eelStep(snap(), levels({ cooking: 52 }))).toMatchObject({ kind: 'wait', reason: 'the lava eel wants Cooking 53 (have 52)' });
    });

    test('a level behind the chain no longer gates it', () => {
        const oil = snap({ invIds: new Map([[HERO_ID.BLAMISH_OIL, 1], [HERO_ID.FISHING_ROD, 1]]) });
        expect(name(eelStep(oil, levels({ herblore: 10 })))).toContain('rub the blamish oil');
        const raw = snap({ bankIds: new Map([[HERO_ID.RAW_LAVA_EEL, 1]]) });
        expect(eelStep(raw, levels({ herblore: 10, fishing: 10 }))).toMatchObject({ kind: 'withdraw' });
        expect(eelStep(raw, levels({ cooking: 10 }))).toMatchObject({ kind: 'wait' });
        expect(eelStep(snap({ bankIds: new Map([[HERO_ID.LAVA_EEL, 1]]) }), levels({ cooking: 10 }))).toBeNull();
    });

    test('at the levels the unidentified herb is identified', () => {
        expect(name(eelStep(snap({ invIds: new Map([[HERO_ID.UNID_HARRALANDER, 1]]) }), levels()))).toContain('identify');
    });

    test('an unread level does not gate', () => {
        expect(eelLevelGate({ herblore: 0, fishing: 0, cooking: 0 }, { brew: true, fish: true })).toBeNull();
        expect(eelLevelGate(levels(), { brew: true, fish: true })).toBeNull();
    });
});

describe('the firebird feather chain', () => {
    beforeEach(() => { spyOn(Skills, 'level').mockReturnValue(50); });
    afterEach(() => mock.restore());
    test('a feather anywhere ends the chain', () => {
        expect(featherStep(snap({ bankIds: new Map([[HERO_ID.FEATHER, 1]]) }))).toBeNull();
    });

    test('without gloves it equips owned armour for the Ice Queen', () => {
        expect(featherStep(snap({ invIds: new Map([[1123, 1]]) }))).toEqual({ kind: 'equip', item: 'Adamant platebody' });
    });

    test('banked gloves are withdrawn rather than fought for', () => {
        expect(featherStep(snap({ bankIds: new Map([[HERO_ID.ICE_GLOVES, 1]]) })))
            .toMatchObject({ kind: 'withdraw' });
    });

    test('after the Ice Queen trip exhausts cooked salmon, refill from stocked food and retry', () => {
        spyOn(Quests, 'status').mockReturnValue('complete');
        const previous = QuestFood.name;
        try {
            QuestFood.name = 'Salmon';
            const invIds = new Map([[995, 8225], [1579, 1], [2149, 1], [1275, 1]]);
            const state = snap({
                stage: HERO_STAGE.BLACKARM_ARMBAND, attack: 60,
                tile: { x: 2721, z: 3493, level: 0 },
                wornIds: new Set([1165, 1305, 1127, 1540, 1093]),
                invIds, inv: new Map([['lava eel', 1]]),
                bankIds: new Map([[331, 907], [379, 4], [1901, 173], [1891, 1004], [2309, 409]]),
                bank: new Map([['raw salmon', 907], ['lobster', 4], ['chocolate slice', 173], ['cake', 1004], ['bread', 409]])
            });
            expect(decide(state)).toMatchObject({ kind: 'withdraw', items: [
                { id: 379, name: 'Lobster', qty: 4 }, { id: 1901, name: 'Chocolate slice', qty: 4 }
            ] });
            expect(heroquest.sustain?.foods).toContain('Chocolate slice');
            expect(heroquest.sustain?.foods).not.toContain('Lava eel');
            invIds.set(379, 4);
            invIds.set(1901, 4);
            expect(decide(state)).toMatchObject({ kind: 'custom', name: 'kill the Ice Queen for her gloves' });
        } finally {
            QuestFood.name = previous;
        }
    });

    test('the Ice Queen kit only draws the missing rations', () => {
        expect(featherStep(snap({
            wornIds: new Set([1113, 1079, 1303]),
            invIds: new Map([[1265, 1], [379, 6]]), inv: new Map([['lobster', 6]]),
            bankIds: new Map([[379, 20]])
        }))).toMatchObject({ kind: 'withdraw', items: [{ id: 379, qty: 2 }] });
    });

    test('raw fish alone sends the Ice Queen kit back to food preparation', () => {
        expect(featherStep(snap({
            wornIds: new Set([1113, 1079, 1303]),
            invIds: new Map([[1265, 1]]), bankIds: new Map([[331, 907]])
        }))).toMatchObject({ kind: 'wait', prepareFood: { count: 8 } });
    });

    test('kitted and fed, it goes for the Ice Queen', () => {
        QuestFood.name = 'Lobster';
        const step = featherStep(snap({
            wornIds: new Set([1113, 1079, 1303]),
            invIds: new Map([[1265, 1], [379, 12]]),
            inv: new Map([['lobster', 12]])
        }));
        expect(name(step)).toContain('Ice Queen');
    });

    test('the Ice Queen gets ten food, and only the shortfall is drawn', () => {
        QuestFood.name = 'Lobster';
        const fed = (held: number, banked: number) => featherStep(snap({
            wornIds: new Set([1113, 1079, 1303]),
            invIds: new Map([[1265, 1]]),
            inv: new Map([['lobster', held]]),
            bank: new Map([['lobster', banked]])
        }));
        expect(fed(8, 50)).toEqual({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 2 }] });
        expect(fed(0, 50)).toEqual({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 10 }] });
        expect(name(fed(10, 50))).toContain('Ice Queen');
        expect(name(fed(8, 0))).toContain('Ice Queen');
        expect(fed(7, 0)).toMatchObject({ kind: 'withdraw' });
    });

    // Why: Entrana's monks refuse every `armour_*` and `weapon_*` category; the gloves carry none.
    test('holding the gloves, a full pack is banked before the ferry', () => {
        expect(featherStep(snap({
            invIds: new Map([[HERO_ID.ICE_GLOVES, 1]]),
            inv: new Map([['ice gloves', 1], ['rune longsword', 1]])
        }))).toMatchObject({ kind: 'deposit' });
    });

    test('a stripped pack sails', () => {
        const step = featherStep(snap({
            invIds: new Map([[HERO_ID.ICE_GLOVES, 1]]),
            inv: new Map([['ice gloves', 1], ['coins', 1000]])
        }));
        expect(name(step)).toContain('Entrana');
    });

    // Why: the engine lower-cases `worn`, so a display-cased comparison strips forever.
    test('the gloves alone are not something to strip', () => {
        const step = featherStep(snap({
            invIds: new Map([[HERO_ID.ICE_GLOVES, 1]]),
            inv: new Map([['ice gloves', 1]]),
            worn: new Set(['ice gloves']),
            wornIds: new Set([HERO_ID.ICE_GLOVES])
        }));
        expect(name(step)).toContain('Entrana');
    });

    test('worn armour is stripped before the ferry', () => {
        const step = featherStep(snap({
            invIds: new Map([[HERO_ID.ICE_GLOVES, 1]]),
            inv: new Map([['ice gloves', 1]]),
            worn: new Set(['rune platelegs']),
            wornIds: new Set([1079])
        }));
        expect(name(step)).toContain('strip');
    });

    test('on the island it takes the feather', () => {
        const step = featherStep(snap({
            invIds: new Map([[HERO_ID.ICE_GLOVES, 1]]),
            inv: new Map([['ice gloves', 1]]),
            tile: { x: 2847, z: 3387, level: 0 } as QuestSnapshot['tile']
        }));
        expect(name(step)).toContain('feather');
    });

    test('holding the feather on the island, it sails home', () => {
        const step = featherStep(snap({
            invIds: new Map([[HERO_ID.FEATHER, 1]]),
            tile: { x: 2847, z: 3387, level: 0 } as QuestSnapshot['tile']
        }));
        expect(name(step)).toContain('sail back');
    });

    test('uses the owned skirt for the Ice Queen, including when platelegs are banked', () => {
        const kit = { wornIds: new Set([1113, 1303]) };
        expect(combatKitStep(snap({ ...kit, bankIds: new Map([[1093, 1]]) })))
            .toMatchObject({ kind: 'withdraw', items: [{ id: 1093, name: 'Rune plateskirt', qty: 1 }] });
        expect(combatKitStep(snap({ ...kit, invIds: new Map([[1093, 1]]), bankIds: new Map([[1079, 1]]) })))
            .toEqual({ kind: 'equip', item: 'Rune plateskirt' });
        expect(combatKitStep(snap({ wornIds: new Set([1113, 1303, 1093]), bankIds: new Map([[1079, 1]]) }))).toBeNull();
    });

    test('withdraws a stronger wearable body from the bank and skips missing armour slots', () => {
        const kit = { wornIds: new Set([1113, 1303]), bankIds: new Map([[3140, 1]]) };
        expect(combatKitStep(snap({ ...kit, defence: 60 }))).toMatchObject({ kind: 'withdraw', items: [{ id: 3140 }] });
        expect(combatKitStep(snap({ ...kit, defence: 59 }))).toBeNull();
    });

    test('only buys a weapon when no usable weapon is owned', () => {
        expect(name(combatKitStep(snap()))).toContain('buy 1× Rune longsword');
        expect(name(combatKitStep(snap({ attack: 15 })))).toContain('buy 1× Iron scimitar');
        expect(combatKitStep(snap({ bankIds: new Map([[1333, 1]]) }))).toMatchObject({ kind: 'withdraw', items: [{ id: 1333 }] });
        expect(combatKitStep(snap({ wornIds: new Set([1113, 1079, 1303]) }))).toBeNull();
    });
});


test('the Ice Queen leg withdraws a banked pickaxe without replacing the combat weapon', () => {
    const level = spyOn(Skills, 'level').mockReturnValue(50);
    try {
        expect(featherStep(snap({ wornIds: new Set([1113, 1079, 1303]), bankIds: new Map([[1275, 1]]) })))
            .toMatchObject({ kind: 'withdraw', items: [{ name: 'Rune pickaxe', qty: 1, id: 1275 }] });
    } finally { level.mockRestore(); }
});

test('the Ice Queen leg acquires a free bronze pickaxe when none is owned', () => {
    const level = spyOn(Skills, 'level').mockReturnValue(50);
    try {
        expect(featherStep(snap({ wornIds: new Set([1113, 1079, 1303]) })))
            .toMatchObject({ kind: 'grabGround', item: 'Bronze pickaxe', waitIfMissing: true });
    } finally { level.mockRestore(); }
});

test('the Ice Queen leg reports the Mining requirement before buying equipment', () => {
    const level = spyOn(Skills, 'level').mockReturnValue(49);
    try {
        expect(featherStep(snap())).toMatchObject({ kind: 'wait', reason: expect.stringContaining('50 Mining') });
    } finally { level.mockRestore(); }
});

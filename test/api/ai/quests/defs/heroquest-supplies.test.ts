import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { Skills } from '#/bot/api/skills/Skills.js';

import { HERO_ID, HERO_NAMED } from '#/bot/api/ai/quests/defs/heroquest/areas.js';
import { disguiseOwned, disguiseStep } from '#/bot/api/ai/quests/defs/heroquest/blackarm.js';
import { eelStep } from '#/bot/api/ai/quests/defs/heroquest/eel.js';
import { combatKitStep, featherStep } from '#/bot/api/ai/quests/defs/heroquest/feather.js';
import { decide, heroquest, HERO_STAGE } from '#/bot/api/ai/quests/defs/heroquest/index.js';
import { snipeKitOwned, snipeKitStep } from '#/bot/api/ai/quests/defs/heroquest/phoenix.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { heroSnapshot as snap } from './heroquest-snapshot.fixture.js';

const configuredFood = QuestFood.name;
afterEach(() => { QuestFood.name = configuredFood; });

function name(step: QuestStep | null): string {
    return JSON.stringify(step ?? {});
}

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


describe('the fights of the lava eel and the feather by level', () => {
    const LOW = { attack: 30, strength: 30, defence: 30, hitpoints: 33, prayerLevel: 1, prayer: 1, magic: 13 };
    const HIGH = { attack: 80, strength: 80, defence: 80, hitpoints: 80, prayerLevel: 60, prayer: 60, magic: 1 };
    const RUNES = new Map([['mind rune', 400], ['air rune', 1200], ['fire rune', 1600]]);
    const KEYLESS = new Map([[HERO_ID.OILY_ROD, 1], [HERO_ID.FISHING_BAIT, 40]]);

    beforeEach(() => { spyOn(Skills, 'level').mockReturnValue(50); QuestFood.name = 'Lobster'; });
    afterEach(() => mock.restore());

    test('an account that would lose to the Jailer packs Strike runes, and shoots him with them', () => {
        expect(eelStep(snap({ ...LOW, invIds: KEYLESS }))).toMatchObject({ kind: 'buy' });
        expect(name(eelStep(snap({ ...LOW, invIds: KEYLESS, inv: RUNES })))).toContain('kill the Jailer');
    });

    test('under 55 hitpoints food comes along past the demons, and is made up before the deep dungeon', () => {
        const LOBSTER = 379;
        const larder = new Map([[LOBSTER, 20]]);
        const rations = { kind: 'withdraw', items: [{ id: LOBSTER, name: 'Lobster', qty: 8 }] };
        const keyed = new Map([...KEYLESS, [HERO_ID.DUSTY_KEY, 1]]);
        expect(eelStep(snap({ ...LOW, invIds: KEYLESS, inv: RUNES, bankIds: larder }))).toMatchObject(rations);
        expect(eelStep(snap({ ...LOW, invIds: keyed, bankIds: larder }))).toMatchObject(rations);
        expect(name(eelStep(snap({ ...LOW, invIds: new Map([...keyed, [LOBSTER, 3]]), bankIds: larder })))).toContain('fish a lava eel');
        expect(name(eelStep(snap({ ...LOW, hitpoints: 55, invIds: keyed, bankIds: larder })))).toContain('fish a lava eel');
    });

    test('a pack cleared for the runes keeps that food, whatever it is', () => {
        const pack = { inv: new Map([['trout', 8], ['bronze sword', 1]]), invIds: new Map([...KEYLESS, [333, 8], [1277, 1]]), freeSlots: 0 };
        expect(eelStep(snap({ ...LOW, ...pack }))).toMatchObject({ kind: 'deposit', exactKeep: true, keep: expect.arrayContaining(['trout', 'oily fishing rod']) });
    });

    test('a strong one puts on its own kit and goes', () => {
        expect(eelStep(snap({ ...HIGH, invIds: KEYLESS, bankIds: new Map([[1333, 1]]) }))).toMatchObject({ kind: 'withdraw', items: [{ id: 1333 }] });
        expect(name(eelStep(snap({ ...HIGH, invIds: KEYLESS, wornIds: new Set([1333]) })))).toContain('kill the Jailer');
    });

    test('the Ice Queen is shot by an account that would lose to her, with the pickaxe and food for the way', () => {
        const pack = new Map([...RUNES, ['lobster', 8]]);
        expect(featherStep(snap(LOW))).toMatchObject({ kind: 'buy' });
        expect(featherStep(snap({ ...LOW, inv: RUNES }))).toMatchObject({ kind: 'grabGround', item: 'Bronze pickaxe' });
        expect(featherStep(snap({ ...LOW, inv: RUNES, invIds: new Map([[1265, 1]]), bankIds: new Map([[379, 20]]) }))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 8 }] });
        expect(name(featherStep(snap({ ...LOW, inv: pack, invIds: new Map([[1265, 1]]) })))).toContain('shoot the Ice Queen');
    });

    test('a pack cleared for her runes keeps the pickaxe', () => {
        expect(featherStep(snap({ ...LOW, inv: new Map([['rune pickaxe', 1], ['bronze sword', 1]]), invIds: new Map([[1275, 1], [1277, 1]]), freeSlots: 0 })))
            .toMatchObject({ kind: 'deposit', exactKeep: true, keep: expect.arrayContaining(['rune pickaxe', 'lobster']) });
    });

    test('and fought by hand by one whose kit wins', () => {
        const worn = new Set([1113, 1079, 1303]);
        const pack = { inv: new Map([['lobster', 20]]), invIds: new Map([[1265, 1]]) };
        expect(name(featherStep(snap({ ...HIGH, ...pack, wornIds: worn })))).toContain('kill the Ice Queen');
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

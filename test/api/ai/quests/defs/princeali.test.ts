import { describe, expect, test } from 'bun:test';

import { PA_ITEM, PA_TILE } from '#/bot/api/ai/quests/defs/princeali/areas.js';
import { PRINCE_STAGE } from '#/bot/api/ai/quests/defs/princeali/journal.js';
import { decide, princeali } from '#/bot/api/ai/quests/defs/princeali/index.js';
import { questPreparationRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { resolveSustainPolicy, selectSustainConsumable } from '#/bot/scripts/AIOQuester/AIOQuesterLogic.js';

const I = PA_ITEM;
const S = PRINCE_STAGE;
const RICH: [number, number][] = [[I.COINS.id, 2_000_000]];
const PURSE: [number, number][] = [[I.COINS.id, 1000]];
const DISGUISE: [number, number][] = [[I.BLOND_WIG.id, 1], [I.PINK_SKIRT.id, 1], [I.PASTE.id, 1]];

const snap = (
    stage: number | undefined,
    invIds: [number, number][] = [],
    bankIds: [number, number][] = RICH,
    extra: Partial<QuestSnapshot> = {}
): QuestSnapshot => ({
    journal: stage === S.COMPLETE ? 'complete' : 'inProgress',
    inv: new Map(),
    invIds: new Map(invIds),
    worn: new Set(),
    wornIds: new Set(),
    noProgress: 0,
    bankCoins: 0,
    bank: new Map(),
    bankIds: new Map(bankIds),
    bankKnown: true,
    stage,
    progress: stage === undefined ? undefined : { stage, flags: new Set() },
    ...extra
});

/** Everything the quest needs in the pack, so PREP falls through to the stage logic. */
const kitted = (stage: number, extra: [number, number][] = []): QuestSnapshot =>
    snap(stage, [
        ...PURSE,
        ...DISGUISE,
        [I.PRINCE_KEY.id, 1],
        [I.ROPE.id, 2],
        [I.BEER.id, 3],
        [I.JUG_OF_WATER.id, 1],
        ...extra
    ]);

describe('module shape', () => {
    test('declares the Draynor bank at level 0', () => {
        expect(princeali.bank).toMatchObject({ x: 3093, z: 3243, level: 0 });
    });

    test('owns its own inventory and reads progress, with no gather map', () => {
        expect(princeali.ownsInventory).toBe(true);
        expect(princeali.readProgress).toBeDefined();
        expect(princeali.gather).toBeUndefined();
    });

    test('every record item is acquirable, so eligibility never blocks the quest', () => {
        expect(princeali.record.items.length).toBeGreaterThan(0);
        for (const item of princeali.record.items) {
            expect(item.kind).toBe('acquirable');
        }
    });

    test('the record keeps coins, or every dialogue purchase parks', () => {
        expect(princeali.record.items.map(item => item.name.toLowerCase())).toContain('coins');
    });

    test('three quest points', () => {
        expect(princeali.record.questPoints).toBe(3);
    });
});

describe('lifecycle', () => {
    test('an unloaded journal waits — it is not notStarted', () => {
        expect(decide(snap(undefined, [], RICH, { journal: 'unknown' })).kind).toBe('wait');
    });

    test('a loaded journal with no readable stage waits', () => {
        expect(decide(snap(undefined)).kind).toBe('wait');
    });

    test('stage 0 -> Hassan', () => {
        const step = decide(snap(S.NOT_STARTED, PURSE));
        expect(step.kind === 'talk' && step.stop.npc).toBe('Hassan');
    });

    test('stage 10 -> Osman', () => {
        const step = decide(snap(S.STARTED, PURSE));
        expect(step.kind === 'talk' && step.stop.npc).toBe('Osman');
    });

    test('stage 100 -> Hassan for the reward', () => {
        const step = decide(snap(S.SAVED));
        expect(step.kind === 'talk' && step.stop.npc).toBe('Hassan');
    });

    test('stage 110 and a complete journal are both done', () => {
        expect(decide(snap(S.COMPLETE)).kind).toBe('done');
        expect(decide(snap(S.SAVED, [], RICH, { journal: 'complete' })).kind).toBe('done');
    });
});

describe('the purse comes before anything that walks', () => {
    test('an unseen bank is scanned first, even at stage 0', () => {
        const s = snap(S.NOT_STARTED, [], RICH, { bankKnown: false });
        expect(decide(s).kind).toBe('scanBank');
    });

    // Al-Kharid is reachable only through the 10gp toll gate or the Shantay Pass, and
    // the walker pre-avoids a crossing it cannot pay for.
    test('stage 0 with an empty purse withdraws coins before walking to Hassan', () => {
        const step = decide(snap(S.NOT_STARTED));
        expect(step.kind === 'withdraw' && step.items[0].name).toBe('Coins');
    });

    test('stage 10 with an empty purse withdraws coins before walking to Osman', () => {
        const step = decide(snap(S.STARTED));
        expect(step.kind === 'withdraw' && step.items[0].name).toBe('Coins');
    });

    test('stage 100 does not need coins — the gate is free once the prince is out', () => {
        const step = decide(snap(S.SAVED, [], []));
        expect(step.kind === 'talk' && step.stop.npc).toBe('Hassan');
    });

    test('no coins anywhere at stage 20 is an honest wait, never a loop', () => {
        expect(decide(snap(S.SPOKEN_OSMAN, [], [])).kind).toBe('wait');
    });
});

describe('stage 20 route order', () => {
    test('with coins, the first leg is the Al-Kharid bar', () => {
        const step = decide(snap(S.SPOKEN_OSMAN, PURSE));
        expect(step.kind === 'buy' && step.item).toBe('Bronze bar');
        expect(step.kind === 'buy' && step.shop.npc).toBe('Shantay');
    });

    test('then the water, on the same Shantay trip', () => {
        const step = decide(snap(S.SPOKEN_OSMAN, [...PURSE, [I.BRONZE_BAR.id, 1]]));
        expect(step.kind === 'buy' && step.item).toBe('Jug of water');
        expect(step.kind === 'buy' && step.shop.npc).toBe('Shantay');
    });

    test('then Lumbridge, before Varrock and before the west', () => {
        const step = decide(snap(S.SPOKEN_OSMAN, [...PURSE, [I.BRONZE_BAR.id, 1], [I.JUG_OF_WATER.id, 2]]));
        expect(step.kind === 'buy' && step.shop.npc).toBe('Shop keeper');
    });

    test('everything held -> Leela hands the key over and promotes the stage', () => {
        const step = decide(kitted(S.SPOKEN_OSMAN));
        expect(step.kind === 'custom' && step.name).toContain('Leela');
    });
});

describe('stage 20 resumability', () => {
    test('a soft clay in the pack routes to Lady Keli, not back to the mine', () => {
        const step = decide(
            snap(S.SPOKEN_OSMAN, [...PURSE, ...DISGUISE, [I.SOFT_CLAY.id, 1], [I.BRONZE_BAR.id, 1], [I.ROPE.id, 2], [I.BEER.id, 3], [I.JUG_OF_WATER.id, 1]])
        );
        expect(step.kind === 'talk' && step.stop.npc).toBe('Lady Keli');
    });

    test('a print plus a bar routes to the forge-and-collect', () => {
        const step = decide(
            snap(S.SPOKEN_OSMAN, [...PURSE, ...DISGUISE, [I.KEY_PRINT.id, 1], [I.BRONZE_BAR.id, 1], [I.ROPE.id, 2], [I.BEER.id, 3], [I.JUG_OF_WATER.id, 1]])
        );
        expect(step.kind === 'custom' && step.name).toContain('Osman');
    });

    test('a banked key is withdrawn rather than re-forged', () => {
        const step = decide(
            snap(
                S.SPOKEN_OSMAN,
                [...PURSE, ...DISGUISE, [I.ROPE.id, 2], [I.BEER.id, 3], [I.JUG_OF_WATER.id, 1]],
                [...RICH, [I.PRINCE_KEY.id, 1]]
            )
        );
        expect(step.kind === 'withdraw' && step.items.some(item => item.id === I.PRINCE_KEY.id)).toBe(true);
    });

    test('a plain wig plus dye routes to dyeing it, not to Ned for another wig', () => {
        const step = decide(
            snap(S.SPOKEN_OSMAN, [
                ...PURSE,
                [I.BRONZE_BAR.id, 1],
                [I.JUG_OF_WATER.id, 2],
                [I.TINDERBOX.id, 1],
                [I.PINK_SKIRT.id, 1],
                [I.CLAY.id, 1],
                [I.REDBERRIES.id, 1],
                [I.POT_OF_FLOUR.id, 1],
                [I.BEER.id, 3],
                [I.ASHES.id, 1],
                [I.PLAIN_WIG.id, 1],
                [I.YELLOW_DYE.id, 1]
            ])
        );
        expect(step.kind).toBe('custom');
        expect(step.kind === 'custom' && step.name).toContain('dye');
    });

    // The west cluster is walked before Draynor, so the pickaxe leg has to come
    // before the wig legs even though the wig is what the quest is waiting on.
    test('the route reaches the pickaxe before the Draynor crafting', () => {
        const step = decide(
            snap(S.SPOKEN_OSMAN, [...PURSE, [I.BRONZE_BAR.id, 1], [I.JUG_OF_WATER.id, 2], [I.TINDERBOX.id, 1], [I.PLAIN_WIG.id, 1], [I.YELLOW_DYE.id, 1], [I.PINK_SKIRT.id, 1]])
        );
        expect(step.kind === 'grabGround' && step.item).toBe('Bronze pickaxe');
    });
});

describe('stages 30 through 50', () => {
    test('30 -> Joe', () => {
        const step = decide(kitted(S.PREP_FINISHED));
        expect(step.kind === 'talk' && step.stop.npc).toBe('Joe');
    });

    test('40 -> the break-in', () => {
        const step = decide(kitted(S.GUARD_DRUNK));
        expect(step.kind === 'custom' && step.name).toContain('Keli');
    });

    test('50 -> the break-in', () => {
        const step = decide(kitted(S.TIED_KELI));
        expect(step.kind === 'custom' && step.name).toContain('Keli');
    });

    test('30 short of beer buys more rather than talking to Joe empty-handed', () => {
        const step = decide(snap(S.PREP_FINISHED, [...PURSE, ...DISGUISE, [I.PRINCE_KEY.id, 1], [I.ROPE.id, 1]]));
        expect(step.kind === 'talk' && step.stop.npc).toBe('Bartender');
    });
});

describe('jail supplies', () => {
    const respawn = snap(S.GUARD_DRUNK, [
        [1275, 1], [552, 1], [954, 2], [995, 913], [2418, 1], [2424, 1],
        [1935, 1], [590, 1], [1735, 1], [2419, 1], [1013, 1]
    ], [[995, 4037143], [1917, 11], [1891, 3], [2309, 3], [1901, 2], [315, 98], [333, 252], [329, 179]], {
        tile: { x: 3222, z: 3216, level: 0 }, freeSlots: 16
    });

    test('draws banked food before returning from Lumbridge with the intact jailbreak kit', () => {
        expect(decide(respawn)).toMatchObject({ kind: 'withdraw', items: [{ id: 329, name: 'Salmon', qty: 8 }] });
        const invIds = new Map(respawn.invIds).set(329, 7);
        expect(decide({ ...respawn, invIds }).kind).toBe('custom');
    });

    test('the host can eat the banked salmon at low HP with lobster configured', () => {
        const { foods } = resolveSustainPolicy('Lobster', princeali.sustain);
        const salmon = { name: 'Salmon', actions: () => ['Eat'] };
        expect(selectSustainConsumable([salmon], foods, 4, 10)?.action).toBe('Eat');
    });

    test('fills the available slots from mixed stock in one bank trip', () => {
        const bankIds = new Map([[329, 1], [333, 252]]);
        expect(decide({ ...respawn, bankIds, freeSlots: 3 })).toMatchObject({
            kind: 'withdraw', items: [{ id: 329, qty: 1 }, { id: 333, qty: 2 }]
        });
        expect(decide({ ...respawn, freeSlots: 0 }).kind).toBe('custom');
    });

    test('stocks up before Joe but never leaves the jail to refill during the rescue', () => {
        const beforeJoe = { ...kitted(S.PREP_FINISHED), tile: PA_TILE.LEELA, bankIds: respawn.bankIds };
        expect(decide(beforeJoe).kind).toBe('withdraw');
        expect(decide({ ...respawn, tile: PA_TILE.JOE }).kind).toBe('custom');
        expect(decide({ ...kitted(S.TIED_KELI), tile: PA_TILE.CELL, bankIds: respawn.bankIds }).kind).toBe('custom');
    });

    test('skips the detour above guard aggression level or without banked food', () => {
        expect(decide({ ...respawn, combatLevel: 51 }).kind).toBe('custom');
        expect(decide({ ...respawn, bankIds: new Map() }).kind).toBe('custom');
        expect(questPreparationRequest(princeali, 'Lobster', 'inProgress')?.food).toBeUndefined();
    });
});

describe('stages 30 through 50 recover a lost disguise instead of parking', () => {
    // Dying at stage 40 drops the non-tradeable quest items. The issue asks for
    // resumability from any point, so the prep legs have to run here too.
    test('a lost paste at stage 40 goes shopping, it does not wait', () => {
        const step = decide(
            snap(S.GUARD_DRUNK, [...PURSE, [I.BLOND_WIG.id, 1], [I.PINK_SKIRT.id, 1], [I.PRINCE_KEY.id, 1], [I.ROPE.id, 1]])
        );
        expect(step.kind).not.toBe('wait');
        expect(step.kind).not.toBe('done');
    });

    test('a lost wig at stage 50 rebuilds it from wool', () => {
        const step = decide(
            snap(S.TIED_KELI, [...PURSE, [I.PINK_SKIRT.id, 1], [I.PASTE.id, 1], [I.PRINCE_KEY.id, 1], [I.ROPE.id, 1]])
        );
        expect(step.kind).not.toBe('wait');
    });

    test('a lost key at stage 40 asks Leela to replace it, never Osman', () => {
        const step = decide(snap(S.GUARD_DRUNK, [...PURSE, ...DISGUISE, [I.ROPE.id, 1]]));
        expect(step.kind === 'custom' && step.name).toContain('Leela');
        expect(step.kind === 'custom' && step.name).not.toContain('Osman');
    });

    test('a lost rope at stage 50 buys another from Ned', () => {
        const step = decide(snap(S.TIED_KELI, [...PURSE, ...DISGUISE, [I.PRINCE_KEY.id, 1]]));
        expect(step.kind === 'custom' && step.name).toBe('ask Ned for a rope');
    });

    test('no clay is mined at stage 40 — Osman would refuse the print', () => {
        const step = decide(snap(S.GUARD_DRUNK, [...PURSE, ...DISGUISE, [I.PRINCE_KEY.id, 1], [I.ROPE.id, 1], [I.PICKAXE.id, 1]]));
        expect(step.kind).not.toBe('mineRock');
    });
});

describe('every stage produces a step', () => {
    for (const stage of Object.values(S)) {
        test(`stage ${stage} never returns undefined`, () => {
            const step: QuestStep = decide(kitted(stage));
            expect(step.kind).toBeDefined();
        });
    }
});

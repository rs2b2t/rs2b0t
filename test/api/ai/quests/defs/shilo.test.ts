import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { combatGear, resetCombatGear } from '#/bot/api/ai/quests/defs/shilo/gear.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { SV_ITEM, inDolmenRoom, shiloArea } from '#/bot/api/ai/quests/defs/shilo/areas.js';
import { SV_STAGE, parseShiloJournal } from '#/bot/api/ai/quests/defs/shilo/journal.js';
import { decide, shilo } from '#/bot/api/ai/quests/defs/shilo/index.js';
import { evaluate } from '#/bot/api/ai/quests/EligibilityEvaluator.js';
import { flagValue, hasFlag } from '#/bot/api/ai/quests/engine/types.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { QuestLoadout } from '#/bot/api/ai/quests/gear.js';
import { itemName } from '#/bot/data/itemName.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import type { QuestProgress, QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { decisionSnapshot } from './decision-snapshot.fixture.js';

let restoreLoadout: () => void;
beforeEach(() => {
    restoreLoadout = stubProps(QuestLoadout, { current: null });
    resetCombatGear();
});
afterEach(() => {
    restoreLoadout();
    resetCombatGear();
});

const at = (x: number, z: number, level = 0) => ({ x, z, level });

const KARAMJA = at(2809, 3086);
const MAINLAND = at(2616, 3332);

function progress(stage: number, flags: string[] = []): QuestProgress {
    // The parser emits one counted flag of each kind, so defaults are only
    // filled in when the caller has not named its own.
    const counted = ['bones-placed', 'naza'].filter(key => !flags.some(f => f.startsWith(key + ':')));
    return { stage, flags: new Set([...counted.map(key => `${key}:0`), ...flags]) };
}

function snapshot(o: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return decisionSnapshot(KARAMJA, o);
}

/** Everything the quest cannot buy on Karamja, so `provision` stays out of the way. */
const PROVISIONED = new Map<number, number>([
    [SV_ITEM.COINS.id, 5000],
    [SV_ITEM.BONES.id, 3]
]);

/** Scimitar, chainbody, platelegs, full helm and kiteshield. */
const RUNE = [1333, 1113, 1079, 1163, 1201];

/** The configured food is Trout by default, so a Lobster bank proves the fallback. */
const FOOD_BANK = new Map<string, number>([['lobster', 20]]);

function carrying(...pairs: [number, number][]): Map<number, number> {
    return new Map([...PROVISIONED, ...pairs]);
}

const name = (s: ReturnType<typeof decide>): string => (s.kind === 'custom' ? s.name : s.kind);

const withdrawn = (s: ReturnType<typeof decide>) => (s.kind === 'withdraw' ? s.items : null);

describe('shiloArea', () => {
    test('classifies each sealed pocket by a tile inside it', () => {
        expect(shiloArea(at(2898, 9401))).toBe('ahZaRhoonNorth');
        expect(shiloArea(at(2888, 9283))).toBe('ahZaRhoonSouth');
        expect(shiloArea(at(2760, 9389))).toBe('berviriusTomb');
        expect(shiloArea(at(2929, 9525))).toBe('rashEntry');
        expect(shiloArea(at(2929, 9515))).toBe('rashLedge');
        expect(shiloArea(at(2928, 9511))).toBe('rashInner');
        expect(shiloArea(at(2852, 2954))).toBe('shiloVillage');
    });

    test('the ledge between the gate and the rocks is its own area', () => {
        // Collapsing it into either neighbour makes the gate open and re-open forever.
        expect(shiloArea(at(2929, 9516))).toBe('rashEntry');
        expect(shiloArea(at(2929, 9515))).toBe('rashLedge');
        expect(shiloArea(at(2928, 9512))).toBe('rashLedge');
        expect(shiloArea(at(2928, 9511))).toBe('rashInner');
        expect(shiloArea(at(2892, 9487))).toBe('rashInner');
        expect(shiloArea(at(2892, 9480))).toBe('rashInner');
    });

    test('the east jungle and Tai Bwo Wannai are one open region', () => {
        expect(shiloArea(at(2921, 2999))).toBe('karamja');
        expect(shiloArea(at(2916, 3090))).toBe('karamja');
        expect(shiloArea(KARAMJA)).toBe('karamja');
        expect(shiloArea(MAINLAND)).toBe('karamja');
    });

    test('a null tile is unknown, never a default area', () => {
        expect(shiloArea(null)).toBe('unknown');
        expect(shiloArea(undefined)).toBe('unknown');
    });
});

describe('parseShiloJournal', () => {
    test('not started', () => {
        expect(parseShiloJournal('@dbl@I can start this quest by speaking to @dre@Mosol Rei@dbl@')?.stage)
            .toBe(SV_STAGE.NOT_STARTED);
    });

    test('complete', () => {
        expect(parseShiloJournal('@red@QUEST COMPLETE!')?.stage).toBe(SV_STAGE.COMPLETE);
    });

    test('started, looking for Ah Za Rhoon', () => {
        const p = parseShiloJournal([
            '@str@I spoke to Mosol Rei in South Karamja, and have agreed to|',
            "@str@help his village. He gave me a 'Wampum belt'.|",
            "|@dbl@I need to find the location of '@dre@Ah Za Rhoon@dbl@'."
        ]);
        expect(p?.stage).toBe(SV_STAGE.STARTED);
    });

    test('each mound step outranks the history above it', () => {
        const found = ["@str@I need to find the location of 'Ah Za Rhoon'.|"];
        expect(parseShiloJournal([
            ...found,
            "@dbl@I've found a @dre@mound of earth@dbl@ in the jungle which seems curious."
        ])?.stage).toBe(SV_STAGE.SEARCHED_MOUND);
        expect(parseShiloJournal([
            ...found,
            "@str@I've found a mound of earth in the jungle which seems|",
            "@str@curious. I've used a spade to excavate the mound of earth.|"
        ])?.stage).toBe(SV_STAGE.DUG_MOUND);
        expect(parseShiloJournal([
            ...found,
            "@str@I've used a spade to excavate the mound of earth.|",
            '@str@I illuminated the fissure and saw it was a long way down.|'
        ])?.stage).toBe(SV_STAGE.LIT_MOUND);
        expect(parseShiloJournal([
            ...found,
            '@str@I illuminated the fissure and saw it was a long way down.|',
            '@str@I attached a rope to the start of the fissure.|'
        ])?.stage).toBe(SV_STAGE.ROPED_MOUND);
    });

    test('the cavern block reports which scrolls have been read', () => {
        const p = parseShiloJournal([
            '@str@I climbed down the rope into some sort of underground cavern|',
            '@str@system, I need to identify this place.|',
            "@str@I've read the tattered scroll, it gives details about Bervirius|",
            "@str@who was Rashiliyia's son.|"
        ]);
        expect(p?.stage).toBe(SV_STAGE.ENTERED_AH_ZA_RHOON);
        expect(hasFlag(p, 'read-tattered')).toBe(true);
        expect(hasFlag(p, 'read-crumpled')).toBe(false);
        expect(hasFlag(p, 'pommel-taken')).toBe(false);
    });

    test('searching the Bervirius dolmen is the pommel flag, and does not move the stage', () => {
        const p = parseShiloJournal([
            '@str@I climbed down the rope into some sort of underground cavern|',
            '@str@I searched the dolmen in Bervirius tomb and found a crystal,|',
            '@str@some notes and a bone sword pommel.|'
        ]);
        expect(p?.stage).toBe(SV_STAGE.ENTERED_AH_ZA_RHOON);
        expect(hasFlag(p, 'pommel-taken')).toBe(true);
    });

    test('the bone lock line is the found-door flag', () => {
        const p = parseShiloJournal([
            '@str@I climbed down the rope into some sort of underground cavern|',
            '@str@I searched the dolmen in Bervirius tomb and found a crystal,|',
            "@str@I've found a door in the jungle to the North of Ah Za Rhoon|",
            '@str@which I cannot get past. The lock is made out of bone!|'
        ]);
        expect(hasFlag(p, 'found-door')).toBe(true);
        expect(p?.stage).toBe(SV_STAGE.ENTERED_AH_ZA_RHOON);
    });

    test('the bone key line moves the stage past the carved doors', () => {
        const p = parseShiloJournal([
            "@str@I've found a door in the jungle to the North of Ah Za Rhoon|",
            '@str@which I cannot get past. The lock is made out of bone! I|',
            '@str@made a bone key from the bone shard that Zadimus gave|',
            '@str@me and I managed to get past the door.|'
        ]);
        expect(p?.stage).toBe(SV_STAGE.UNLOCKED_RASH_TOMB);
    });

    test('partial bone placements are counted', () => {
        const one = parseShiloJournal([
            '@str@I made a bone key from the bone shard that Zadimus gave|',
            "@dbl@I've placed one @dre@bone@dbl@ in one of the @dre@recesses@dbl@.|"
        ]);
        expect(one?.stage).toBe(SV_STAGE.UNLOCKED_RASH_TOMB);
        expect(flagValue(one, 'bones-placed')).toBe(1);

        const two = parseShiloJournal([
            '@str@I made a bone key from the bone shard that Zadimus gave|',
            "@dbl@I've placed two @dre@bones@dbl@ in the door @dre@recesses@dbl@.|"
        ]);
        expect(flagValue(two, 'bones-placed')).toBe(2);

        const three = parseShiloJournal([
            "@str@I've placed three bones in each of the|",
            '@str@recesses this seemed to unlock the door.|'
        ]);
        expect(three?.stage).toBe(SV_STAGE.UNLOCKED_TOMBDOOR);
        expect(flagValue(three, 'bones-placed')).toBe(3);
    });

    test('the kill paragraphs are cumulative rewrites, so the newest wins', () => {
        const base = ["@str@I've placed three bones in each of the recesses.|"];
        expect(flagValue(parseShiloJournal(base), 'naza')).toBe(0);
        expect(flagValue(parseShiloJournal([
            ...base,
            '@str@a Zombie Nazastarool attacked me. I managed to slay the|'
        ]), 'naza')).toBe(1);
        expect(flagValue(parseShiloJournal([
            ...base,
            '@str@a Zombie Nazastarool attacked me which I slayed. A skeletal|',
            '@str@Nazastarool appeared after this but I managed to slay this|'
        ]), 'naza')).toBe(2);
        expect(flagValue(parseShiloJournal([
            ...base,
            '@str@The third and final guardian was a ghostly Nazastarool and|',
            '@str@after an epic battle, I defeated it.|'
        ]), 'naza')).toBe(3);
    });

    test('unrecognised text yields nothing rather than a guess', () => {
        expect(parseShiloJournal('some other quest entirely')).toBeUndefined();
    });
});

describe('shilo decide — terminal cases', () => {
    test('a complete journal in the open is done', () => {
        expect(decide(snapshot({ journal: 'complete' })).kind).toBe('done');
    });

    test('stage 15 is done even before the journal colour catches up', () => {
        expect(decide(snapshot({ stage: SV_STAGE.COMPLETE })).kind).toBe('done');
    });

    test('completing inside the tomb still climbs out first', () => {
        const step = decide(snapshot({ journal: 'complete', tile: at(2929, 9525) }));
        expect(step.kind).toBe('custom');
        expect(name(step)).toContain('exit');
    });

    test('an unloaded journal waits — it is not notStarted', () => {
        expect(decide(snapshot({ journal: 'unknown' })).kind).toBe('wait');
    });

    test('a missing stage waits rather than guessing', () => {
        expect(decide(snapshot({ stage: undefined })).kind).toBe('wait');
    });

    test('an unknown location waits rather than acting on a guess', () => {
        expect(decide(snapshot({ stage: SV_STAGE.STARTED, tile: null })).kind).toBe('wait');
    });
});

describe('shilo decide — provisioning', () => {
    test('on the mainland with an empty bank, it parks honestly rather than crossing', () => {
        const step = decide(snapshot({
            journal: 'notStarted',
            stage: SV_STAGE.NOT_STARTED,
            tile: MAINLAND
        }));
        expect(step.kind).toBe('wait');
        expect(step.kind === 'wait' && step.reason).toContain('gp');
    });

    test('on the mainland it fills the purse before the crossing', () => {
        const step = decide(snapshot({
            journal: 'notStarted',
            stage: SV_STAGE.NOT_STARTED,
            tile: MAINLAND,
            bankIds: new Map([[SV_ITEM.COINS.id, 2_000_000]])
        }));
        expect(step.kind).toBe('withdraw');
    });

    test('on the mainland with coins but no bones, it fetches the bones', () => {
        const step = decide(snapshot({
            journal: 'notStarted',
            stage: SV_STAGE.NOT_STARTED,
            tile: MAINLAND,
            invIds: new Map([[SV_ITEM.COINS.id, 5000]])
        }));
        expect(name(step)).toContain('bones');
    });

    test('after withdrawing the last banked bone it packs trout before the battlefield walk', () => {
        const pack = (trout: number, freeSlots = 26 - trout) => decide(snapshot({
            journal: 'notStarted', stage: SV_STAGE.NOT_STARTED, tile: at(3253, 3420),
            invIds: new Map([[995, 2000], [526, 1], [333, trout]]),
            inv: new Map([['coins', 2000], ['bones', 1], ['trout', trout]]),
            bankIds: new Map([[333, 384 - trout]]), bank: new Map([['trout', 384 - trout]]),
            freeSlots
        }));
        expect(pack(0)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Trout', qty: 8 }] });
        expect(name(pack(8))).toContain('pick up 2 bones');
        expect(withdrawn(pack(0, 6))).toEqual([{ name: 'Trout', qty: 4 }]);
        expect(name(pack(4, 2))).toContain('pick up 2 bones');
    });

    test('after two placements it reserves and gathers only the last bone on the mainland', () => {
        const pack = (trout: number) => decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_RASH_TOMB, ['bones-placed:2']),
            tile: MAINLAND, freeSlots: 9 - trout,
            invIds: new Map([[995, 3926], [333, trout]]),
            inv: new Map([['coins', 3926], ['trout', trout]]),
            bank: new Map([['trout', 20]])
        }));
        expect(withdrawn(pack(0))).toEqual([{ name: 'Trout', qty: 8 }]);
        expect(name(pack(8))).toContain('pick up 1 bone');
    });

    test('on the mainland it takes the food float along with the coins and bones', () => {
        const step = decide(snapshot({
            journal: 'notStarted',
            stage: SV_STAGE.NOT_STARTED,
            tile: MAINLAND,
            invIds: new Map(PROVISIONED),
            bank: FOOD_BANK
        }));
        expect(withdrawn(step)).toEqual([{ name: 'Lobster', qty: 8 }]);
    });

    test('at Ardougne a full pack banks clutter before drawing the eighth shark', () => {
        const restore = stubProps(QuestFood, { name: 'Shark' });
        try {
            const invIds = new Map([
                [2372, 1], [2376, 1], [946, 1], [401, 1], [385, 7], [2396, 1],
                [1275, 1], [233, 1], [303, 1], [3150, 9], [995, 2000], [526, 3]
            ]);
            const s = snapshot({
                progress: progress(SV_STAGE.STARTED), tile: at(2615, 3332),
                invIds, inv: new Map(Array.from(invIds, ([id, qty]) => [itemName(id).toLowerCase(), qty])),
                freeSlots: 0, bank: new Map([['shark', 984], ['lobster', 23]])
            });
            const step = decide(s);
            expect(step).toMatchObject({ kind: 'deposit', exactKeep: true });
            if (step.kind !== 'deposit') return;
            const kept = new Map([...s.inv].filter(([name]) => step.keep.includes(name)));
            expect(kept).toEqual(new Map([['shark', 7], ['coins', 2000], ['bones', 3]]));
            const keptIds = new Map([[385, 7], [995, 2000], [526, 3]]);
            expect(withdrawn(decide({ ...s, inv: kept, invIds: keptIds, freeSlots: 17 })))
                .toEqual([{ name: 'Shark', qty: 1 }]);
        } finally {
            restore();
        }
    });

    test('stage 7 makes room for the lobster top-up before recovering the banked bone shard', () => {
        const restore = stubProps(QuestFood, { name: 'Lobster' });
        try {
            const pack = (invIds: Map<number, number>, freeSlots: number) => snapshot({
                progress: progress(SV_STAGE.ENTERED_AH_ZA_RHOON, ['read-tattered', 'read-crumpled']),
                tile: at(2615, 3332), invIds, freeSlots,
                inv: new Map(Array.from(invIds, ([id, qty]) => [itemName(id).toLowerCase(), qty])),
                bank: new Map([['lobster', 28], ['bone shard', 1]]),
                bankIds: new Map([[379, 28], [604, 1]])
            });
            const full = new Map([
                [2372, 1], [2376, 1], [946, 1], [385, 3], [2396, 1], [401, 1], [379, 6],
                [1275, 1], [233, 1], [303, 1], [3150, 7], [995, 2000], [526, 3]
            ]);
            const step = decide(pack(full, 0));
            expect(step).toMatchObject({ kind: 'deposit', exactKeep: true });
            if (step.kind !== 'deposit') return;
            const kept = new Map([...full].filter(([id]) => step.keep.includes(itemName(id).toLowerCase())));
            expect(kept).toEqual(new Map([[379, 6], [995, 2000], [526, 3]]));
            expect(withdrawn(decide(pack(kept, 18)))).toEqual([{ name: 'Lobster', qty: 2 }]);
            kept.set(379, 8);
            expect(withdrawn(decide(pack(kept, 16)))).toEqual([{ name: 'Bone shard', id: 604, qty: 1 }]);
        } finally {
            restore();
        }
    });

    test('with only protected items it draws as much food as fits and stops when full', () => {
        const pack = (food: number) => snapshot({
            progress: progress(SV_STAGE.STARTED), tile: MAINLAND, bank: FOOD_BANK,
            invIds: carrying([SV_ITEM.ROPE.id, 17], [379, food]),
            inv: new Map([['coins', 5000], ['bones', 3], ['rope', 17], ['lobster', food]]), freeSlots: 7 - food
        });
        expect(withdrawn(decide(pack(6)))).toEqual([{ name: 'Lobster', qty: 1 }]);
        expect(decide(pack(7)).kind).not.toBe('withdraw');
    });

    test('an empty larder never holds up the legs before the tomb', () => {
        const step = decide(snapshot({
            journal: 'notStarted',
            stage: SV_STAGE.NOT_STARTED,
            tile: MAINLAND,
            invIds: new Map(PROVISIONED)
        }));
        expect(name(step)).toContain('Mosol Rei');
    });

    test('once on Karamja it never walks back for supplies', () => {
        const step = decide(snapshot({
            journal: 'notStarted',
            stage: SV_STAGE.NOT_STARTED,
            tile: KARAMJA
        }));
        expect(name(step)).toContain('Mosol Rei');
    });
});

describe('shilo decide — the opening', () => {
    test('not started asks Mosol Rei for the belt', () => {
        expect(name(decide(snapshot({
            journal: 'notStarted',
            stage: SV_STAGE.NOT_STARTED,
            invIds: PROVISIONED
        })))).toContain('Mosol Rei');
    });

    test('holding the belt shows it to Trufitus instead', () => {
        expect(name(decide(snapshot({
            journal: 'notStarted',
            stage: SV_STAGE.NOT_STARTED,
            invIds: carrying([SV_ITEM.WAMPUM_BELT.id, 1])
        })))).toContain('Trufitus');
    });

    test('a belt left in the bank is withdrawn, not asked for again', () => {
        const step = decide(snapshot({
            journal: 'notStarted',
            stage: SV_STAGE.NOT_STARTED,
            invIds: PROVISIONED,
            bankIds: new Map([[SV_ITEM.WAMPUM_BELT.id, 1]])
        }));
        expect(step.kind).toBe('withdraw');
    });
});

describe('shilo decide — the mound', () => {
    test('an empty pack buys the whole outstanding kit in one Jiminua trip', () => {
        const step = decide(snapshot({ progress: progress(SV_STAGE.STARTED), invIds: PROVISIONED }));
        expect(step.kind).toBe('custom');
        // Everything the rest of the quest needs from a shop, not one item per crossing.
        for (const want of ['Spade', 'Candle', 'Tinderbox', 'Rope', 'Chisel', 'Bronze bar', 'Hammer']) {
            expect(name(step)).toContain(want);
        }
    });

    const KIT: [number, number][] = [
        [SV_ITEM.SPADE.id, 1], [SV_ITEM.CANDLE.id, 1], [SV_ITEM.TINDERBOX.id, 1],
        [SV_ITEM.ROPE.id, 1], [SV_ITEM.CHISEL.id, 1], [SV_ITEM.BRONZE_BAR.id, 1], [SV_ITEM.HAMMER.id, 1]
    ];

    test('with the kit it digs', () => {
        const step = decide(snapshot({ progress: progress(SV_STAGE.STARTED), invIds: carrying(...KIT) }));
        expect(name(step)).toContain('dig');
    });

    test('the light source is bought unlit and lit with a tinderbox', () => {
        const noCandle = decide(snapshot({ progress: progress(SV_STAGE.DUG_MOUND), invIds: PROVISIONED }));
        expect(name(noCandle)).toContain('Candle');
        expect(name(noCandle)).toContain('Tinderbox');

        const both = decide(snapshot({ progress: progress(SV_STAGE.DUG_MOUND), invIds: carrying(...KIT) }));
        expect(name(both)).toBe('light the candle');

        const lit = decide(snapshot({
            progress: progress(SV_STAGE.DUG_MOUND),
            invIds: carrying(...KIT, [SV_ITEM.LIT_CANDLE.id, 1])
        }));
        expect(name(lit)).toContain('fissure');
    });

    test('the rope is bought before the fissure is tied', () => {
        expect(name(decide(snapshot({ progress: progress(SV_STAGE.LIT_MOUND), invIds: PROVISIONED }))))
            .toContain('Rope');
        expect(name(decide(snapshot({
            progress: progress(SV_STAGE.LIT_MOUND),
            invIds: carrying(...KIT)
        })))).toContain('rope');
    });

    test('roped, it climbs in', () => {
        expect(name(decide(snapshot({ progress: progress(SV_STAGE.ROPED_MOUND), invIds: PROVISIONED }))))
            .toContain('climb down the fissure');
    });
});

describe('shilo decide — Ah Za Rhoon and the crafts', () => {
    const middle = (flags: string[], ids: [number, number][] = [], tile = KARAMJA) =>
        decide(snapshot({ progress: progress(SV_STAGE.ENTERED_AH_ZA_RHOON, flags), invIds: carrying(...ids), tile }));

    test('the tattered scroll is fetched, then read', () => {
        expect(name(middle([]))).toContain('tattered scroll');
        expect(name(middle([], [[SV_ITEM.TATTERED_SCROLL.id, 1]]))).toBe('read the tattered scroll');
    });

    test('the crumpled scroll follows, then read', () => {
        expect(name(middle(['read-tattered']))).toContain('old sacks');
        expect(name(middle(['read-tattered'], [[SV_ITEM.CRUMPLED_SCROLL.id, 1]]))).toBe('read the crumpled scroll');
    });

    test('the gallows corpse is buried on the sacred ground', () => {
        const both = ['read-tattered', 'read-crumpled'];
        expect(name(middle(both, [], at(2933, 9325)))).toContain('gallows');
        expect(name(middle(both, [[SV_ITEM.ZADIMUS_CORPSE.id, 1]]))).toContain('bury Zadimus');
    });

    test('with the shard in hand it goes for the Bervirius dolmen', () => {
        const step = middle(['read-tattered', 'read-crumpled'], [[SV_ITEM.BONE_SHARD.id, 1]]);
        expect(name(step)).toContain("Bervirius' tomb");
    });

    test('recovers a lost bone shard after searching the Bervirius dolmen', () => {
        const flags = ['pommel-taken', 'found-door'];
        for (const tile of [at(2898, 9401), at(2888, 9283)]) {
            expect(name(middle(flags, [], tile))).toContain('gallows');
        }
        expect(name(middle(flags, [[SV_ITEM.ZADIMUS_CORPSE.id, 1]]))).toContain('bury Zadimus');
        expect(name(middle(flags, [[SV_ITEM.ZADIMUS_CORPSE.id, 1]], at(2888, 9283))))
            .toContain('climb out of Ah Za Rhoon');
    });

    test('leaves the caves before retrieving a banked bone key', () => {
        const step = decide(snapshot({
            progress: progress(SV_STAGE.ENTERED_AH_ZA_RHOON, ['pommel-taken', 'found-door']),
            bankIds: new Map([[SV_ITEM.BONE_KEY.id, 1]]),
            invIds: PROVISIONED,
            tile: at(2898, 9401)
        }));
        expect(name(step)).toContain('climb out of Ah Za Rhoon');
    });

    test('inside the caves it climbs out before any of the mainland crafts', () => {
        const step = middle(['read-tattered', 'read-crumpled', 'pommel-taken'], [[SV_ITEM.BONE_SHARD.id, 1]], at(2898, 9401));
        expect(name(step)).toContain('climb out of Ah Za Rhoon');
    });

    test('after the pommel it searches the carved doors for the lock', () => {
        const step = middle(['read-tattered', 'read-crumpled', 'pommel-taken'], [[SV_ITEM.SWORD_POMMEL.id, 1]]);
        expect(name(step)).toContain('carved doors');
    });

    test('the key comes before the necklace, and both need a chisel', () => {
        const flags = ['read-tattered', 'read-crumpled', 'pommel-taken', 'found-door'];
        // One trip: the chisel cuts both, and the bar and hammer are the wire.
        const noChisel = middle(flags, [[SV_ITEM.BONE_SHARD.id, 1], [SV_ITEM.SWORD_POMMEL.id, 1]]);
        for (const want of ['Chisel', 'Bronze bar', 'Hammer']) {
            expect(name(noChisel)).toContain(want);
        }

        const CRAFT: [number, number][] = [
            [SV_ITEM.CHISEL.id, 1], [SV_ITEM.BRONZE_BAR.id, 1], [SV_ITEM.HAMMER.id, 1]
        ];
        const key = middle(flags, [...CRAFT, [SV_ITEM.BONE_SHARD.id, 1], [SV_ITEM.SWORD_POMMEL.id, 1]]);
        expect(name(key)).toContain('bone shard into a key');

        const beads = middle(flags, [...CRAFT, [SV_ITEM.BONE_KEY.id, 1], [SV_ITEM.SWORD_POMMEL.id, 1]]);
        expect(name(beads)).toContain('ivory pommel');
    });

    test('the necklace needs bronze wire, which is smithed rather than bought', () => {
        const flags = ['read-tattered', 'read-crumpled', 'pommel-taken', 'found-door'];
        const noBar = middle(flags, [
            [SV_ITEM.CHISEL.id, 1], [SV_ITEM.BONE_KEY.id, 1], [SV_ITEM.BONE_BEADS.id, 1]
        ]);
        expect(name(noBar)).toContain('Bronze bar');
        expect(name(noBar)).toContain('Hammer');

        const bar = middle(flags, [
            [SV_ITEM.CHISEL.id, 1], [SV_ITEM.BONE_KEY.id, 1], [SV_ITEM.BONE_BEADS.id, 1],
            [SV_ITEM.BRONZE_BAR.id, 1], [SV_ITEM.HAMMER.id, 1]
        ]);
        expect(name(bar)).toContain('smith the bronze bar');
    });

    test('with the key and the beads it unlocks the carved doors', () => {
        const step = middle(
            ['read-tattered', 'read-crumpled', 'pommel-taken', 'found-door'],
            [[SV_ITEM.BONE_KEY.id, 1], [SV_ITEM.DEAD_BEADS.id, 1]]
        );
        expect(name(step)).toContain('unlock the carved doors');
    });
});

/** An account of one level in rune, with the beads on. */
const fighter = (level: number, prayer = 1): Partial<QuestSnapshot> => ({
    attack: level, strength: level, defence: level, hitpoints: level + 3, prayerLevel: prayer, prayer,
    wornIds: new Set([SV_ITEM.DEAD_BEADS.id, ...RUNE])
});

describe('shilo decide — the tomb', () => {
    const tomb = (ids: [number, number][], tile = KARAMJA, wornIds: number[] = [], flags: string[] = []) =>
        decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_RASH_TOMB, flags),
            invIds: carrying(...ids),
            wornIds: new Set(wornIds),
            bank: FOOD_BANK,
            tile
        }));

    test('the beads go on before the tomb is entered', () => {
        const step = tomb([[SV_ITEM.BONE_KEY.id, 1], [SV_ITEM.DEAD_BEADS.id, 1]]);
        expect(step.kind).toBe('equip');
        expect(step.kind === 'equip' && step.item).toBe('Beads of the dead');
    });

    test('wearing them, it enters', () => {
        expect(name(tomb([[SV_ITEM.BONE_KEY.id, 1]], KARAMJA, [SV_ITEM.DEAD_BEADS.id]))).toContain("enter Rashiliyia's tomb");
    });

    test('in the entry corridor it opens the ancient gate', () => {
        const step = tomb([[SV_ITEM.BONE_KEY.id, 1]], at(2929, 9525), [SV_ITEM.DEAD_BEADS.id]);
        expect(name(step)).toContain('ancient gate');
    });

    test('on the ledge past the gate it climbs down, never re-opens the gate', () => {
        const step = tomb([[SV_ITEM.BONE_KEY.id, 1]], at(2929, 9515), [SV_ITEM.DEAD_BEADS.id]);
        expect(name(step)).toContain('climb down');
    });

    test('in the chamber it feeds the door one bone at a time', () => {
        const step = tomb([[SV_ITEM.BONE_KEY.id, 1]], at(2892, 9482), [SV_ITEM.DEAD_BEADS.id]);
        expect(name(step)).toContain('place a bone');
    });

    test('short of bones inside the tomb, it leaves rather than looping at the door', () => {
        const step = decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_RASH_TOMB),
            invIds: new Map([[SV_ITEM.COINS.id, 5000], [SV_ITEM.BONE_KEY.id, 1]]),
            wornIds: new Set([SV_ITEM.DEAD_BEADS.id]),
            tile: at(2892, 9479)
        }));
        expect(name(step)).toContain('leave the tomb chamber');
    });

    test('all three placed, it waits — the third bone opens the doors itself', () => {
        const step = decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_RASH_TOMB, ['bones-placed:3']),
            invIds: new Map([[SV_ITEM.COINS.id, 5000], [SV_ITEM.BONE_KEY.id, 1]]),
            wornIds: new Set([SV_ITEM.DEAD_BEADS.id]),
            tile: at(2892, 9482)
        }));
        expect(step.kind).toBe('wait');
    });

    test('pushed south of the doors, the dolmen step crosses back on its own', () => {
        const step = decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR),
            invIds: carrying([379, 4]),
            inv: new Map([['lobster', 4]]),
            wornIds: new Set([SV_ITEM.DEAD_BEADS.id]),
            tile: at(2892, 9480)
        }));
        expect(name(step)).toContain('tomb dolmen');
    });
});

describe('shilo decide — the boss and the ending', () => {
    test('after opening the door it restocks at Ardougne and returns without more bones', () => {
        const restore = stubProps(QuestFood, { name: 'Shrimps' });
        try {
            const pack = (food: number) => decide(snapshot({
                progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR, ['found-door', 'bones-placed:3', 'naza:0']),
                tile: at(2615, 3332), freeSlots: 22 - food,
                invIds: new Map([[995, 3926], [605, 1], [611, 1], [624, 1], [1755, 1], [2347, 1], [315, food]]),
                inv: new Map([['coins', 3926], ['shrimps', food]]),
                wornIds: new Set([616, 1329, 1121, 1073]),
                bankIds: new Map([[526, 1], [315, 11331 - food]]),
                bank: new Map([['bones', 1], ['shrimps', 11331 - food]])
            }));
            expect(withdrawn(pack(0))).toEqual([{ name: 'Shrimps', qty: 8 }]);
            expect(name(pack(8))).toBe("enter Rashiliyia's tomb");
        } finally {
            restore();
        }
    });

    test('after the first guardian it draws the last seven Shrimps and stays in the chamber until they run out', () => {
        const restore = stubProps(QuestFood, { name: 'Swordfish' });
        try {
            const next = (tile: ReturnType<typeof at>, held: number, banked = 0) => {
                const bankIds = new Map([[315, banked], [335, 323], [375, 13], [381, 203]]);
                return decide(snapshot({
                    progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR, ['found-door', 'bones-placed:3', 'naza:1']),
                    tile, freeSlots: 16 - held, wornIds: new Set([616]),
                    inv: new Map([['coins', 3802], ['shrimps', held]]), invIds: new Map([[995, 3802], [315, held]]),
                    bankIds, bank: new Map(Array.from(bankIds, ([id, qty]) => [itemName(id).toLowerCase(), qty]))
                }));
            };
            expect(next(at(2916, 3093), 0, 7)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Shrimps', qty: 7 }] });
            expect(name(next(MAINLAND, 7))).toBe("enter Rashiliyia's tomb");
            expect(name(next(at(2890, 9487), 1))).toBe('search the tomb dolmen');
            expect(name(next(at(2890, 9487), 0))).toBe('leave the tomb chamber');
            expect(next(at(2916, 3093), 0).kind).toBe('wait');
        } finally {
            restore();
        }
    });

    test('after two guardians it requests food preparation at Ardougne when only raw and burnt fish remain', () => {
        const restore = stubProps(QuestFood, { name: 'Swordfish' });
        try {
            const next = (banked: number, held: number) => {
                const bankIds = new Map([[335, 323], [359, 54], [375, 13], [381, 207], [373, banked]]);
                return decide(snapshot({
                    progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR, ['found-door', 'bones-placed:3', 'naza:2']),
                    tile: at(2615, 3332), freeSlots: 14 - held, wornIds: new Set([1161, 616, 1393, 426, 428]),
                    inv: new Map([['coins', 5071], ['swordfish', held]]), invIds: new Map([[995, 5071], [373, held]]),
                    bankIds, bank: new Map(Array.from(bankIds, ([id, qty]) => [itemName(id).toLowerCase(), qty]))
                }));
            };
            expect(next(0, 0)).toMatchObject({ kind: 'wait', prepareFood: { item: 'Swordfish', count: 8 } });
            expect(withdrawn(next(8, 0))).toEqual([{ name: 'Swordfish', qty: 8 }]);
            expect(name(next(0, 8))).toBe("enter Rashiliyia's tomb");
        } finally {
            restore();
        }
    });

    test("out of food at Bervirius' dolmen, it restocks before going back for a lost pommel", () => {
        const outside = at(2765, 2976);
        const next = (tile: ReturnType<typeof at>, trout = 0, banked = 0) => {
            const invIds = new Map([[309, 1], [314, 197], [331, 1], [335, 2], [995, 1956], [1755, 1], [2349, 1], [2347, 1], [333, trout]]);
            const bankIds = new Map([[331, 151], [381, 217], [333, banked]]);
            return decide(snapshot({
                progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR, ['found-door', 'bones-placed:3', 'naza:0']),
                tile, invIds, bankIds, freeSlots: 19 - trout,
                wornIds: new Set([1161, 1323, 1121, 1073]),
                inv: new Map(Array.from(invIds, ([id, qty]) => [itemName(id).toLowerCase(), qty])),
                bank: new Map(Array.from(bankIds, ([id, qty]) => [itemName(id).toLowerCase(), qty]))
            }));
        };
        expect(name(next(at(2764, 9365)))).toBe("climb out of Bervirius' tomb");
        expect(next(outside)).toMatchObject({ kind: 'wait', prepareFood: { count: 8 } });
        expect(withdrawn(next(outside, 0, 8))).toEqual([{ name: 'Trout', qty: 8 }]);
        expect(name(next(outside, 8))).toBe("search the dolmen in Bervirius' tomb");
    });

    test('out of food after two guardians, it leaves through the gate and restocks before returning', () => {
        const next = (tile: ReturnType<typeof at>, food = 0) => decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR, ['found-door', 'bones-placed:3', 'naza:2']),
            tile,
            wornIds: new Set([SV_ITEM.DEAD_BEADS.id]),
            inv: new Map([['lobster', food]]),
            bank: FOOD_BANK
        }));
        expect(name(next(at(2891, 9487)))).toBe('leave the tomb chamber');
        expect(name(next(at(2929, 9515)))).toBe('open the ancient gate back out');
        expect(name(next(at(2929, 9525)))).toBe("unlock Rashiliyia's tomb exit");
        expect(withdrawn(next(KARAMJA))).toEqual([{ name: 'Lobster', qty: 8 }]);
        expect(name(next(at(2891, 9487), 8))).toBe('search the tomb dolmen');
    });

    test('after the final guardian it can collect the remains with no food', () => {
        const step = decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR, ['bones-placed:3', 'naza:3']),
            tile: at(2891, 9487)
        }));
        expect(name(step)).toBe('search the tomb dolmen');
    });

    test('in the chamber it works the dolmen, which summons or yields', () => {
        const step = decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR),
            invIds: carrying([379, 4]),
            inv: new Map([['lobster', 4]]),
            wornIds: new Set([SV_ITEM.DEAD_BEADS.id]),
            tile: at(2892, 9487)
        }));
        expect(name(step)).toContain('tomb dolmen');
    });

    test('in the entry corridor it passes the gate; on the ledge it climbs down', () => {
        const gate = decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR),
            invIds: carrying([379, 4]),
            inv: new Map([['lobster', 4]]),
            wornIds: new Set([SV_ITEM.DEAD_BEADS.id]),
            tile: at(2929, 9525)
        }));
        expect(name(gate)).toContain('ancient gate');

        const ledge = decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR),
            invIds: carrying([379, 4]),
            inv: new Map([['lobster', 4]]),
            wornIds: new Set([SV_ITEM.DEAD_BEADS.id]),
            tile: at(2929, 9515)
        }));
        expect(name(ledge)).toContain('climb down');
    });

    test('holding the remains it climbs out and delivers them to Bervirius', () => {
        const inside = decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR),
            invIds: carrying([SV_ITEM.RASH_CORPSE.id, 1]),
            wornIds: new Set([SV_ITEM.DEAD_BEADS.id]),
            tile: at(2892, 9487)
        }));
        expect(name(inside)).toContain('leave the tomb chamber');

        const outside = decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR),
            invIds: carrying([SV_ITEM.RASH_CORPSE.id, 1]),
            wornIds: new Set([SV_ITEM.DEAD_BEADS.id]),
            tile: KARAMJA
        }));
        expect(name(outside)).toContain("Bervirius' dolmen");
    });

    test('remains left in the bank are withdrawn rather than re-fought', () => {
        const step = decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR),
            invIds: carrying(),
            bankIds: new Map([[SV_ITEM.RASH_CORPSE.id, 1]]),
            tile: KARAMJA
        }));
        expect(step.kind).toBe('withdraw');
    });
});

describe('shilo module', () => {
    test('it owns its inventory — Karamja has no bank until this quest opens one', () => {
        expect(shilo.ownsInventory).toBe(true);
    });

    test('it banks at Ardougne West, the nearest bank to the Brimhaven ship', () => {
        expect(shilo.bank).toMatchObject({ x: 2616, z: 3332 });
    });

    test('the record carries the Jungle Potion prerequisite the engine enforces', () => {
        expect(shilo.record.requirements.quests).toEqual(['junglepotion']);
    });

    test('the record names no mustHave items — the module buys its own kit', () => {
        expect(shilo.record.items).toEqual([]);
    });

    test('the engine names that differ from the wiki are recorded exactly', () => {
        expect(SV_ITEM.RASH_CORPSE.name).toBe('Rashiliya corpse');
        expect(SV_ITEM.DEAD_BEADS.name).toBe('Beads of the dead');
    });
});

describe('shilo decide — recovery', () => {
    test('past the carved doors it never re-cuts a lost bone key', () => {
        // The doors stay unlocked, and the tomb exit refuses to open for anyone
        // still carrying the key, so a replacement would be a wasted trip.
        const step = decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_RASH_TOMB),
            invIds: carrying([SV_ITEM.CHISEL.id, 1]),
            wornIds: new Set([SV_ITEM.DEAD_BEADS.id]),
            tile: KARAMJA
        }));
        expect(name(step)).not.toContain('bone shard');
        expect(name(step)).not.toContain('gallows');
    });

    test('before the carved doors a lost key is re-cut', () => {
        const step = decide(snapshot({
            progress: progress(SV_STAGE.ENTERED_AH_ZA_RHOON, [
                'read-tattered', 'read-crumpled', 'pommel-taken', 'found-door'
            ]),
            inv: new Map([['trout', 1]]),
            invIds: carrying([SV_ITEM.CHISEL.id, 1], [SV_ITEM.BRONZE_BAR.id, 1], [SV_ITEM.HAMMER.id, 1], [333, 1]),
            tile: KARAMJA
        }));
        expect(name(step)).toContain('gallows');
    });
});

describe('shilo decide — pockets a step enters itself', () => {
    test("standing in Bervirius' tomb it searches the dolmen, it does not climb out", () => {
        // searchBerviriusDolmen crawls in on its own; escaping unconditionally would
        // climb straight back out of the tomb it entered, forever.
        const step = decide(snapshot({
            progress: progress(SV_STAGE.ENTERED_AH_ZA_RHOON, ['read-tattered', 'read-crumpled']),
            invIds: carrying([SV_ITEM.BONE_SHARD.id, 1]),
            tile: at(2765, 9370)
        }));
        expect(name(step)).toContain('search the dolmen');
    });

    test("delivering the remains works from inside Bervirius' tomb too", () => {
        const step = decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR),
            invIds: carrying([SV_ITEM.RASH_CORPSE.id, 1]),
            tile: at(2765, 9370)
        }));
        expect(name(step)).toContain('lay the remains');
    });

    test('from any other pocket it still escapes first', () => {
        const step = decide(snapshot({
            progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR),
            invIds: carrying([SV_ITEM.RASH_CORPSE.id, 1]),
            tile: at(2892, 9487)
        }));
        expect(name(step)).toContain('leave the tomb chamber');
    });
});

describe('shilo decide — the tomb larder', () => {
    const readyForTomb = (o: Partial<QuestSnapshot>, food = 0) => decide(snapshot({
        progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR),
        invIds: carrying(),
        inv: new Map([['lobster', food]]),
        bank: FOOD_BANK,
        tile: KARAMJA,
        ...o
    }));
    const drawn = (o: Partial<QuestSnapshot>, food = 0) => withdrawn(readyForTomb(o, food))?.[0]?.qty ?? 0;

    test('the food is what the three bodies and an Undead One take', () => {
        expect(drawn(fighter(45))).toBeGreaterThan(drawn(fighter(60)));
        expect(drawn(fighter(60))).toBeGreaterThan(0);
        expect(name(readyForTomb(fighter(60), drawn(fighter(60))))).toContain("enter Rashiliyia's tomb");
    });

    test('a strong account goes in on an empty pack', () => {
        expect(name(readyForTomb(fighter(85)))).toContain("enter Rashiliyia's tomb");
    });

    test('Protect from Melee takes them all without food from the thirties', () => {
        expect(name(readyForTomb(fighter(30, 43)))).toContain("enter Rashiliyia's tomb");
    });

    test('a bar run dry is filled at an altar first', () => {
        expect(name(readyForTomb({ ...fighter(30, 43), prayer: 2 }))).toBe('restore prayer at an altar');
    });

    test('the bodies already down are not packed for', () => {
        const ghost = { ...fighter(45), progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR, ['naza:2']) };
        expect(drawn(ghost)).toBeLessThan(drawn(fighter(45)));
    });

    test('lost remains bring all three back, whatever the journal says', () => {
        const again = { ...fighter(45), progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR, ['naza:3']) };
        expect(drawn(again)).toBe(drawn(fighter(45)));
    });

    test('an account no pack brings through all three takes one a trip', () => {
        const weak = fighter(38);
        const food = drawn(weak);
        expect(food).toBeGreaterThan(10);
        expect(food).toBeLessThan(20);
        const inside = { ...weak, tile: at(2892, 9487) };
        expect(name(readyForTomb(inside, food))).toContain('tomb dolmen');
        const zombieDown = { ...inside, progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR, ['naza:1']) };
        expect(name(readyForTomb(zombieDown, 1))).toContain('leave the tomb chamber');
        expect(name(readyForTomb({ ...zombieDown, tile: at(2929, 9515) }, 1))).toContain('ancient gate back out');
    });

    test('with all three down it takes the remains, food or none', () => {
        const step = readyForTomb({ ...fighter(38), tile: at(2892, 9487), progress: progress(SV_STAGE.UNLOCKED_TOMBDOOR, ['naza:3']) });
        expect(name(step)).toContain('tomb dolmen');
    });

    test('what the tomb has no use for is banked before the food is drawn', () => {
        const step = readyForTomb({ ...fighter(45), inv: new Map([['hammer', 1], ['chisel', 1], ['bones', 3]]) });
        expect(step).toMatchObject({ kind: 'deposit', exactKeep: true });
        expect(step.kind === 'deposit' && step.keep).toContain('bones');
        expect(step.kind === 'deposit' && step.keep).not.toContain('hammer');
    });

    test('the food the script was given wins over the fallbacks', () => {
        const chosen = QuestFood.name;
        QuestFood.name = 'Shark';
        try {
            expect(withdrawn(readyForTomb({ ...fighter(45), bank: new Map([['lobster', 20], ['shark', 20]]) }))?.[0]?.name).toBe('Shark');
        } finally {
            QuestFood.name = chosen;
        }
    });

    test('an empty larder asks for the food, and a hopeless fight names the prayer that wins it', () => {
        const bare = readyForTomb({ ...fighter(45), bank: new Map() });
        expect(bare.kind === 'wait' && bare.prepareFood?.count).toBeGreaterThan(5);
        const hopeless = readyForTomb({ ...fighter(20), bank: new Map() });
        expect(hopeless.kind === 'wait' && hopeless.reason).toContain('Prayer 43');
    });
});

describe('shilo prayer', () => {
    test('Prayer 43 is trained for an account the food does not carry', () => {
        const spared = shilo.pray?.optional;
        const at40 = (level: number): boolean => {
            const restore = stubProps(Skills, { level: () => level });
            try {
                return typeof spared === 'function' && spared();
            } finally {
                restore();
            }
        };
        expect(at40(39)).toBe(false);
        expect(at40(40)).toBe(true);
    });
});

describe('inDolmenRoom', () => {
    test('the corridor east of the skeletal doors is not the dolmen room', () => {
        // It runs up to z=9511 on the *southern* side, so a plain z test would put
        // the foot of the climbing rocks behind the doors.
        expect(inDolmenRoom(at(2928, 9511))).toBe(false);
        expect(inDolmenRoom(at(2892, 9479))).toBe(false);
        expect(inDolmenRoom(at(2892, 9480))).toBe(false);
    });

    test('the room itself, from the door landing to the dolmen', () => {
        expect(inDolmenRoom(at(2892, 9481))).toBe(true);
        expect(inDolmenRoom(at(2891, 9487))).toBe(true);
        expect(inDolmenRoom(at(2892, 9482))).toBe(true);
    });

    test('a null tile is never in the room', () => {
        expect(inDolmenRoom(null)).toBe(false);
        expect(inDolmenRoom(undefined)).toBe(false);
    });
});

describe('shilo eligibility', () => {
    test('Shilo Village is blocked until Jungle Potion is complete', () => {
        // The engine enforces this twice, Mosol Rei will not hand over the belt and
        // Trufitus will not take it, so the queue must not offer Shilo first.
        const maxed = new Map(['crafting', 'agility', 'smithing', 'mining'].map(s => [s, 99]));
        const player = { questPoints: 20, skillLevels: maxed, completedQuests: new Set<string>() };
        const items = { counts: new Map<string, number>() };

        const blocked = evaluate(shilo.record, player, items, 'notStarted');
        expect(blocked.status).toBe('BLOCKED');
        expect(blocked.reasons.join(' ')).toContain('junglepotion');

        const ready = evaluate(shilo.record, { ...player, completedQuests: new Set(['junglepotion']) }, items, 'notStarted');
        expect(ready.status).toBe('READY');
    });
});


describe('Shilo combat provisioning', () => {
    test('withdraws a banked weapon and armour before entering Ah Za Rhoon', () => {
        const s = snapshot({
            progress: progress(SV_STAGE.ROPED_MOUND),
            invIds: carrying(),
            bank: new Map([['steel scimitar', 1], ['steel chainbody', 1]])
        });
        expect(withdrawn(decide(s))).toEqual([
            { name: 'Steel scimitar', qty: 1 },
            { name: 'Steel chainbody', qty: 1 }
        ]);
    });

    test('equips carried gear before reading scrolls in the cave', () => {
        const s = snapshot({
            progress: progress(SV_STAGE.ENTERED_AH_ZA_RHOON),
            invIds: carrying([SV_ITEM.TATTERED_SCROLL.id, 1]),
            inv: new Map([['steel scimitar', 1]]),
            tile: at(2898, 9401)
        });
        expect(name(decide(s))).toContain('wear Steel scimitar');
    });

    test('leaves the cave before retrieving banked gear', () => {
        const s = snapshot({
            progress: progress(SV_STAGE.ENTERED_AH_ZA_RHOON),
            invIds: carrying([SV_ITEM.TATTERED_SCROLL.id, 1]),
            bank: new Map([['steel scimitar', 1]]),
            tile: at(2898, 9401)
        });
        expect(name(decide(s))).toBe('climb out of Ah Za Rhoon');
    });

    test('keeps an equipped weapon and the Beads of the dead', () => {
        const s = snapshot({
            progress: progress(SV_STAGE.ENTERED_AH_ZA_RHOON),
            invIds: carrying([SV_ITEM.TATTERED_SCROLL.id, 1]),
            bank: new Map([['steel scimitar', 1]]),
            worn: new Set(['rune scimitar', 'beads of the dead'])
        });
        expect(name(decide(s))).toBe('read the tattered scroll');
    });
});


test('Shilo keeps a two-handed weapon equipped when a shield is banked', () => {
    const s = snapshot({
        progress: progress(SV_STAGE.ENTERED_AH_ZA_RHOON),
        invIds: carrying([SV_ITEM.TATTERED_SCROLL.id, 1]),
        bank: new Map([['steel kiteshield', 1]]),
        worn: new Set(['rune 2h sword'])
    });
    expect(name(decide(s))).toBe('read the tattered scroll');
});


test('Shilo equips carried gear before withdrawing a higher banked tier into a full pack', () => {
    const s = snapshot({
        progress: progress(SV_STAGE.ENTERED_AH_ZA_RHOON),
        inv: new Map([['steel scimitar', 1]]),
        bank: new Map([['rune scimitar', 1]]),
        freeSlots: 0
    });
    expect(name(decide(s))).toBe('wear Steel scimitar');
});

test('Shilo banks rejected gear to free room for a usable replacement', async () => {
    resetCombatGear();
    const restore = stubProps(Equipment, { contains: () => false, equip: async () => false });
    const s = snapshot({
        inv: new Map([['rune scimitar', 1], ['tattered scroll', 1]]),
        bank: new Map([['steel scimitar', 1]]), freeSlots: 0
    });
    try {
        const first = combatGear(s);
        expect(first?.kind).toBe('custom');
        if (first?.kind === 'custom') await first.run(() => {});
        const next = combatGear(s);
        expect(next?.kind).toBe('deposit');
        if (next?.kind === 'deposit') expect(next.keep).toEqual(['tattered scroll']);
    } finally {
        restore();
        resetCombatGear();
    }
});

test('Shilo can bank food to make room without depositing quest tools', () => {
    const step = combatGear(snapshot({
        inv: new Map([['rope', 1], ['lobster', 27]]),
        bank: new Map([['steel scimitar', 1]]), freeSlots: 0
    }));
    expect(step?.kind).toBe('deposit');
    if (step?.kind === 'deposit') expect(step.keep).toEqual(['rope']);
});

test('Shilo withdraws only the gear that fits before equipping it', () => {
    const step = combatGear(snapshot({
        bank: new Map([['steel scimitar', 1], ['steel chainbody', 1]]), freeSlots: 1
    }));
    expect(step?.kind).toBe('withdraw');
    if (step?.kind === 'withdraw') expect(step.items).toEqual([{ name: 'Steel scimitar', qty: 1 }]);
});

for (const weapon of ['steel scimitar', 'rune 2h sword']) {
    test(`Shilo continues reading with ${weapon} equipped before any bank scan`, () => {
        const s = snapshot({
            progress: progress(SV_STAGE.ENTERED_AH_ZA_RHOON),
            invIds: new Map([[SV_ITEM.TATTERED_SCROLL.id, 1], [SV_ITEM.ROPE.id, 1]]),
            worn: new Set([weapon, 'steel chainbody', 'steel platelegs', 'steel full helm',
                ...(weapon === 'steel scimitar' ? ['steel kiteshield'] : [])]),
            bankKnown: false,
            tile: at(2898, 9401)
        });
        expect(name(decide(s))).toBe('read the tattered scroll');
    });
}

test('Shilo scans an unknown bank when combat slots still need gear', () => {
    expect(combatGear(snapshot({ bankKnown: false }))?.kind).toBe('scanBank');
});

test('Shilo deposits a rejected warhammer while preserving the quest hammer', async () => {
    const deposited: string[] = [];
    const s = snapshot({
        inv: new Map([['rune warhammer', 1], ['hammer', 1], ['tattered scroll', 1], ['lobster', 25]]),
        bank: new Map([['steel scimitar', 1]]), freeSlots: 0
    });
    const restores = [
        stubProps(Equipment, { contains: () => false, equip: async () => false }),
        stubProps(Banking, { open: async () => true }),
        stubProps(Inventory, { items: () => Array.from(s.inv, ([name, count], slot) => new InvItem({name, count, slot, id: slot, comId: 3214, ops: []})) }),
        stubProps(Bank, { backpackReady: async () => true, depositAllMatching: async predicate => {
            for (const item of s.inv.keys()) if (predicate(item, 0)) {
                deposited.push(item);
                s.inv.delete(item);
            }
        } })
    ];
    try {
        const wear = combatGear(s);
        expect(wear?.kind).toBe('custom');
        if (wear?.kind === 'custom') await wear.run(() => {});
        const deposit = combatGear(s);
        expect(deposit?.kind).toBe('deposit');
        if (deposit?.kind !== 'deposit') throw new Error('expected gear deposit');
        expect(await executeStep({ ...deposit, leaveOpen: true }, [], () => {})).toBe(true);
        expect(deposited).toEqual(['rune warhammer']);
    } finally {
        for (const restore of restores.reverse()) restore();
    }
});

test('Shilo resumes inside its caves before another quest tries to bank', () => {
    for (const [x, z] of [[2898, 9401], [2888, 9283], [2760, 9389], [2929, 9525], [2929, 9515], [2892, 9487]]) {
        expect(shilo.resumeAt?.({ x, z, level: 0 })).toBe(true);
        expect(shilo.resumeAt?.({ x, z, level: 1 })).toBe(false);
    }
    for (const [x, z] of [[2852, 2954], [2800, 3086], [3200, 3200], [2520, 9995]]) {
        expect(shilo.resumeAt?.({ x, z, level: 0 })).toBe(false);
    }
});


test('completed Shilo escapes every cave before the next quest starts', () => {
    const restore = stubProps(Quests, { status: () => 'complete' });
    try {
        for (const [x, z] of [[2898, 9401], [2888, 9283], [2760, 9389], [2929, 9525], [2929, 9515], [2892, 9487]]) {
            expect(shilo.recover?.(at(x, z))?.kind).toBe('custom');
            expect(shilo.recover?.(at(x, z, 1))).toBeNull();
        }
        expect(shilo.recover?.(at(2760, 9389))).toMatchObject({ name: "climb out of Bervirius' tomb" });
        expect(shilo.recover?.(MAINLAND)).toBeNull();
        expect(shilo.recover?.(KARAMJA)).toBeNull();
    } finally {
        restore();
    }
});

test('Shilo recovery leaves active cave progress to the quest', () => {
    const restore = stubProps(Quests, { status: () => 'inProgress' });
    try {
        expect(shilo.recover?.(at(2760, 9389))).toBeNull();
    } finally {
        restore();
    }
});

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { SV_ITEM } from '#/bot/api/ai/quests/defs/shilo/areas.js';
import {
    AH_ZA_RHOON_FINDS,
    bankedFinds,
    findsWanted,
    prepareFindsTrip,
    roomForFinds
} from '#/bot/api/ai/quests/defs/shilo/finds.js';
import { SV_STAGE } from '#/bot/api/ai/quests/defs/shilo/journal.js';
import { decide } from '#/bot/api/ai/quests/defs/shilo/index.js';
import { resetCombatGear } from '#/bot/api/ai/quests/defs/shilo/gear.js';
import { QuestLoadout } from '#/bot/api/ai/quests/gear.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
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

const KARAMJA = { x: 2809, z: 3086, level: 0 };
const NORTH_CAVE = { x: 2898, z: 9401, level: 0 };

/** Worn combat gear, so the gear step stays out of the way. */
const GEARED = new Set(['steel scimitar', 'steel chainbody', 'steel platelegs', 'steel full helm', 'steel kiteshield']);

const PROVISIONED: [number, number][] = [[SV_ITEM.COINS.id, 5000], [SV_ITEM.BONES.id, 3]];

function middle(flags: string[], o: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return decisionSnapshot(KARAMJA, {
        progress: { stage: SV_STAGE.ENTERED_AH_ZA_RHOON, flags: new Set(['bones-placed:0', 'naza:0', ...flags]) },
        worn: GEARED,
        invIds: new Map(PROVISIONED),
        ...o
    });
}

const names = (finds: readonly { item: { name: string } }[]) => finds.map(find => find.item.name);
const stepName = (s: ReturnType<typeof decide>): string => (s.kind === 'custom' ? s.name : s.kind);

describe('Ah Za Rhoon finds wanted', () => {
    test('a fresh trip is for both scrolls and Zadimus', () => {
        expect(names(findsWanted(middle([])))).toEqual(['Tattered scroll', 'Crumpled scroll', 'Zadimus corpse']);
    });

    test('a read scroll, or one in the pack, is not wanted', () => {
        expect(names(findsWanted(middle(['read-tattered'])))).toEqual(['Crumpled scroll', 'Zadimus corpse']);
        const carrying = middle([], { invIds: new Map([...PROVISIONED, [SV_ITEM.CRUMPLED_SCROLL.id, 1]]) });
        expect(names(findsWanted(carrying))).toEqual(['Tattered scroll', 'Zadimus corpse']);
    });

    test('the gallows count the shard and the key as Zadimus', () => {
        for (const item of [SV_ITEM.ZADIMUS_CORPSE, SV_ITEM.BONE_SHARD, SV_ITEM.BONE_KEY]) {
            const s = middle(['read-tattered', 'read-crumpled'], { invIds: new Map([...PROVISIONED, [item.id, 1]]) });
            expect(findsWanted(s)).toEqual([]);
        }
    });

    test('after the dolmen only Zadimus can still be wanted', () => {
        expect(names(findsWanted(middle(['pommel-taken', 'found-door'])))).toEqual(['Zadimus corpse']);
    });
});

describe('Ah Za Rhoon banked finds', () => {
    test('each banked find is drawn once, the furthest along of what its spot counts', () => {
        const s = middle([], {
            bankIds: new Map([
                [SV_ITEM.TATTERED_SCROLL.id, 1],
                [SV_ITEM.ZADIMUS_CORPSE.id, 1],
                [SV_ITEM.BONE_SHARD.id, 1]
            ])
        });
        expect(bankedFinds(s, findsWanted(s))).toEqual([
            { name: 'Tattered scroll', id: SV_ITEM.TATTERED_SCROLL.id, qty: 1 },
            { name: 'Bone shard', id: SV_ITEM.BONE_SHARD.id, qty: 1 }
        ]);
    });

    test('both banked scrolls are drawn in one visit before the trip down', () => {
        const s = middle([], { bankIds: new Map([[SV_ITEM.TATTERED_SCROLL.id, 1], [SV_ITEM.CRUMPLED_SCROLL.id, 1]]) });
        const step = decide(s);
        expect(step.kind).toBe('withdraw');
        if (step.kind === 'withdraw') expect(step.items.map(item => item.name)).toEqual(['Tattered scroll', 'Crumpled scroll']);
    });

    test('an unknown bank is read before the trip, but not from inside the caves', () => {
        expect(prepareFindsTrip(middle([], { bankKnown: false }), false)?.kind).toBe('scanBank');
        expect(prepareFindsTrip(middle([], { bankKnown: false }), true)).toBeNull();
    });

    test('inside the caves a known banked find climbs out for it', () => {
        const s = middle(['read-tattered', 'read-crumpled'], { tile: NORTH_CAVE, bankIds: new Map([[SV_ITEM.ZADIMUS_CORPSE.id, 1]]) });
        expect(stepName(decide(s))).toBe('climb out of Ah Za Rhoon');
    });

    test('a banked corpse after the dolmen is drawn rather than searched for', () => {
        const s = middle(['pommel-taken', 'found-door'], { bankIds: new Map([[SV_ITEM.ZADIMUS_CORPSE.id, 1]]) });
        const step = decide(s);
        expect(step.kind === 'withdraw' && step.items).toEqual([{ name: 'Zadimus corpse', id: SV_ITEM.ZADIMUS_CORPSE.id, qty: 1 }]);
    });

    test('with nothing banked the trip goes down', () => {
        expect(stepName(decide(middle([])))).toContain('tattered scroll');
    });

    test('each spot names its "nothing" answer', () => {
        expect(AH_ZA_RHOON_FINDS.TATTERED.nothing.test('You see nothing here but an empty bookcase behind some rocks.')).toBe(true);
        expect(AH_ZA_RHOON_FINDS.CRUMPLED.nothing.test('You find nothing in the sacks.')).toBe(true);
        expect(AH_ZA_RHOON_FINDS.CORPSE.nothing.test('The gallows look pretty eerie. You search but find nothing.')).toBe(true);
    });
});

describe('Ah Za Rhoon pack room', () => {
    test('a pack with fewer free slots than finds banks its clutter, keeping tools, food and quest items', () => {
        const s = middle([], { freeSlots: 2, inv: new Map([['rope', 1], ['lobster', 8], ['oak logs', 15]]) });
        const step = roomForFinds(s, 3);
        expect(step?.kind).toBe('deposit');
        if (step?.kind !== 'deposit') return;
        expect(step.keep).toContain('rope');
        expect(step.keep).toContain('lobster');
        expect(step.keep).toContain('tattered scroll');
        expect(step.keep).not.toContain('oak logs');
        expect(stepName(decide(s))).toBe('deposit');
    });

    test('enough room, or a pack of nothing but kept items, goes down as it is', () => {
        expect(roomForFinds(middle([], { freeSlots: 3, inv: new Map([['oak logs', 25]]) }), 3)).toBeNull();
        expect(roomForFinds(middle([], { freeSlots: 0, inv: new Map([['rope', 1], ['lobster', 27]]) }), 3)).toBeNull();
        expect(roomForFinds(middle([], { freeSlots: 0, inv: new Map([['oak logs', 28]]) }), 0)).toBeNull();
    });

    test('room comes before drawing banked finds into the pack', () => {
        const s = middle([], {
            freeSlots: 0,
            inv: new Map([['oak logs', 28]]),
            bankIds: new Map([[SV_ITEM.TATTERED_SCROLL.id, 1]])
        });
        expect(prepareFindsTrip(s, false)?.kind).toBe('deposit');
    });
});

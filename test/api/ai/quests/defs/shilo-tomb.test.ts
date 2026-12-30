import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { CrumpledMemo, crumpledMove, resetCrumpledMemo, type CrumpledState } from '#/bot/api/ai/quests/defs/shilo/ahzarhoon.js';
import { SV_ITEM } from '#/bot/api/ai/quests/defs/shilo/areas.js';
import { combatGear, isRangedWeapon, resetCombatGear, wornRanged } from '#/bot/api/ai/quests/defs/shilo/gear.js';
import { decide } from '#/bot/api/ai/quests/defs/shilo/index.js';
import { SV_STAGE } from '#/bot/api/ai/quests/defs/shilo/journal.js';
import { climbAgain, hillDoorMove, pickOwnNazastarool } from '#/bot/api/ai/quests/defs/shilo/rashtomb.js';
import { QuestLoadout } from '#/bot/api/ai/quests/gear.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import { decisionSnapshot } from './decision-snapshot.fixture.js';

const KARAMJA = { x: 2809, z: 3086, level: 0 };

let restoreLoadout: () => void;
beforeEach(() => {
    restoreLoadout = stubProps(QuestLoadout, { current: null });
    resetCombatGear();
    resetCrumpledMemo();
});
afterEach(() => {
    restoreLoadout();
    resetCombatGear();
    resetCrumpledMemo();
});

function snapshot(o: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return decisionSnapshot(KARAMJA, o);
}

const stepName = (s: ReturnType<typeof decide> | null): string => (s === null ? 'null' : s.kind === 'custom' ? s.name : s.kind);

describe('Shilo hill doors', () => {
    test('closed carved doors are ready for the Search or the key', () => {
        expect(hillDoorMove(true, false, true)).toBe('ready');
        expect(hillDoorMove(true, true, true)).toBe('ready');
    });

    test("another player's open entrance is entered below stage 10 to hide it", () => {
        expect(hillDoorMove(false, true, true)).toBe('shutOpen');
    });

    test('an open entrance at stage 10 or later would take the player in, so the trees hide it instead', () => {
        expect(hillDoorMove(false, true, false)).toBe('waitOpen');
    });

    test('hidden doors are shown by the palm trees', () => {
        expect(hillDoorMove(false, false, true)).toBe('showTrees');
    });
});

describe("Rashiliyia's tomb rocks", () => {
    test('climbs again after a fall only while over a third of the hitpoints are left', () => {
        expect(climbAgain(31, 90)).toBe(true);
        expect(climbAgain(30, 90)).toBe(false);
        expect(climbAgain(5, 0)).toBe(false);
    });
});

describe('Nazastarool target', () => {
    test("fights only the form facing the player, never another player's", () => {
        const forms = [{ index: 7, targetsMe: false }, { index: 9, targetsMe: true }];
        expect(pickOwnNazastarool(forms, new Set())).toBe(9);
    });

    test('with no form facing the player there is nothing to fight, so the dolmen is searched', () => {
        expect(pickOwnNazastarool([{ index: 7, targetsMe: false }], new Set())).toBeNull();
        expect(pickOwnNazastarool([], new Set())).toBeNull();
    });

    test('a form that refused the attack is left alone', () => {
        expect(pickOwnNazastarool([{ index: 9, targetsMe: true }], new Set([9]))).toBeNull();
    });
});

describe('the crumpled scroll before the wire', () => {
    const base: CrumpledState = {
        journalRead: false, readThisRun: false, refused: false, held: false, banked: false, bankKnown: true, nearBank: false
    };

    test('nothing to do once the journal or this run shows it read', () => {
        expect(crumpledMove({ ...base, journalRead: true, held: true })).toBe('none');
        expect(crumpledMove({ ...base, readThisRun: true, held: true })).toBe('none');
    });

    test('a held scroll is read before wiring', () => {
        expect(crumpledMove({ ...base, held: true })).toBe('read');
    });

    test('a banked scroll is drawn off the island, or anywhere once the wire refused', () => {
        expect(crumpledMove({ ...base, banked: true, nearBank: true })).toBe('withdraw');
        expect(crumpledMove({ ...base, banked: true })).toBe('none');
        expect(crumpledMove({ ...base, banked: true, refused: true })).toBe('withdraw');
    });

    test('after a refusal with no scroll anywhere, the old sacks give a new one', () => {
        expect(crumpledMove({ ...base, refused: true })).toBe('sacks');
        expect(crumpledMove({ ...base, refused: true, bankKnown: false })).toBe('scanBank');
    });

    const beadsKit = (): QuestSnapshot => snapshot({
        progress: { stage: SV_STAGE.UNLOCKED_RASH_TOMB, flags: new Set(['bones-placed:0', 'naza:0']) },
        invIds: new Map([
            [SV_ITEM.COINS.id, 5000], [SV_ITEM.BONES.id, 3], [SV_ITEM.CHISEL.id, 1],
            [SV_ITEM.BONE_BEADS.id, 1], [SV_ITEM.BRONZE_WIRE.id, 1], [SV_ITEM.CRUMPLED_SCROLL.id, 1]
        ])
    });

    test('decide reads the held scroll, then wires the beads', () => {
        expect(stepName(decide(beadsKit()))).toBe('read the crumpled scroll');
        CrumpledMemo.read = true;
        expect(stepName(decide(beadsKit()))).toBe('thread the beads into the Beads of the Dead');
    });
});

describe('Shilo melee, never a bow', () => {
    test('names worn ranged weapons, not melee ones', () => {
        for (const bow of ['Oak longbow', 'Shortbow', 'Phoenix crossbow', 'Bronze dart(p)', 'Iron knife', 'Rune thrownaxe']) {
            expect(isRangedWeapon(bow)).toBe(true);
        }
        for (const melee of ['Rune scimitar', 'Steel longsword', 'Bronze dagger']) {
            expect(isRangedWeapon(melee)).toBe(false);
        }
        expect(wornRanged(snapshot({ worn: new Set(['willow longbow']) }))).toBe('Willow longbow');
        expect(wornRanged(snapshot({ worn: new Set(['rune scimitar']) }))).toBeNull();
    });

    test('a pack scimitar replaces a worn bow', () => {
        const step = combatGear(snapshot({ worn: new Set(['oak longbow']), inv: new Map([['steel scimitar', 1]]) }));
        expect(stepName(step)).toBe('wear Steel scimitar');
    });

    test('a banked scimitar is drawn to replace a worn bow', () => {
        const step = combatGear(snapshot({ worn: new Set(['oak longbow']), bank: new Map([['rune scimitar', 1]]) }));
        expect(step?.kind === 'withdraw' && step.items).toEqual([{ name: 'Rune scimitar', qty: 1 }]);
    });

    test('with no melee weapon anywhere the bow comes off', () => {
        expect(stepName(combatGear(snapshot({ worn: new Set(['oak longbow']) })))).toBe('take off Oak longbow');
        expect(combatGear(snapshot({ worn: new Set(['oak longbow']), bankKnown: false }))?.kind).toBe('scanBank');
    });
});

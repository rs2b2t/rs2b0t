import { afterEach, describe, expect, test } from 'bun:test';

import { RG_ITEM, RG_RABBIT_SITES } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { activeKit, drawBankedChain, forestOwes, kitWanted, spentItems } from '#/bot/api/ai/quests/defs/regicide/chain.js';
import { decide, resetRegicideSession } from '#/bot/api/ai/quests/defs/regicide/index.js';
import { MessengerState, messengerGate } from '#/bot/api/ai/quests/defs/regicide/isafdar.js';
import { RG_STAGE } from '#/bot/api/ai/quests/defs/regicide/journal.js';
import { LetterState } from '#/bot/api/ai/quests/defs/regicide/letter.js';
import { CatapultState, rabbitSite } from '#/bot/api/ai/quests/defs/regicide/rabbit.js';
import { KIT, WOOL_TARGET } from '#/bot/api/ai/quests/defs/regicide/supplies.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';

type Stack = number | [number, number];
const counts = (stacks: Stack[]): Map<number, number> => new Map(stacks.map(s => (Array.isArray(s) ? s : [s, 1])));

const ARDOUGNE = { x: 2655, z: 3283, level: 0 };
const ELF_CAMP = { x: 2205, z: 3252, level: 0 };
const CATAPULT = { x: 2185, z: 3182, level: 0 };

const TOOLS: Stack[] = [
    RG_ITEM.PICKAXE.id, RG_ITEM.PESTLE.id, [RG_ITEM.ROPE.id, 3], RG_ITEM.SHORTBOW.id,
    [RG_ITEM.BRONZE_ARROW.id, 50], RG_ITEM.TINDERBOX.id, RG_ITEM.SPADE.id, [RG_ITEM.SHARK.id, 8]
];

function snapshot(over: Partial<QuestSnapshot> & { carried?: Stack[]; banked?: Stack[] } = {}): QuestSnapshot {
    const { carried = TOOLS, banked = [], stage = RG_STAGE.SPOKEN_IORWERTH2, ...rest } = over;
    return {
        journal: 'inProgress',
        inv: new Map(),
        invIds: counts(carried),
        worn: new Set(['rune scimitar']),
        wornIds: new Set(),
        noProgress: 0,
        bankCoins: 100_000,
        bank: new Map(),
        bankIds: counts(banked),
        bankKnown: true,
        stage,
        progress: { stage, flags: new Set() },
        tile: ARDOUGNE,
        ...rest
    } as QuestSnapshot;
}

const name = (step: QuestStep): string =>
    step.kind === 'custom' ? step.name : step.kind === 'wait' ? `wait: ${step.reason}` : step.kind;

afterEach(resetRegicideSession);

describe("the King's messenger", () => {
    test('a pass not complete is named, since the messenger only comes after a login with it done', () => {
        expect(messengerGate('inProgress', 60, 20)).toContain('Underground Pass');
        expect(messengerGate('notStarted', 60, 20)).toContain('Underground Pass');
    });

    test('Agility 56 and Crafting 10 are named with the levels held', () => {
        expect(messengerGate('complete', 50, 20)).toContain('have 50 and 20');
        expect(messengerGate('complete', 60, 5)).toContain('Crafting 10');
    });

    test('an unread quest tab or skill is not held against the start', () => {
        expect(messengerGate('unknown', 0, 0)).toBeNull();
        expect(messengerGate('complete', 56, 10)).toBeNull();
    });

    test('a missed window waits for a fresh login instead of standing there again', () => {
        const kitted: Stack[] = [...TOOLS, [RG_ITEM.BALL_OF_WOOL.id, WOOL_TARGET]];
        expect(name(decide(snapshot({ stage: RG_STAGE.NOT_STARTED, carried: kitted })))).toContain('messenger');
        MessengerState.missed = true;
        expect(name(decide(snapshot({ stage: RG_STAGE.NOT_STARTED, carried: kitted })))).toContain('log out and back in');
    });
});

describe('the quicklime grind', () => {
    const CHAIN: Stack[] = [RG_ITEM.CLOTH.id, RG_ITEM.BARREL_TAR.id, RG_ITEM.SULPHUR_DUST.id, RG_ITEM.QUICKLIME.id, RG_ITEM.POT.id];
    const pack = (drop: number[]): Stack[] =>
        [...TOOLS, ...CHAIN].filter(s => !drop.includes(Array.isArray(s) ? s[0] : s));

    test('no pestle: the pestle is drawn or bought before the grind', () => {
        const step = decide(snapshot({ carried: pack([RG_ITEM.PESTLE.id]) }));
        expect(step.kind === 'buy' && step.item).toBe(RG_ITEM.PESTLE.name);
        const banked = decide(snapshot({ carried: pack([RG_ITEM.PESTLE.id]), banked: [RG_ITEM.PESTLE.id] }));
        expect(banked.kind === 'withdraw' && banked.items[0]?.id).toBe(RG_ITEM.PESTLE.id);
    });

    test('no pot: a pot is bought on the mainland, never a walk back through the pass', () => {
        const step = decide(snapshot({ carried: pack([RG_ITEM.POT.id]) }));
        expect(step.kind === 'buy' && step.item).toBe(RG_ITEM.POT.name);
        expect(step.kind === 'buy' && step.shop.npc).toBe('Chadwell');
    });

    test('both tools held: the grind runs', () => {
        expect(name(decide(snapshot({ carried: pack([]) })))).toContain('grind the quicklime');
    });
});

describe('the walk back in for what the forest still owes', () => {
    const SPENT: number[] = [RG_ITEM.BALL_OF_WOOL.id, RG_ITEM.PENDANT.id, RG_ITEM.BOOK.id];
    const OWES_SULPHUR: Stack[] = [...TOOLS, [RG_ITEM.BALL_OF_WOOL.id, WOOL_TARGET], RG_ITEM.CLOTH.id, RG_ITEM.BARREL_TAR.id,
        RG_ITEM.QUICKLIME_DUST.id, RG_ITEM.PENDANT.id, RG_ITEM.BOOK.id];

    test('a woven cloth drops the wool from the kit; the sulphur keeps the pestle', () => {
        const snap = snapshot({ carried: OWES_SULPHUR });
        expect(kitWanted(snap, RG_ITEM.BALL_OF_WOOL)).toBe(false);
        expect(kitWanted(snap, RG_ITEM.PESTLE)).toBe(true);
        expect(activeKit(snap, KIT).some(s => s.item.id === RG_ITEM.BALL_OF_WOOL.id)).toBe(false);
    });

    test('the pickaxe stays until the limestone is cut and the coal is in hand', () => {
        const cut = snapshot({ carried: [RG_ITEM.LIMESTONE.id] });
        expect(kitWanted(cut, RG_ITEM.PICKAXE)).toBe(true);
        expect(kitWanted(snapshot({ carried: [RG_ITEM.LIMESTONE.id, [RG_ITEM.COAL.id, 12]] }), RG_ITEM.PICKAXE)).toBe(false);
    });

    test('the spent papers count as spent at stage 11', () => {
        const ids = spentItems(snapshot(), []).map(item => item.id);
        expect(ids).toEqual([RG_ITEM.SUMMONS.id, RG_ITEM.PENDANT.id, RG_ITEM.BOOK.id]);
    });

    test('the wool and the spent papers are banked before the kit, and nothing else is', () => {
        const snap = snapshot({ carried: OWES_SULPHUR });
        expect(forestOwes(snap)).toBe(true);
        const step = decide(snap);
        expect(step.kind).toBe('deposit');
        const keep = new Set(step.kind === 'deposit' ? step.keepIds : []);
        for (const id of SPENT) {
            expect(keep.has(id)).toBe(false);
        }
        for (const id of [RG_ITEM.PESTLE.id, RG_ITEM.CLOTH.id, RG_ITEM.BARREL_TAR.id, RG_ITEM.SHARK.id]) {
            expect(keep.has(id)).toBe(true);
        }
    });

    test('once banked, the walk in goes without waiting on the wool', () => {
        const banked = OWES_SULPHUR.filter(s => !SPENT.includes(Array.isArray(s) ? s[0] : s));
        expect(name(decide(snapshot({ carried: banked, freeSlots: 10 })))).toContain('Underground Pass');
    });

    test('a pack without the 2 bridge slots is stopped on the mainland with the reason', () => {
        const banked = OWES_SULPHUR.filter(s => !SPENT.includes(Array.isArray(s) ? s[0] : s));
        expect(name(decide(snapshot({ carried: banked, freeSlots: 1 })))).toContain('2 free pack slots');
    });

    test('a missing pot alone is not owed to the forest', () => {
        const snap = snapshot({ carried: [RG_ITEM.CLOTH.id, RG_ITEM.BARREL_TAR.id, RG_ITEM.SULPHUR_DUST.id, RG_ITEM.LIMESTONE.id] });
        expect(forestOwes(snap)).toBe(false);
    });
});

describe('the bomb chain drawn back from the bank', () => {
    test('the banked chain comes back in one visit', () => {
        const step = drawBankedChain(snapshot({ carried: TOOLS, banked: [RG_ITEM.CLOTH.id, RG_ITEM.SULPHUR_DUST.id], freeSlots: 10 }));
        expect(step?.kind === 'withdraw' && step.items.map(i => i.id)).toEqual([RG_ITEM.CLOTH.id, RG_ITEM.SULPHUR_DUST.id]);
    });

    test('a banked pot stays banked once the quicklime is dust', () => {
        const step = drawBankedChain(snapshot({ carried: [...TOOLS, RG_ITEM.QUICKLIME_DUST.id], banked: [RG_ITEM.POT.id, RG_ITEM.CLOTH.id], freeSlots: 10 }));
        expect(step?.kind === 'withdraw' && step.items.map(i => i.id)).toEqual([RG_ITEM.CLOTH.id]);
    });

    test('a full pack banks the done wool and the coal past the still first', () => {
        const step = drawBankedChain(snapshot({
            carried: [[RG_ITEM.BALL_OF_WOOL.id, 4], [RG_ITEM.COAL.id, 16], RG_ITEM.BARREL_TAR.id],
            banked: [RG_ITEM.CLOTH.id, RG_ITEM.SULPHUR_DUST.id, RG_ITEM.QUICKLIME_DUST.id],
            freeSlots: 0
        }));
        expect(step?.kind).toBe('deposit');
        const keep = new Set(step?.kind === 'deposit' ? step.keepIds : []);
        expect(keep.has(RG_ITEM.BALL_OF_WOOL.id)).toBe(false);
        expect(keep.has(RG_ITEM.BARREL_TAR.id)).toBe(true);
        expect(step?.kind === 'deposit' && step.caps).toEqual([{ id: RG_ITEM.COAL.id, qty: 12 }]);
    });

    test('with nothing to bank the draw waits and says why', () => {
        const step = drawBankedChain(snapshot({ carried: [RG_ITEM.BARREL_TAR.id], banked: [RG_ITEM.CLOTH.id], freeSlots: 0 }));
        expect(step?.kind === 'wait' && step.reason).toContain('no room to draw the bomb chain');
    });
});

describe("the catapult guard's rabbit", () => {
    const BOMB: Stack[] = [...TOOLS, RG_ITEM.BARREL_FUSED.id];

    test('a refused bomb catches another rabbit, cooks it on the camp fire, then feeds it', () => {
        expect(name(decide(snapshot({ carried: BOMB, tile: CATAPULT })))).toContain('fire the barrel bomb');
        CatapultState.refused = true;
        expect(name(decide(snapshot({ carried: BOMB, tile: CATAPULT })))).toContain('catch another rabbit');
        expect(name(decide(snapshot({ carried: [...BOMB, RG_ITEM.RAW_RABBIT.id], tile: CATAPULT })))).toContain("elf camp's fire");
        expect(name(decide(snapshot({ carried: [...BOMB, RG_ITEM.COOKED_RABBIT.id], tile: CATAPULT })))).toContain('catapult guard');
    });

    test('the rabbits are walked to inside a pocket, never the sealed grove', () => {
        expect(rabbitSite(ELF_CAMP, RG_STAGE.SPOKEN_IORWERTH2)).toEqual(RG_RABBIT_SITES[3]!);
        expect(rabbitSite({ x: 2189, z: 3223, level: 0 }, RG_STAGE.SPOKEN_IORWERTH2)).toEqual(RG_RABBIT_SITES[0]!);
        expect(rabbitSite(CATAPULT, RG_STAGE.SPOKEN_IORWERTH2)).not.toEqual({ x: 2230, z: 3238, level: 0 });
    });
});

describe("Iorwerth's letter at stages 13 and 14", () => {
    for (const stage of [RG_STAGE.REPORTED_IORWERTH, RG_STAGE.SPOKEN_ARIANWYN]) {
        test(`stage ${stage}: a banked letter is drawn back`, () => {
            const step = decide(snapshot({ stage, banked: [RG_ITEM.MESSAGE.id] }));
            expect(step.kind === 'withdraw' && step.items[0]?.id).toBe(RG_ITEM.MESSAGE.id);
        });

        test(`stage ${stage}: an unread bank is read first`, () => {
            expect(decide(snapshot({ stage, bankKnown: false })).kind).toBe('scanBank');
        });

        test(`stage ${stage}: none anywhere asks Lord Iorwerth through the palisade, once`, () => {
            expect(name(decide(snapshot({ stage })))).toContain('another copy');
            LetterState.refused = true;
            expect(name(decide(snapshot({ stage })))).toContain('wait: ');
        });
    }

    test('in Tirannwn with none banked he is asked on the spot; with one banked the walk out reaches it', () => {
        expect(name(decide(snapshot({ stage: RG_STAGE.REPORTED_IORWERTH, tile: ELF_CAMP })))).toContain('another copy');
        expect(name(decide(snapshot({ stage: RG_STAGE.REPORTED_IORWERTH, tile: ELF_CAMP, banked: [RG_ITEM.MESSAGE.id] })))).toContain('Arandar');
    });
});

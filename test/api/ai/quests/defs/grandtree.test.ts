import { customName, itemCounts, nameCounts, talkTarget } from '../../../../lib/questSteps.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import { afterEach, describe, expect, test } from 'bun:test';

import { GT_OBJ, GT_ROOTS, GT_STAGE, GT_TILE, NARNODE_TRANSLATION } from '#/bot/api/ai/quests/defs/grandtree/areas.js';
import { decide, decideAt, grandtree } from '#/bot/api/ai/quests/defs/grandtree/index.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { talkThrough } from '#/bot/api/ai/quests/exec/primitives.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { KARAMJA_FARE } from '#/bot/api/ai/quests/defs/grandtree/index.js';
import { packFields, runDeposit, slots, type PackSlot } from '../deposit-step.fixture.js';

interface Options {
    journal?: QuestSnapshot['journal'];
    stage?: number;
    invIds?: number[];
    inv?: string[];
    worn?: string[];
    bank?: string[];
    bankIds?: number[];
    bankKnown?: boolean;
    tile?: { x: number; z: number; level: number };
    freeSlots?: number;
}

const STRONGHOLD = { x: 2466, z: 3497, level: 0 };
const KARAMJA = { x: 2999, z: 3043, level: 0 };
const CAVES = { x: 2491, z: 9864, level: 0 };

function snap(options: Options = {}): QuestSnapshot {
    return {
        journal: options.journal ?? 'inProgress',
        inv: new Map([...nameCounts(options.inv ?? []), ['mind rune', 150], ['air rune', 150]]),
        invIds: itemCounts(options.invIds ?? []),
        worn: new Set((options.worn ?? []).map(n => n.toLowerCase())),
        noProgress: 0,
        bankCoins: 2_000_000,
        stage: options.stage,
        bank: nameCounts(options.bank ?? []),
        bankIds: itemCounts(options.bankIds ?? []),
        bankKnown: options.bankKnown ?? true,
        tile: options.tile ?? STRONGHOLD,
        freeSlots: options.freeSlots ?? 20
    };
}

afterEach(() => {
    QuestFood.name = 'Trout';
});

describe('The Grand Tree decide()', () => {
    test('a green quest list is done and a blank one waits', () => {
        expect(decide(snap({ journal: 'complete' })).kind).toBe('done');
        expect(decide(snap({ journal: 'unknown' })).kind).toBe('wait');
    });

    test('an unreadable journal waits rather than restarting the quest', () => {
        const step = decide(snap({ stage: undefined }));

        expect(step.kind).toBe('wait');
        expect(step.kind === 'wait' && step.reason).toContain('stage unavailable');
    });

    test('starts by talking to King Narnode', () => {
        expect(customName(decide(snap({ journal: 'notStarted', stage: GT_STAGE.NOT_STARTED }))))
            .toBe('start the quest with King Narnode');
    });

    test('banks junk when the pack has no room for the bark sample and the book', () => {
        const step = decide(snap({ stage: GT_STAGE.NOT_STARTED, freeSlots: 1 }));

        expect(step.kind).toBe('deposit');
        expect(step.kind === 'deposit' && step.keep).toContain('bark sample');
    });

    test('carries the bark sample to Hazelmere, then the message back to the King', () => {
        expect(talkTarget(decide(snap({ stage: GT_STAGE.STARTED, invIds: [GT_OBJ.BARK] })))).toBe('Hazelmere');
        expect(talkTarget(decide(snap({ stage: GT_STAGE.SPOKEN_HAZELMERE })))).toBe('King Narnode Shareen');
    });

    test('a lost bark sample goes back to the King for another rather than to Hazelmere', () => {
        expect(talkTarget(decide(snap({ stage: GT_STAGE.STARTED })))).toBe('King Narnode Shareen');
    });

    test('relays the message to Glough and reports back', () => {
        expect(talkTarget(decide(snap({ stage: GT_STAGE.RELAYED_MESSAGE })))).toBe('Glough');
        expect(talkTarget(decide(snap({ stage: GT_STAGE.SPOKEN_GLOUGH })))).toBe('King Narnode Shareen');
    });

    test('visits the prisoner, then searches the cupboard he points at', () => {
        expect(customName(decide(snap({ stage: GT_STAGE.FOUND_PRISONER })))).toBe('talk to Charlie in the jail');
        expect(customName(decide(snap({ stage: GT_STAGE.SPOKEN_PRISONER })))).toBe("search Glough's cupboard");
    });

    test('takes the journal back to Glough and expects the cage', () => {
        expect(customName(decide(snap({ stage: GT_STAGE.FOUND_JOURNAL }))))
            .toBe('confront Glough and get out of his cage');
    });

    test('stage 80 flies out of the stronghold, and talks to the foreman once it lands', () => {
        const home = snap({ stage: GT_STAGE.RELEASED_PRISON, tile: STRONGHOLD });
        home.inv.set('coins', KARAMJA_FARE);
        expect(customName(decide(home))).toBe('take the glider to Karamja');
        expect(customName(decide(snap({ stage: GT_STAGE.RELEASED_PRISON, tile: KARAMJA }))))
            .toBe('get the lumber order from the foreman');
    });

    test('stage 90 rides the cart back in from outside, and talks to Charlie once inside', () => {
        expect(customName(decide(snap({ stage: GT_STAGE.OBTAINED_LUMBER_ORDER, tile: KARAMJA }))))
            .toBe("ride Femi's cart into the stronghold");
        expect(customName(decide(snap({ stage: GT_STAGE.OBTAINED_LUMBER_ORDER, tile: STRONGHOLD }))))
            .toBe('talk to Charlie in the jail');
    });

    test('stage 100 fetches the key before it opens the chest', () => {
        expect(customName(decide(snap({ stage: GT_STAGE.CLUE_CHARLIE }))))
            .toBe('ask Anita for the chest key');
        expect(customName(decide(snap({ stage: GT_STAGE.CLUE_CHARLIE, invIds: [GT_OBJ.KEY] }))))
            .toBe("unlock Glough's chest");
    });

    test('the plans need four free slots for the twigs the King answers with', () => {
        const holding = { stage: GT_STAGE.FOUND_INVASION_PLANS, invIds: [GT_OBJ.INVASION_PLANS] };
        expect(decide(snap({ ...holding, freeSlots: 3 })).kind).toBe('deposit');
        expect(talkTarget(decide(snap(holding)))).toBe('King Narnode Shareen');
    });

    test('plans lost after the chest was opened re-run the chest instead of parking', () => {
        expect(customName(decide(snap({ stage: GT_STAGE.FOUND_INVASION_PLANS, invIds: [GT_OBJ.KEY] }))))
            .toBe("unlock Glough's chest");
    });

    test('the caves are re-entered before anything past the demon is attempted', () => {
        expect(customName(decide(snap({ stage: GT_STAGE.DEFEATED_BLACK_DEMON, tile: STRONGHOLD }))))
            .toBe('drop back into the root caves');
        expect(customName(decide(snap({ stage: GT_STAGE.SEARCHING_DACONIA, tile: STRONGHOLD }))))
            .toBe('drop back into the root caves');
    });

    test('lays each held twig on its own pillar, in the order the trapdoor checks them', () => {
        const all = snap({ stage: GT_STAGE.GIVEN_TWIGS, invIds: [GT_OBJ.TWIG_T, GT_OBJ.TWIG_U, GT_OBJ.TWIG_Z, GT_OBJ.TWIG_O] });
        expect(customName(decide(all))).toBe('lay twig 1 of 4 on its pillar');

        const twoLeft = snap({ stage: GT_STAGE.GIVEN_TWIGS, invIds: [GT_OBJ.TWIG_Z, GT_OBJ.TWIG_O] });
        expect(customName(decide(twoLeft))).toBe('lay twig 3 of 4 on its pillar');
    });

    test('stage 120 at the King withdraws all four banked Twigs by id', () => {
        QuestFood.name = 'Shark';
        const state = snap({ stage: 120, bankIds: [789, 790, 791, 792], freeSlots: 7 });
        state.inv.set('shark', 15);
        const step = decide(state);

        expect(step.kind).toBe('withdraw');
        expect(step.kind === 'withdraw' && step.items).toEqual([
            { name: 'Twigs', id: 789, qty: 1 },
            { name: 'Twigs', id: 790, qty: 1 },
            { name: 'Twigs', id: 791, qty: 1 },
            { name: 'Twigs', id: 792, qty: 1 }
        ]);
    });

    test('stage 120 collects only missing banked twigs before climbing', () => {
        const state = { stage: GT_STAGE.GIVEN_TWIGS, invIds: [789], bankIds: [789, 792] };
        const step = decide(snap({ ...state, freeSlots: 1 }));

        expect(step.kind === 'withdraw' && step.items).toEqual([{ name: 'Twigs', id: 792, qty: 1 }]);
        expect(decide(snap({ ...state, freeSlots: 0 })).kind).toBe('deposit');
        expect(customName(decide(snap({ ...state, tile: GT_TILE.pillarFloor }))))
            .toBe("climb down out of Glough's tree for the kit");
    });

    test('stage 120 checks an unread bank before asking the King for replacements', () => {
        QuestFood.name = null;
        expect(decide(snap({ stage: GT_STAGE.GIVEN_TWIGS, bankKnown: false })).kind).toBe('scanBank');
    });

    test('stage 120 asks the King for replacements when the pack and bank hold no twigs', () => {
        expect(talkTarget(decide(snap({ stage: GT_STAGE.GIVEN_TWIGS })))).toBe('King Narnode Shareen');
    });

    test('kits up for the demon while the trapdoor is still shut', () => {
        QuestFood.name = 'Lobster';
        const step = decide(snap({ stage: GT_STAGE.UNLOCKED_TRAPDOOR, bank: ['lobster', 'lobster', 'lobster'] }));

        expect(step.kind).toBe('withdraw');
        expect(step.kind === 'withdraw' && step.items[0]?.name).toBe('Lobster');
    });

    test('the kit is bought at stage 120, before the first climb to the pillars', () => {
        QuestFood.name = 'Lobster';
        const step = decide(snap({
            stage: GT_STAGE.GIVEN_TWIGS,
            invIds: [GT_OBJ.TWIG_T],
            bank: ['lobster', 'lobster', 'lobster']
        }));

        expect(step.kind).toBe('withdraw');
    });

    test('a kit still owed from the pillar floor climbs down for it rather than banking in the pocket', () => {
        QuestFood.name = 'Lobster';
        const pillars = { x: 2486, z: 3465, level: 2 };
        expect(customName(decide(snap({ stage: GT_STAGE.GIVEN_TWIGS, tile: pillars, bank: ['lobster'] }))))
            .toBe("climb down out of Glough's tree for the kit");
        expect(customName(decide(snap({ stage: GT_STAGE.UNLOCKED_TRAPDOOR, tile: pillars, bank: ['lobster'] }))))
            .toBe("climb down out of Glough's tree for the kit");
    });

    test('an unknown bank is scanned before the demon rather than guessed at', () => {
        QuestFood.name = 'Lobster';
        const step = decide(snap({ stage: GT_STAGE.UNLOCKED_TRAPDOOR, bankKnown: false }));

        expect(step.kind).toBe('scanBank');
    });

    test('once the pack is stocked, stage 130 goes down the trapdoor', () => {
        QuestFood.name = 'Lobster';
        const stocked = Array.from({ length: 10 }, () => 'Lobster');
        expect(customName(decide(snap({ stage: GT_STAGE.UNLOCKED_TRAPDOOR, inv: stocked }))))
            .toBe('take the trapdoor and kill the Black Demon');
    });

    test('preparation stops at the door — inside the caves nothing banks', () => {
        QuestFood.name = 'Lobster';
        const step = decide(snap({ stage: GT_STAGE.UNLOCKED_TRAPDOOR, tile: CAVES, bank: ['lobster'] }));

        expect(customName(step)).toBe('take the trapdoor and kill the Black Demon');
    });

    test('reports the fight to the King underground, then hunts the roots', () => {
        expect(talkTarget(decide(snap({ stage: GT_STAGE.DEFEATED_BLACK_DEMON, tile: CAVES }))))
            .toBe('King Narnode Shareen');
        expect(customName(decide(snap({ stage: GT_STAGE.SEARCHING_DACONIA, tile: CAVES }))))
            .toBe('search the roots for the Daconia rock');
        expect(customName(decide(snap({ stage: GT_STAGE.SEARCHING_DACONIA, tile: CAVES, invIds: [GT_OBJ.DACONIA] }))))
            .toBe('give the King the Daconia rock');
    });

    test('a banked Daconia rock is withdrawn on the surface, since no root gives a second', () => {
        const step = decide(snap({ stage: GT_STAGE.SEARCHING_DACONIA, bankIds: [GT_OBJ.DACONIA] }));

        expect(step.kind).toBe('withdraw');
        expect(step.kind === 'withdraw' && step.items[0]?.id).toBe(GT_OBJ.DACONIA);
    });

    test('a banked Daconia rock climbs out of the caves for it', () => {
        expect(customName(decide(snap({ stage: GT_STAGE.SEARCHING_DACONIA, tile: CAVES, bankIds: [GT_OBJ.DACONIA] }))))
            .toBe('climb out of the root caves for the banked Daconia rock');
    });

    test('stage 150 reads an unknown bank before dropping back into the caves', () => {
        expect(decide(snap({ stage: GT_STAGE.SEARCHING_DACONIA, bankKnown: false })).kind).toBe('scanBank');
    });

    test('a full pack makes a slot for the rock before the roots', () => {
        expect(decide(snap({ stage: GT_STAGE.SEARCHING_DACONIA, freeSlots: 0 })).kind).toBe('deposit');
        expect(customName(decide(snap({ stage: GT_STAGE.SEARCHING_DACONIA, tile: CAVES, freeSlots: 0 }))))
            .toBe('climb out of the root caves for a free slot for the rock');
    });

    test('an unread bank only sends the caves up after a full round of empty roots', () => {
        const below = snap({ stage: GT_STAGE.SEARCHING_DACONIA, tile: CAVES, bankKnown: false });

        expect(customName(decideAt(below, 0))).toBe('search the roots for the Daconia rock');
        expect(customName(decideAt(below, 1))).toBe('climb out of the root caves for a bank read after a round of empty roots');
    });

    test('the underground King is the one stage 140 walks to', () => {
        const step = decide(snap({ stage: GT_STAGE.DEFEATED_BLACK_DEMON, tile: CAVES }));

        expect(step.kind === 'talk' && step.stop.anchor.z).toBe(GT_TILE.narnodeUnder.z);
    });

    test('stage 140 continues through the guard summon and passage inspection', async () => {
        const step = decide(snap({ stage: 140, tile: { x: 2466, z: 9897, level: 0 } }));
        if (step.kind !== 'talk') throw new Error('Expected the underground King');
        const pauses = new Map([[5, 1], [6, 7], [8, 5]]);
        let pages = 0;
        let tick = 0;
        let nextPage = 0;
        const visible = () => pages < 17 && tick >= nextPage;
        const restoreChat = stubProps(ChatDialog, {
            isOpen: visible,
            canContinue: visible,
            options: () => [],
            continue: async () => {
                nextPage = tick + (pauses.get(++pages) ?? 0);
                return true;
            }
        });
        const restoreTime = stubProps(Execution, {
            delayTicks: async n => { tick += n; },
            delayUntil: async (ready, ms = 6000) => {
                const deadline = tick + Math.floor(ms / 600);
                while (!ready() && tick < deadline) tick++;
                return ready();
            }
        });
        try {
            const { npc, prefer, gapMs } = step.stop;
            expect(await talkThrough(npc, prefer, () => {}, gapMs)).toBe(true);
            expect(pages).toBe(17);
        } finally {
            restoreTime();
            restoreChat();
        }
    });
});

describe('The Grand Tree makes room for what it is handed', () => {
    const COINS: PackSlot = { id: 995, name: 'Coins', count: 5000 };
    const PLANS: PackSlot = { id: GT_OBJ.INVASION_PLANS, name: 'Invasion plans' };
    const RUNES: PackSlot[] = [{ id: 558, name: 'Mind rune', count: 150 }, { id: 556, name: 'Air rune', count: 150 }];
    const TWIGS: PackSlot[] = [GT_OBJ.TWIG_T, GT_OBJ.TWIG_U, GT_OBJ.TWIG_Z, GT_OBJ.TWIG_O].map(id => ({ id, name: 'Twigs' }));
    const holding = (stage: number, pack: readonly PackSlot[], options: Options = {}): QuestSnapshot => ({ ...snap({ stage, ...options }), ...packFields(pack) });

    test.each<[string, PackSlot[]]>([
        ['with the Strike runes already bought', [COINS, PLANS, ...RUNES, ...slots(333, 'Trout', 21)]],
        ['with the Strike runes still to draw', [COINS, PLANS, ...slots(333, 'Trout', 23)]]
    ])('a pack of nothing but kept items banks its surplus food, %s', async (_, pack) => {
        const step = decide(holding(GT_STAGE.FOUND_INVASION_PLANS, pack));
        const after = await runDeposit(step, pack);

        expect(after.ok).toBe(true);
        expect(after.free).toBeGreaterThanOrEqual(4);
        for (const kept of pack.filter(slot => slot.id !== 333)) expect(after.held.get(kept.id)).toBe(kept.count ?? 1);
        expect(after.held.get(333)).toBe(8);
        expect(talkTarget(decide(holding(GT_STAGE.FOUND_INVASION_PLANS, after.pack)))).toBe('King Narnode Shareen');
        // Why: the twigs land in the slots just made, and the next stage draws two rune stacks on top of them.
        expect(decide(holding(GT_STAGE.GIVEN_TWIGS, [...after.pack, ...TWIGS], { bank: ['mind rune', 'air rune'] })).kind).not.toBe('wait');
    });

    test.each<[string, number, PackSlot[]]>([
        ['the start', GT_STAGE.NOT_STARTED, []],
        ['a lost bark sample', GT_STAGE.STARTED, []],
        ['the twigs', GT_STAGE.FOUND_INVASION_PLANS, [PLANS]],
        ['the Daconia rock', GT_STAGE.SEARCHING_DACONIA, []]
    ])('everything the quest has no use for leaves the pack, room for %s', async (_, stage, questItems) => {
        const kept = [COINS, ...questItems, ...RUNES, ...slots(333, 'Trout', 3)];
        // Why: raw trout only shares a word with the food the quest keeps.
        const junk = [...slots(335, 'Raw trout', 10), { id: 1511, name: 'Logs' }];
        const pack = [...kept, ...junk, ...slots(526, 'Bones', 28 - kept.length - junk.length)];
        const after = await runDeposit(decide(holding(stage, pack)), pack);

        expect(after.ok).toBe(true);
        expect([...after.held.keys()].sort()).toEqual(kept.map(slot => slot.id).filter((id, i, ids) => ids.indexOf(id) === i).sort());
        expect(after.held.get(333)).toBe(3);
    });

    test('banking junk also banks the surplus food, so the Strike runes still fit beside the twigs', async () => {
        const pack = [COINS, PLANS, ...slots(333, 'Trout', 22), ...slots(1511, 'Logs', 4)];
        const after = await runDeposit(decide(holding(GT_STAGE.FOUND_INVASION_PLANS, pack)), pack);

        expect(after.ok).toBe(true);
        expect(after.held.get(333)).toBe(8);
        const runes = decide(holding(GT_STAGE.GIVEN_TWIGS, [...after.pack.filter(slot => slot.id !== PLANS.id), ...TWIGS], { bank: ['mind rune', 'air rune'] }));
        expect(runes).toMatchObject({ kind: 'withdraw', items: [{ name: 'Mind rune' }, { name: 'Air rune' }] });
    });

    // Why: the King gives no twigs to a pack with fewer than four free slots, so going on without the room would ask him forever.
    test('a pack nothing can leave still asks for the room, by number and with a reason to park on', () => {
        const step = decide(holding(GT_STAGE.FOUND_INVASION_PLANS, [COINS, PLANS, ...slots(GT_OBJ.TWIG_T, 'Twigs', 23)]));

        expect(step).toMatchObject({ kind: 'deposit', room: 4 });
        expect(step.kind === 'deposit' && step.reason).toBeTruthy();
    });
});

describe('The Grand Tree module', () => {
    test('keeps every quest item off the spillover deposit', () => {
        expect(grandtree.tools).toContain('twigs');
        expect(grandtree.tools).toContain('daconia rock');
    });

    test('every root is searched from beside its west edge, never from a corner', () => {
        for (const { sw, stand } of GT_ROOTS) {
            expect(stand.x).toBe(sw.x - 1);
            expect(stand.z).toBeGreaterThanOrEqual(sw.z);
            expect(stand.z).toBeLessThanOrEqual(sw.z + 2);
        }
    });

    test('banks wherever it is standing, since the quest crosses three kingdoms', () => {
        expect(grandtree.bank).toBe('nearest');
    });

    test('carries a float Femi\'s 1000gp cart fare and the Brimhaven fare both fit inside', () => {
        expect(grandtree.coinFloat).toBeGreaterThanOrEqual(1030);
    });

    test('the translation answers are ordered so the two "None of the above." pages fall through', () => {
        expect(NARNODE_TRANSLATION.indexOf('None of the above.'))
            .toBeGreaterThan(NARNODE_TRANSLATION.indexOf("A man came to me with the King's seal."));
        expect(NARNODE_TRANSLATION.indexOf('None of the above.'))
            .toBeGreaterThan(NARNODE_TRANSLATION.indexOf('And Daconia rocks will kill the tree!'));
    });
});

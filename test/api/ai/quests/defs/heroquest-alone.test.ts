import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { reader } from '#/bot/adapter/ClientAdapter.js';
import { HERO_ID, HERO_TILE } from '#/bot/api/ai/quests/defs/heroquest/areas.js';
import { HeroConfig, resetHeroGangCache } from '#/bot/api/ai/quests/defs/heroquest/config.js';
import { farmHarralander } from '#/bot/api/ai/quests/defs/heroquest/eel.js';
import { decide } from '#/bot/api/ai/quests/defs/heroquest/index.js';
import { HERO_STAGE } from '#/bot/api/ai/quests/defs/heroquest/journal.js';
import { resetHeroHandoffState } from '#/bot/api/ai/quests/defs/heroquest/partner.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import { heroSnapshot } from './heroquest-snapshot.fixture.js';

type Stack = [number, number];
const chosenFood = QuestFood.name;

function snap(stage: number, items: Stack[] = [], over: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return heroSnapshot({
        stage,
        progress: { stage, flags: new Set() },
        invIds: new Map<number, number>([[HERO_ID.COINS, 5_000], ...items]),
        combatLevel: 100,
        ...over
    });
}

function nameOf(step: QuestStep): string {
    return step.kind === 'custom' ? step.name : step.kind;
}

function rival(stage?: number, hasKey?: boolean): void {
    HeroConfig.partner = 'rival';
    HeroConfig.partnerStage = stage;
    HeroConfig.partnerHasKey = hasKey;
}

beforeEach(() => {
    QuestFood.name = 'Lobster';
    resetHeroHandoffState();
    spyOn(Skills, 'level').mockReturnValue(99);
});

afterEach(() => {
    mock.restore();
    HeroConfig.partner = '';
    HeroConfig.partnerStage = undefined;
    HeroConfig.partnerHasKey = undefined;
    resetHeroGangCache();
});

afterAll(() => { QuestFood.name = chosenFood; });

describe('a looted chest and a rival', () => {
    const looted = snap(HERO_STAGE.BLACKARM_LOOTED, [[HERO_ID.CANDLESTICK, 2]]);

    test('that has shot Grip, or may have, is offered the second candlestick', () => {
        for (const [stage, hasKey] of [
            [HERO_STAGE.PHOENIX_KILLED_GRIP, false], [HERO_STAGE.PHOENIX_CHARLIE, true], [undefined, undefined]
        ] as const) {
            rival(stage, hasKey);
            expect(nameOf(decide(looted))).toBe('give-candlestick with rival');
        }
    });

    // Why: that rival waits for a key, so both stood at the meeting point until the quest was given up.
    test('that has yet to shoot Grip does not keep the candlestick from Katrine', () => {
        for (const stage of [HERO_STAGE.STARTED, HERO_STAGE.PHOENIX_SPOKEN, HERO_STAGE.PHOENIX_ALFONSE, HERO_STAGE.PHOENIX_CHARLIE]) {
            rival(stage, false);
            expect(nameOf(decide(looted))).toBe('give Katrine the candlestick');
        }
    });
});

const EEL: Stack = [HERO_ID.LAVA_EEL, 1];
const FEATHER: Stack = [HERO_ID.FEATHER, 1];
const GLOVES: Stack = [HERO_ID.ICE_GLOVES, 1];
const KEY: Stack = [HERO_ID.MISC_KEY, 1];
const OIL: Stack[] = [[HERO_ID.BLAMISH_OIL, 1], [HERO_ID.FISHING_ROD, 1]];
const OIL_THE_ROD = 'rub the blamish oil into the fishing rod';
const SAIL = 'sail from Port Sarim to Entrana';
const BOW_WORN = { wornIds: new Set<number>([HERO_ID.OAK_LONGBOW, HERO_ID.STEEL_ARROW]) };
const RIVAL_STAGES = [HERO_STAGE.PHOENIX_CHARLIE, HERO_STAGE.PHOENIX_KILLED_GRIP, HERO_STAGE.BLACKARM_PAPERS_GIVEN];

// Why: these stages had nothing to do without a rival, and the quest was given up after three waits.
describe('without a rival the account goes on alone', () => {
    test('with the lava eel first, then the feather', () => {
        for (const stage of RIVAL_STAGES) {
            expect(nameOf(decide(snap(stage, OIL)))).toBe(OIL_THE_ROD);
            expect(nameOf(decide(snap(stage, [EEL, GLOVES])))).toBe(SAIL);
        }
    });

    test('until both are owned, and then it waits or readies the armband as before', () => {
        const done = (stage: number) => decide(snap(stage, [EEL, FEATHER], BOW_WORN));
        expect(done(HERO_STAGE.PHOENIX_KILLED_GRIP)).toMatchObject({ kind: 'wait', reason: 'waiting on the rival to hand over a candlestick' });
        expect(nameOf(done(HERO_STAGE.PHOENIX_CHARLIE))).toBe('shoot Grip through the arrow slit');
        expect(nameOf(done(HERO_STAGE.BLACKARM_PAPERS_GIVEN))).toContain('ask Grip');
    });

    test('and not once a rival is known, by name or by its own message', () => {
        for (const stage of [undefined, HERO_STAGE.BLACKARM_PAPERS_GIVEN]) {
            rival(stage);
            expect(nameOf(decide(snap(HERO_STAGE.PHOENIX_CHARLIE, OIL, BOW_WORN)))).toBe('take-key with rival');
        }
    });

    test('and not before a leg of the armband that needs nobody', () => {
        expect(nameOf(decide(snap(HERO_STAGE.PHOENIX_KILLED_GRIP, [...OIL, [HERO_ID.CANDLESTICK, 1]])))).toBe('give Straven the candlestick');
        expect(nameOf(decide(snap(HERO_STAGE.BLACKARM_LOOTED, [...OIL, [HERO_ID.CANDLESTICK, 1]])))).toBe('give Katrine the candlestick');
        expect(nameOf(decide(snap(HERO_STAGE.BLACKARM_PAPERS_GIVEN, [...OIL, [HERO_ID.GRIP_KEYS, 1]])))).toContain('treasure room');
    });

    // Why: the strip for Entrana banks the key, and Grip issues no other while one is in the bank.
    test('but not to Entrana with a key of Grip in the pack', () => {
        for (const stage of RIVAL_STAGES) {
            const step = decide(snap(stage, [EEL, GLOVES, KEY], { ...BOW_WORN, inv: new Map([['ice gloves', 1], ['miscellaneous key', 1]]) }));
            expect(step.kind).not.toBe('deposit');
            expect(nameOf(step)).not.toBe(SAIL);
        }
    });

    // Why: the Ice Queen is fought with a sword, so a bow asked for first would swap the two forever.
    test('and leaves the bow for the arrow slit alone until the feather is had', () => {
        const step = decide(snap(HERO_STAGE.PHOENIX_CHARLIE, [EEL, [HERO_ID.OAK_LONGBOW, 1], [HERO_ID.STEEL_ARROW, 150]], { wornIds: new Set([1303]) }));
        expect(step).not.toMatchObject({ kind: 'equip', item: 'Oak longbow' });
        expect(decide(snap(HERO_STAGE.PHOENIX_CHARLIE, [EEL, FEATHER, [HERO_ID.OAK_LONGBOW, 1]]))).toMatchObject({ kind: 'equip', item: 'Oak longbow' });
    });

    test('and out of the mansion first', () => {
        const inside = decide(snap(HERO_STAGE.BLACKARM_PAPERS_GIVEN, OIL, { tile: HERO_TILE.CABINET_STAND }));
        expect(nameOf(inside)).toBe('leave the sealed Brimhaven pocket');
    });
});

describe('the herb a druid drops', () => {
    const undo: (() => void)[] = [];
    afterEach(() => undo.splice(0).reverse().forEach(fn => fn()));

    // Why: a refused click waits for nothing, and a loop that goes round on it in the same tick freezes the page until its time is up.
    test('is tried again on the next tick after a refused Take', async () => {
        let ticks = 0;
        const tries: number[] = [];
        const held = () => tries.length > 3 ? [{ id: HERO_ID.UNID_HARRALANDER, slot: 0, count: 1, name: 'Herb', comId: 3214, ops: [] }] : [];
        undo.push(
            stubProps(performance, { now: () => ticks * 600 }),
            stubProps(EventSignal, { pending: () => false }),
            stubProps(Execution, {
                delayTicks: async n => { ticks += n; },
                delayUntil: async cond => cond()
            }),
            stubProps(reader, {
                inventory: held,
                inventorySize: () => 28,
                bankComId: () => -1,
                groundItems: () => [{ id: HERO_ID.UNID_HARRALANDER, name: 'Herb', count: 1, ops: [null, null, 'Take'], tile: HERO_TILE.CHAOS_DRUIDS, distance: 1 }],
                toLocal: () => ({ lx: 1, lz: 1 })
            }),
            stubProps(Traversal, { walkResilient: async () => true }),
            stubProps(Input, { takeObj: () => tries.push(ticks) > 3 })
        );

        expect(await farmHarralander(() => {})).toBe(true);
        expect(tries).toEqual([0, 1, 2, 3]);
    });
});

describe('a rival that turns up in the middle of a solo leg', () => {
    const at = (tile: QuestSnapshot['tile'], items: Stack[]) => nameOf(decide(snap(HERO_STAGE.PHOENIX_CHARLIE, items, { ...BOW_WORN, tile })));
    beforeEach(() => { rival(HERO_STAGE.BLACKARM_PAPERS_GIVEN); });

    test('waits for the feather the account sailed to Entrana for', () => {
        expect(at(HERO_TILE.FIREBIRD, [EEL, GLOVES])).toBe('take the firebird feather');
        expect(at(HERO_TILE.FIREBIRD, [EEL, GLOVES, FEATHER])).toBe('sail back from Entrana');
        expect(at(HERO_TILE.FIREBIRD, [])).toBe('take-key with rival');
    });

    test('is walked to only from outside the two Taverley doors', () => {
        expect(at(HERO_TILE.LAVA_FISH, [])).toBe('leave the deep dungeon');
        expect(at(HERO_TILE.VELRAK, [])).toBe("leave Velrak's cell");
        expect(at(HERO_TILE.CHAOS_DRUIDS, [])).toBe('take-key with rival');
    });
});

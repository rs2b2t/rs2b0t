import { customName, nameCounts } from '../../../../lib/questSteps.js';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { actions, reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { fight } from '#/bot/api/ai/quests/defs/trollstronghold/combat.js';
import { questFoodRequest } from '#/bot/api/ai/quests/engine/preparationPolicy.js';
import { prepareQuestRetaliation } from '#/bot/api/ai/quests/engine/retaliation.js';
import { resumePreparation } from '#/bot/api/ai/quests/engine/resumePreparation.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { foeByNpc, foeMaxHit } from '#/bot/api/ai/quests/fight/melee.js';
import { prayerUpkeep, QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { foodHealAmount } from '#/bot/api/combat/food.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { NPC_COMBAT_DB } from '#/bot/data/npccombatdb.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { resolveDangerZones } from '#/bot/event/webwalk/data/dangerZones.js';
import { DOOR_AVOID_STRIKES, noteFailedDoor } from '#/bot/event/webwalk/exec/doorCrossing.js';
import { emptyWorldStateData } from '#/bot/event/webwalk/worldStateData.js';
import { Input } from '#/bot/input/Input.js';
import { resolveSustainPolicy, selectSustainConsumable } from '#/bot/scripts/AIOQuester/AIOQuesterLogic.js';
import { loadDefaultFinder } from '../../../../lib/navigation.js';
import { stubProps } from '../../../../lib/stubSingletons.js';
import {
    committed,
    decide,
    FALADOR_WEST_BANK,
    FOOD_TARGET,
    ITEM,
    parseTrollStrongholdJournal,
    TROLL_FLAG,
    TROLL_STAGE,
    trollZone,
    trollstronghold
} from '#/bot/api/ai/quests/defs/trollstronghold/index.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { QuestLoadout } from '#/bot/api/ai/quests/gear.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';

const BURTHORPE: WorldTile = { x: 2896, z: 3528, level: 0 };
const ARENA: WorldTile = { x: 2912, z: 3613, level: 0 };
const STRONGHOLD: WorldTile = { x: 2837, z: 10090, level: 2 };
const PRISON: WorldTile = { x: 2833, z: 10078, level: 0 };
const SECRET_WAY: WorldTile = { x: 2856, z: 3613, level: 0 };
const MOUNTAIN: WorldTile = { x: 2840, z: 3690, level: 0 };
const CAVE_MOUTH: WorldTile = { x: 2908, z: 3654, level: 0 };
const TROLL_PASS: WorldTile = { x: 2907, z: 10019, level: 0 };

const FOOD = Array(FOOD_TARGET).fill('Lobster') as string[];
const COINS = Array(500).fill('Coins') as string[];
const WEAPON = 'Rune scimitar';

interface SnapshotOptions {
    journal?: QuestSnapshot['journal'];
    stage?: number;
    flags?: string[];
    inv?: string[];
    worn?: string[];
    bank?: string[];
    bankKnown?: boolean;
    tile?: WorldTile | null;
    magic?: number;
}

function snap(options: SnapshotOptions = {}): QuestSnapshot {
    const stage = options.stage ?? TROLL_STAGE.NOT_STARTED;
    const bank = nameCounts(options.bank ?? []);
    return {
        journal: options.journal ?? (stage === TROLL_STAGE.NOT_STARTED ? 'notStarted' : 'inProgress'),
        inv: nameCounts(options.inv ?? []),
        worn: new Set((options.worn ?? []).map(name => name.toLowerCase())),
        noProgress: 0,
        bankCoins: bank.get('coins') ?? 0,
        stage,
        progress: { stage, flags: new Set(options.flags ?? []) },
        bank,
        bankKnown: options.bankKnown ?? true,
        tile: options.tile === undefined ? BURTHORPE : options.tile,
        magic: options.magic,
        freeSlots: 28
    };
}

/** A pack that has already been kitted out: nothing left for prepare() to do. */
function ready(options: SnapshotOptions = {}): QuestSnapshot {
    return snap({
        journal: 'inProgress',
        inv: [...FOOD, ...COINS],
        worn: [ITEM.CLIMBING_BOOTS, WEAPON],
        ...options
    });
}

beforeEach(() => {
    QuestFood.name = 'Lobster';
    QuestLoadout.current = { name: 'quest', worn: { righthand: WEAPON }, carry: [{ item: 'Lobster', qty: 16 }] };
});

describe('Troll Stronghold journal stage parsing', () => {
    test.each([
        [
            '@dbl@I can start this quest by speaking to @dre@Denulth@dbl@ in his tent at the @dre@Imperial Guard Camp@dbl@ in @dre@Burthorpe@dbl@ after completing the @dre@Death Plateau Quest',
            0
        ],
        [
            '@dbl@I promised @dre@Denulth@dbl@ that I would rescue @dre@Godric@dbl@ from the @dre@Troll Stronghold',
            10
        ],
        [
            '@dbl@I promised @dre@Denulth@dbl@ that I would rescue @dre@Godric@dbl@ from the @dre@Troll Stronghold||@str@I got some climbing boots from Tenzing.||@dbl@I have to defeat the @dre@Troll Champion@dbl@ to get past the @dre@Arena',
            10
        ],
        [
            '@dbl@I promised Denulth||@str@I have defeated the Troll Champion.||@dbl@I have to find a way to get into the @dre@Troll Stronghold',
            20
        ],
        [
            '@str@I have defeated the Troll Champion.||@str@I have found my way into the Troll Stronghold||@str@I have the prison key.|@dbl@I have to get into the @dre@prison',
            20
        ],
        [
            '@str@I have found my way into the prison.||@dbl@I have to rescue @dre@Godric',
            30
        ],
        [
            "@str@I have found my way into the prison.||@str@I've rescued Mad Eadgar.|@dbl@I have to rescue @dre@Godric",
            30
        ],
        [
            "@str@I've rescued Godric and Mad Eadgar.|@dbl@I should return and tell @dre@Dunstan@dbl@ his son is safe.",
            40
        ],
        [
            '@str@I talked to Dunstan and he gave me the Law Talisman|@str@as a token of thanks!||@red@QUEST COMPLETE!',
            50
        ]
    ])('maps journal text to stage %i', (text, stage) => {
        expect(parseTrollStrongholdJournal(text as string)?.stage).toBe(stage);
    });

    test('reads sub-progress flags from journal lines', () => {
        const progress = parseTrollStrongholdJournal(
            '@str@I got some climbing boots from Tenzing.||@str@I have defeated the Troll Champion.||@str@I have found my way into the Troll Stronghold||@str@I have the prison key.'
        );
        expect(progress?.stage).toBe(TROLL_STAGE.DEFEATED_DAD);
        expect(progress?.flags.has(TROLL_FLAG.BOOTS)).toBe(true);
        expect(progress?.flags.has(TROLL_FLAG.ENTERED_STRONGHOLD)).toBe(true);
        expect(progress?.flags.has(TROLL_FLAG.HAS_PRISON_KEY)).toBe(true);
    });

    test('reads the freed-Eadgar flag from both the stage-30 and stage-40 wording', () => {
        const inPrison = parseTrollStrongholdJournal(
            "@str@I have found my way into the prison.||@str@I've rescued Mad Eadgar.|@dbl@I have to rescue @dre@Godric"
        );
        expect(inPrison?.flags.has(TROLL_FLAG.FREED_EADGAR)).toBe(true);
        const freed = parseTrollStrongholdJournal(
            "@str@I've rescued Godric and Mad Eadgar.|@dbl@I should return and tell @dre@Dunstan@dbl@ his son is safe."
        );
        expect(freed?.flags.has(TROLL_FLAG.FREED_EADGAR)).toBe(true);
    });

    test('does not read the Eadgar flag when only Godric was freed', () => {
        const progress = parseTrollStrongholdJournal(
            "@str@I've rescued Godric.|@dbl@I should return and tell @dre@Dunstan@dbl@ his son is safe."
        );
        expect(progress?.stage).toBe(TROLL_STAGE.FREED_GODRIC);
        expect(progress?.flags.has(TROLL_FLAG.FREED_EADGAR)).toBe(false);
    });

    test('fails closed on incomplete journal text', () => {
        expect(parseTrollStrongholdJournal(['Troll Stronghold', 'Loading…'])).toBeUndefined();
    });
});

describe('Troll Stronghold zones', () => {
    test('classifies every leg of the route', () => {
        expect(trollZone(BURTHORPE)).toBe('mainland');
        expect(trollZone(SECRET_WAY)).toBe('secretWay');
        expect(trollZone(ARENA)).toBe('arena');
        expect(trollZone(TROLL_PASS)).toBe('trollPass');
        expect(trollZone(MOUNTAIN)).toBe('mountain');
        expect(trollZone(STRONGHOLD)).toBe('stronghold');
        expect(trollZone(PRISON)).toBe('stronghold');
        expect(trollZone({ x: 3200, z: 3200, level: 0 })).toBe('mainland');
        expect(trollZone(null)).toBe('unknown');
    });

    test('only the mainland is cheap enough to bank from', () => {
        expect(committed(trollZone(BURTHORPE))).toBe(false);
        expect(committed(trollZone(null))).toBe(false);
        for (const tile of [SECRET_WAY, ARENA, TROLL_PASS, MOUNTAIN, STRONGHOLD, PRISON]) {
            expect(committed(trollZone(tile))).toBe(true);
        }
    });
});

describe('Troll Stronghold loadout', () => {
    test('reads the bank before deciding anything about supplies', () => {
        const step = decide(snap({ stage: TROLL_STAGE.STARTED, bankKnown: false }));
        expect(step.kind).toBe('scanBank');
    });

    test('banks anything that is not part of the loadout', () => {
        const step = decide(snap({ stage: TROLL_STAGE.STARTED, inv: ['Bones', ...FOOD] }));
        expect(step.kind).toBe('deposit');
    });

    test('withdraws the coin float before the boots it has to buy', () => {
        const step = decide(snap({ stage: TROLL_STAGE.STARTED, bank: COINS }));
        expect(step.kind === 'withdraw' && step.items[0]?.name).toBe(ITEM.COINS);
    });

    test('withdraws banked climbing boots rather than buying a second pair', () => {
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: COINS,
            bank: [ITEM.CLIMBING_BOOTS]
        }));
        expect(step.kind === 'withdraw' && step.items[0]?.name).toBe(ITEM.CLIMBING_BOOTS);
    });

    test('wears the gear it just withdrew before walking off to Tenzing', () => {
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: [WEAPON, ...COINS, ...FOOD]
        }));
        expect(customName(step)).toBe(`wear ${WEAPON}`);
    });

    test('buys boots from Tenzing when the bank has none', () => {
        const step = decide(snap({ stage: TROLL_STAGE.STARTED, inv: COINS }));
        expect(customName(step)).toContain('Tenzing');
    });

    test('waits, naming the shortfall, when it cannot pay for boots', () => {
        const step = decide(snap({ stage: TROLL_STAGE.STARTED }));
        expect(step.kind === 'wait' && step.reason).toContain('Climbing boots');
    });

    test('equips boots it is carrying', () => {
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: [ITEM.CLIMBING_BOOTS, ...COINS]
        }));
        expect(customName(step)).toBe(`wear ${ITEM.CLIMBING_BOOTS}`);
    });

    test('withdraws the loadout weapon when nothing is wielded', () => {
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: COINS,
            worn: [ITEM.CLIMBING_BOOTS],
            bank: [WEAPON]
        }));
        expect(step.kind === 'withdraw' && step.items[0]?.name).toBe(WEAPON);
    });

    test('with no loadout it scavenges the best the bank holds', () => {
        QuestLoadout.current = null;
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: COINS,
            worn: [ITEM.CLIMBING_BOOTS],
            bank: ['Lobster', 'Rune scimitar', 'Mithril scimitar', 'Rune chainbody']
        }));
        const names = step.kind === 'withdraw' ? step.items.map(i => i.name) : [];
        expect(names).toContain('Rune scimitar');
        expect(names).toContain('Rune chainbody');
        expect(names).not.toContain('Mithril scimitar');
    });

    test('with no loadout and an empty bank it says so instead of parking silently', () => {
        QuestLoadout.current = null;
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: [...COINS, ...FOOD],
            worn: [ITEM.CLIMBING_BOOTS],
            bank: Array(40).fill('Lobster') as string[]
        }));
        expect(step.kind === 'wait' && step.reason).toContain('no melee weapon');
    });

    test('withdraws every piece of loadout gear it is not already wearing', () => {
        QuestLoadout.current = {
            name: 'quest',
            worn: { righthand: WEAPON, torso: 'Rune chainbody' },
            carry: [{ item: 'Lobster', qty: 16 }]
        };
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: COINS,
            worn: [ITEM.CLIMBING_BOOTS],
            bank: [WEAPON, 'Rune chainbody', ...Array(40).fill('Lobster')] as string[]
        }));
        expect(step.kind === 'withdraw' && step.items.map(i => i.name).sort())
            .toEqual(['Lobster', 'Rune chainbody', WEAPON]);
    });

    test('wears the whole kit in a single step', () => {
        QuestLoadout.current = {
            name: 'quest',
            worn: { righthand: WEAPON, torso: 'Rune chainbody', legs: 'Rune platelegs' },
            carry: []
        };
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: [...COINS, ...FOOD, WEAPON, 'Rune chainbody', 'Rune platelegs'],
            worn: [ITEM.CLIMBING_BOOTS],
            bank: []
        }));
        const name = customName(step);
        expect(name).toContain(WEAPON);
        expect(name).toContain('Rune chainbody');
        expect(name).toContain('Rune platelegs');
    });

    test('a saved platelegs loadout wears the rune skirt already in the pack', () => {
        QuestLoadout.current = { name: 'quest', worn: { legs: 'Rune platelegs' }, carry: [] };
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED, inv: [...COINS, ...FOOD, 'Rune plateskirt'],
            worn: [ITEM.CLIMBING_BOOTS], bank: ['Rune platelegs']
        }));
        expect(customName(step)).toContain('Rune plateskirt');
    });

    test('boot money rides the same bank visit as the gear', () => {
        QuestLoadout.current = { name: 'quest', worn: { righthand: WEAPON }, carry: [] };
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: [],
            worn: [],
            bank: [WEAPON, ...COINS, ...Array(40).fill('Lobster')] as string[]
        }));
        const names = step.kind === 'withdraw' ? step.items.map(i => i.name) : [];
        expect(names).toContain(ITEM.COINS);
        expect(names).toContain(WEAPON);
    });

    test('withdraws two prayer potions when the bank has them', () => {
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: COINS,
            worn: [ITEM.CLIMBING_BOOTS, WEAPON],
            bank: [...Array(40).fill('Lobster'), ...Array(5).fill('Prayer potion(4)')] as string[]
        }));
        expect(step.kind === 'withdraw'
            && step.items.find(i => i.name === 'Prayer potion(4)')?.qty).toBe(2);
    });

    test('prefers the strongest dose the bank holds', () => {
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: COINS,
            worn: [ITEM.CLIMBING_BOOTS, WEAPON],
            bank: [...Array(40).fill('Lobster'), 'Prayer potion(2)', 'Prayer potion(3)'] as string[]
        }));
        expect(step.kind === 'withdraw'
            && step.items.find(i => i.name?.startsWith('Prayer potion'))?.name).toBe('Prayer potion(3)');
    });

    test('tops up from a weaker dose when the strong one runs short', () => {
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: COINS,
            worn: [ITEM.CLIMBING_BOOTS, WEAPON],
            bank: [...Array(40).fill('Lobster'), 'Prayer potion(4)', 'Prayer potion(3)'] as string[]
        }));
        const potions = step.kind === 'withdraw'
            ? step.items.filter(i => i.name.startsWith('Prayer potion'))
            : [];
        expect(potions.reduce((n, i) => n + i.qty, 0)).toBe(2);
    });

    test('carries on without potions when the bank has none', () => {
        const step = decide(ready({ stage: TROLL_STAGE.STARTED, tile: ARENA }));
        expect(customName(step)).toContain('Dad');
    });

    test('does not bank the potions it is carrying', () => {
        const step = decide(ready({
            stage: TROLL_STAGE.STARTED,
            inv: [...FOOD, ...COINS, 'Prayer potion(4)', 'Prayer potion(4)'],
            tile: ARENA
        }));
        expect(step.kind).not.toBe('deposit');
        expect(customName(step)).toContain('Dad');
    });

    test('Strike runes for the trolls still standing ride the same bank visit', () => {
        const runes = ['Mind rune', 'Air rune', 'Fire rune'].flatMap(name => Array(2000).fill(name) as string[]);
        const drawn = (stage: number, inv: string[] = []): Record<string, number> => {
            const step = decide(snap({
                stage, magic: 43, inv: [...COINS, ...inv],
                worn: [ITEM.CLIMBING_BOOTS, WEAPON],
                bank: [...Array(40).fill('Lobster') as string[], ...runes]
            }));
            return step.kind === 'withdraw' ? Object.fromEntries(step.items.map(item => [item.name, item.qty])) : {};
        };
        expect(drawn(TROLL_STAGE.STARTED)).toEqual({ 'Lobster': FOOD_TARGET, 'Mind rune': 207, 'Air rune': 414, 'Fire rune': 621 });
        expect(drawn(TROLL_STAGE.DEFEATED_DAD)).toMatchObject({ 'Mind rune': 157 });
        expect(drawn(TROLL_STAGE.DEFEATED_DAD, [ITEM.PRISON_KEY])).toMatchObject({ 'Mind rune': 88 });
    });

    test('a bank without enough Strike runes leaves the loadout as it was', () => {
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            magic: 43,
            inv: COINS,
            worn: [ITEM.CLIMBING_BOOTS, WEAPON],
            bank: [...Array(40).fill('Lobster') as string[], ...Array(30).fill('Mind rune') as string[]]
        }));
        expect(step.kind === 'withdraw' && step.items).toEqual([{ name: 'Lobster', qty: FOOD_TARGET }]);
    });

    test('does not bank the runes and staff it is carrying', () => {
        const step = decide(ready({
            stage: TROLL_STAGE.STARTED,
            inv: [...FOOD, ...COINS, 'Mind rune', 'Air rune', 'Fire rune', 'Staff of fire']
        }));
        expect(customName(step)).toContain('Dad');
        expect(trollstronghold.tools).toContain('mind rune');
        expect(trollstronghold.tools).toContain('staff of fire');
    });

    test('withdraws food up to the target', () => {
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: COINS,
            worn: [ITEM.CLIMBING_BOOTS, WEAPON],
            bank: Array(40).fill('Lobster') as string[]
        }));
        expect(step.kind === 'withdraw' && step.items[0]).toEqual({ name: 'Lobster', qty: FOOD_TARGET });
    });

    test('waits, naming the shortfall, when the bank holds no food at all', () => {
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: COINS,
            worn: [ITEM.CLIMBING_BOOTS, WEAPON]
        }));
        expect(step.kind === 'wait' && step.reason).toContain('no combat food');
    });

    test('requests a restock at the arena gate after Dad exhausts the last Shrimps', () => {
        QuestFood.name = 'Shrimps';
        QuestLoadout.current = null;
        const state = snap({
            stage: TROLL_STAGE.STARTED, flags: [TROLL_FLAG.BOOTS], tile: { x: 2896, z: 3618, level: 0 },
            worn: [ITEM.CLIMBING_BOOTS, 'Mithril scimitar'], inv: Array<string>(488).fill('Coins')
        });
        state.freeSlots = 27;
        const bank = new Map([['raw trout', 22], ['raw salmon', 9], ['cake', 7], ['2/3 cake', 5], ['slice of cake', 24]]);
        state.bank = bank;
        expect(decide(state)).toMatchObject({ kind: 'wait', prepareFood: { item: 'Shrimps', count: 28 } });

        bank.set('shrimps', 28);
        expect(decide(state)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Shrimps', qty: 26 }] });
    });

    test('packs the Trout for Dad alongside the boot money before talking to Denulth', () => {
        const restore = stubProps(Quests, { status: () => 'complete' });
        try {
            const step = decide(snap({ worn: [WEAPON], bank: [...COINS, ...Array<string>(16).fill('Trout')] }));
            expect(step.kind === 'withdraw' && step.items).toEqual([{ name: 'Coins', qty: 500 }, { name: 'Trout', qty: 12 }]);
        } finally {
            restore();
        }
    });

    test('tops up eight carried Trout before leaving the mainland for Dad', () => {
        const step = decide(ready({
            stage: TROLL_STAGE.STARTED, inv: ['Coins', ...Array<string>(8).fill('Trout')], bank: Array<string>(8).fill('Trout')
        }));
        expect(step.kind === 'withdraw' && step.items).toEqual([{ name: 'Trout', qty: 4 }]);
    });

    test('counts carried healing before topping up for the General', () => {
        const step = decide(ready({
            stage: TROLL_STAGE.DEFEATED_DAD, inv: ['Lobster', 'Lobster', ...Array<string>(6).fill('Bread')],
            bank: Array<string>(40).fill('Bread')
        }));
        expect(step.kind === 'withdraw' && step.items).toEqual([{ name: 'Bread', qty: 6 }]);
    });

    test.each([[49, 3], [52, 7]])('survives the outbound throwers with banked cake slices at %i max HP', (maxHp, remaining) => {
        QuestFood.name = 'Shrimps';
        QuestLoadout.current = null;
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            inv: ['Coins'], worn: [ITEM.CLIMBING_BOOTS, 'Iron 2h sword', 'Mithril platebody', 'Adamant platelegs', 'Adamant full helm']
        });
        state.freeSlots = 27;
        const bank = new Map([['shrimps', 24], ['slice of cake', 38], ['2/3 cake', 1]]);
        state.bank = bank;
        const draw = decide(state);
        if (draw.kind !== 'withdraw') throw new Error(draw.kind);
        const { name, qty } = draw.items[0]!;
        const foods = resolveSustainPolicy(QuestFood.name, trollstronghold.sustain).foods;
        const pack = Array.from({ length: qty - 10 }, () => ({ name, actions: () => ['Eat'] }));
        let hp = 49;
        let previousHp = hp;
        let previousFood = 14;
        const samples = [
            [44, 14], [41, 12], [34, 12], [30, 11], [18, 11], [14, 10],
            [8, 10], [4, 9], [7, 8], [4, 8], [0, 7]
        ] as const;
        for (const [observedHp, food] of samples) {
            const bites = previousFood - food;
            const damage = previousHp - observedHp + bites * foodHealAmount('Shrimps');
            previousHp = observedHp;
            previousFood = food;
            for (let i = 0; i < bites; i++) {
                const meal = selectSustainConsumable(pack, foods, hp, maxHp);
                if (!meal) break;
                hp += foodHealAmount(meal.item.name);
                pack.shift();
            }
            hp -= damage;
            expect(hp).toBeGreaterThan(0);
        }
        expect(hp).toBe(remaining);
        expect(draw.items).toEqual([{ name: 'Slice of cake', qty: 18 }]);
        bank.set('slice of cake', 38 - qty);
        state.inv.set('slice of cake', qty);
        state.freeSlots -= qty;
        expect(customName(decide(state))).toContain('Troll General');
    });

    test('one leftover cake slice cannot send a spent pack back to the General', () => {
        QuestFood.name = 'Shrimps';
        const state = ready({ stage: TROLL_STAGE.DEFEATED_DAD, tile: MOUNTAIN, inv: ['Coins', 'Slice of cake'] });
        expect(customName(decide(state))).toContain('return through Troll Pass');
    });

    test('restocks after turning back with one Lobster even when the bank is out of food', () => {
        const state = ready({ stage: TROLL_STAGE.DEFEATED_DAD, tile: CAVE_MOUTH, inv: ['Lobster'] });
        expect(customName(decide(state))).toContain('return through Troll Pass');
        expect(decide({ ...state, tile: BURTHORPE })).toMatchObject({ kind: 'wait', prepareFood: { item: 'Lobster' } });
    });

    test('leaves room for the weapon and Prison key when drawing low-healing food', () => {
        const state = snap({
            stage: TROLL_STAGE.DEFEATED_DAD, inv: [...COINS, 'Prayer potion(4)', 'Prayer potion(4)'],
            worn: [ITEM.CLIMBING_BOOTS], bank: [WEAPON, ...Array<string>(40).fill('Cooked meat')]
        });
        const step = decide({ ...state, freeSlots: 25 });
        expect(step.kind === 'withdraw' && step.items).toEqual([{ name: WEAPON, qty: 1 }, { name: 'Cooked meat', qty: 23 }]);
    });

    test('keeps the regular food target once the Prison key is held', () => {
        const step = decide(ready({
            stage: TROLL_STAGE.DEFEATED_DAD, inv: [ITEM.PRISON_KEY, ...Array<string>(8).fill('Bread')],
            bank: Array<string>(40).fill('Bread')
        }));
        expect(customName(step)).toContain('unlock the troll prison');
    });

    test('wearing gear is a step that can give up, not a plain equip that retries forever', () => {
        // A rune platebody also wants Dragon Slayer; the server refuses, and
        // a `kind: equip` step re-derived from the same snapshot never stops.
        const step = decide(snap({
            stage: TROLL_STAGE.STARTED,
            inv: [WEAPON, ...COINS],
            worn: [ITEM.CLIMBING_BOOTS]
        }));
        expect(step.kind).toBe('custom');
        expect(customName(step)).toBe(`wear ${WEAPON}`);
    });

    test('does not walk back down the mountain for a pack that is merely low', () => {
        const step = decide(ready({
            stage: TROLL_STAGE.STARTED,
            inv: ['Lobster', 'Lobster', 'Lobster', 'Lobster'],
            tile: ARENA
        }));
        expect(customName(step)).toContain('Dad');
    });

    test('does walk back down when the pack is spent', () => {
        const step = decide(ready({
            stage: TROLL_STAGE.STARTED,
            inv: ['Lobster'],
            tile: ARENA,
            bank: Array(40).fill('Lobster') as string[]
        }));
        expect(step.kind).toBe('withdraw');
    });
});

describe('Troll Stronghold decide', () => {
    let restoreRun: () => void;
    beforeEach(() => {
        restoreRun = stubProps(Game, { energy: () => 100, runEnabled: () => true });
    });
    afterEach(() => restoreRun());

    test('module record id is troll', () => {
        expect(trollstronghold.record.id).toBe('troll');
        expect(trollstronghold.ownsInventory).toBe(true);
        expect(trollstronghold.sustain?.eatBelowHp).toBe(0.6);
        // The spillover deposit banks everything not named here, coins included,
        // and without them every purchase parks on "need N gp".
        expect(trollstronghold.tools).toContain('coins');
    });

    test('starts with Denulth once the loadout is ready', () => {
        // Death Plateau's gate reads live quest state; with no client attached
        // that is notStarted, so the honest answer is a wait.
        const step = decide(ready({ stage: TROLL_STAGE.NOT_STARTED, journal: 'notStarted' }));
        expect(step.kind === 'talk' || step.kind === 'wait').toBe(true);
        if (step.kind === 'talk') {
            expect(step.stop.npc).toBe('Denulth');
        }
    });

    test('fights Dad once started and kitted out', () => {
        expect(customName(decide(ready({ stage: TROLL_STAGE.STARTED, tile: ARENA })))).toContain('Dad');
    });

    test.each([
        {
            name: 'Trout', id: 333, count: 4, start: 60995, startHp: 57, firstBite: 60995,
            hits: new Map([[61007, 21], [61031, 27], [61052, 4], [61070, 3], [61078, 21], [61092, 9]]),
            knockback: { tick: 61052, x: 2906, z: 3611 }, deadline: 61092, retreatHp: 9, left: 0
        },
        {
            name: 'Shrimps', id: 315, count: 10, start: 21564, startHp: 24, firstBite: 21568,
            hits: new Map([[21567, 19], [21573, 10], [21581, 10]]),
            knockback: { tick: 21567, x: 2901, z: 3615 }, deadline: 21573, retreatHp: 5, left: 10
        }
    ])('leaves Dad through the Arena Entrance at $retreatHp HP with $left $name left', async scenario => {
        const { name, id, count, start, startHp, firstBite, hits, knockback, deadline, retreatHp, left } = scenario;
        QuestFood.name = name;
        const foods = resolveSustainPolicy(name, trollstronghold.sustain).foods;
        const pack = Array.from({ length: count }, (_, slot) => ({ id, name, slot, count: 1, comId: 3214, ops: ['Eat'] }));
        const tile = { x: 2910, z: 3613, level: 0 };
        const step = decide(ready({
            stage: TROLL_STAGE.STARTED, flags: [TROLL_FLAG.BOOTS], tile, inv: ['Coins', ...pack.map(item => item.name)],
            worn: [ITEM.CLIMBING_BOOTS, 'Mithril scimitar']
        }));
        if (step.kind !== 'custom') throw new Error(step.kind);
        let tick = start;
        let hp = startHp;
        let nextBite = firstBite;
        let retaliate = true;
        let exit: WorldTile | undefined;
        const restore = [
            stubProps(reader, {
                worldTile: () => tile, inventory: () => pack,
                npcs: () => [{
                    id: 1125, name: 'Dad', tile: ARENA, distance: 1, ops: ['Attack'], index: 1, anim: -1,
                    size: 1, level: 0, inCombat: true, health: 40, totalHealth: 120, faceEntity: -1
                }]
            }),
            stubProps(Game, {
                tick: () => tick, inCombat: () => true, autoRetaliateOn: () => retaliate,
                setAutoRetaliate: on => { retaliate = on; return true; }
            }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 57 : 1, effective: () => hp }),
            stubProps(Prayer, { active: () => false, points: () => 0 }),
            stubProps(EventSignal, { pending: () => hp <= 0 }),
            stubProps(Input, { interactNpc: () => true }),
            stubProps(Sustain, { hook: async () => {
                if (tick < nextBite) return;
                const meal = selectSustainConsumable(Inventory.items(), foods, hp, 57);
                if (!meal) return;
                hp += foodHealAmount(meal.item.name!);
                pack.pop();
                nextBite = tick + 3;
            } }),
            stubProps(Execution, { delayTicks: async n => {
                for (let i = 0; i < n; i++) {
                    hp -= hits.get(++tick) ?? 0;
                    if (tick === knockback.tick) Object.assign(tile, { x: knockback.x, z: knockback.z });
                }
            } }),
            stubProps(Traversal, { walkTo: async (dest, opts) => {
                expect(opts?.radius).toBe(0);
                exit = dest;
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            expect(await step.run(() => {})).toBe(false);
            expect({ hp, food: pack.length }).toEqual({ hp: retreatHp, food: left });
            expect(retaliate).toBe(false);
            expect(exit).toEqual({ x: 2896, z: 3618, level: 0 });
            expect(tick).toBeLessThan(deadline);
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each<[string, number, number, string[], boolean]>([
        ['Mithril scimitar', 0, 50, ['Lobster', 'Lobster', 'Lobster', 'Lobster', 'Trout', 'Trout', 'Trout', 'Trout'], true],
        ['Iron scimitar', 0, 50, Array(8).fill('Trout'), false],
        ['Iron scimitar', 10, 50, Array(8).fill('Trout'), false],
        ['Iron scimitar', 10, 67, Array(8).fill('Trout'), false],
        ['Iron scimitar', 0, 68, Array(8).fill('Trout'), true],
        ['Iron scimitar', 10, 68, Array(8).fill('Trout'), true]
    ])('re-engages Dad after knockback while safe with %s, %i combat ticks and %i HP', async (weapon, combatTicks, maxHp, meals, canFinish) => {
        const food = meals.map(name => ({ name, actions: () => ['Eat'] }));
        const step = decide(ready({
            stage: TROLL_STAGE.STARTED, flags: [TROLL_FLAG.BOOTS], tile: ARENA, inv: ['Coins', ...meals],
            worn: [ITEM.CLIMBING_BOOTS, weapon, 'Mithril platebody', 'Adamant platelegs', 'Adamant med helm']
        }));
        if (step.kind !== 'custom') throw new Error(step.kind);
        const boss = NPC_COMBAT_DB[1125];
        const dad = {
            id: 1125, name: boss.name, tile: ARENA, distance: 1, ops: ['Attack'], index: 1, anim: -1,
            size: 1, level: 0, inCombat: false, health: boss.hitpoints, totalHealth: boss.hitpoints, faceEntity: -1
        };
        let tick = 0;
        let combatUntil = 0;
        let hp = maxHp;
        let ateAt = -1;
        let reengagedWithoutFood = false;
        let conceded = false;
        let retreated = false;
        const restore = [
            stubProps(reader, {
                worldTile: () => ARENA, npcs: () => [dad],
                inventory: () => food.map(({ name }, slot) => ({ name, slot, id: name === 'Trout' ? 333 : 379, count: 1, comId: 3214, ops: ['Eat'] }))
            }),
            stubProps(Traversal, { walkResilient: async () => { retreated = true; return true; } }),
            stubProps(Game, { tick: () => tick, inCombat: () => dad.inCombat || tick < combatUntil, setAutoRetaliate: () => true }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? maxHp : 1, effective: () => hp }),
            stubProps(EventSignal, { pending: () => hp <= 0 }),
            stubProps(Input, { interactNpc: () => {
                expect(tick).not.toBe(ateAt);
                expect(dad.inCombat).toBe(false);
                if (food.length === 0) {
                    expect(hp).toBeGreaterThan(27);
                    reengagedWithoutFood = true;
                }
                dad.inCombat = true;
                return true;
            } }),
            stubProps(Sustain, { hook: async () => {
                const meal = selectSustainConsumable(food, trollstronghold.sustain!.foods, hp, maxHp);
                if (!meal) return;
                ateAt = tick;
                hp += foodHealAmount(meal.item.name);
                food.splice(food.indexOf(meal.item), 1);
            } }),
            stubProps(Execution, { delayTicks: async n => {
                for (let i = 0; i < n; i++) {
                    tick++;
                    dad.distance = Math.max(1, dad.distance - (dad.inCombat ? 3 : 1));
                    if (dad.inCombat && dad.distance === 1 && tick % 4 === 0) dad.health -= 6;
                    if (dad.health >= 20 && tick % boss.attackRate === 0) {
                        hp = Math.max(0, hp - 12);
                        combatUntil = tick + combatTicks;
                        dad.distance = 8;
                        dad.inCombat = false;
                    }
                }
            } }),
            stubProps(ChatDialog, {
                isOpen: () => dad.health < 20 && !conceded, canContinue: () => false,
                options: () => dad.health < 20 && !conceded ? ["I'll be going now."] : [],
                chooseOption: async () => { conceded = true; return true; }
            })
        ];
        try {
            const won = await step.run(() => {});
            expect(food).toHaveLength(0);
            expect(hp).toBeGreaterThan(0);
            expect(reengagedWithoutFood).toBe(true);
            expect(retreated).toBe(!canFinish);
            expect(won).toBe(canFinish);
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test('hunts a Troll General for the prison key after Dad', () => {
        const step = decide(ready({ stage: TROLL_STAGE.DEFEATED_DAD, tile: STRONGHOLD }));
        expect(customName(step)?.toLowerCase()).toContain('prison key');
    });

    test('melee upkeep leaves Protect from Missiles up while throwers attack on the way to the General', async () => {
        const tile = { x: 2880, z: 3696, level: 0 };
        const step = decide(ready({ stage: TROLL_STAGE.DEFEATED_DAD, tile, inv: Array<string>(18).fill('Bread') }));
        if (step.kind !== 'custom') throw new Error(step.kind);
        let active: string | null = null;
        let inCombat = false;
        let nearby = true;
        const thrower = {
            id: 1130, name: 'Thrower Troll', tile: { ...tile, x: 2888 }, distance: 8, ops: [], index: 1, anim: -1,
            size: 1, level: 67, inCombat: true, health: 95, totalHealth: 95, faceEntity: -1
        };
        const restore = [
            stubProps(QuestPrayerState, { current: trollstronghold.pray!, held: null }),
            stubProps(reader, {
                worldTile: () => tile, npcs: () => nearby ? [thrower] : [], groundItems: () => [], inventory: () => [], inCombat: () => inCombat
            }),
            stubProps(Skills, { level: () => 50, effective: () => 49 }),
            stubProps(Prayer, {
                active: name => active === name.toLowerCase(),
                set: async (name, on) => { active = on ? name.toLowerCase() : null; return true; }
            }),
            stubProps(Sustain, { hook: async () => { await prayerUpkeep(); } }),
            stubProps(Traversal, { walkResilient: async () => {
                await Sustain.run();
                expect(active).toBe('protect from missiles');
                inCombat = true;
                await Sustain.run();
                expect(active).toBe('protect from missiles');
                nearby = false;
                inCombat = false;
                await Sustain.run();
                expect(active).toBeNull();
                nearby = true;
                inCombat = true;
                await Sustain.run();
                expect(active).toBe('protect from missiles');
                return false;
            } })
        ];
        try {
            expect(await step.run(() => {})).toBe(false);
            expect(active).toBeNull();
            await Sustain.run();
            expect(Prayer.active('Protect from Melee')).toBe(true);
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each([
        {
            remaining: 0, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD], bank: Array<string>(39).fill('Slice of cake'),
            crossing: [
                [2908, 3696, 43, 0], [2902, 3699, 39, 0], [2899, 3701, 34, 0], [2896, 3702, 32, 0],
                [2894, 3702, 26, 0], [2892, 3702, 27, 0], [2891, 3702, 20, 0], [2890, 3702, 15, 0],
                [2888, 3702, 10, 0], [2885, 3701, 6, 0], [2882, 3699, 5, 0], [2883, 3699, 0, 0]
            ] as const
        },
        {
            remaining: 1, flags: [TROLL_FLAG.BOOTS], bank: Array<string>(27).fill('Shrimps'),
            crossing: [
                [2910, 3693, 46, 1], [2908, 3696, 39, 1], [2905, 3699, 51, 0], [2902, 3700, 46, 0],
                [2902, 3699, 41, 0], [2901, 3700, 34, 0], [2900, 3701, 32, 0], [2897, 3701, 23, 0],
                [2897, 3702, 20, 0], [2896, 3702, 15, 0], [2894, 3702, 8, 0], [2893, 3702, 0, 0]
            ] as const
        },
        {
            remaining: 10, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD], bank: [],
            inv: Array<string>(27).fill('Shrimps'),
            crossing: [
                [2908, 3696, 28, 10],
                [2904, 3699, 28, 9], [2902, 3700, 30, 8], [2899, 3701, 28, 7], [2899, 3701, 23, 7],
                [2897, 3701, 17, 6], [2897, 3702, 11, 6], [2896, 3702, 14, 5], [2895, 3702, 9, 5],
                [2893, 3702, 12, 4], [2892, 3702, 4, 4], [2891, 3702, 1, 3], [2889, 3702, 0, 3]
            ] as const
        },
        {
            remaining: 6, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD], bank: Array<string>(5).fill('Shrimps'),
            start: { x: 2908, z: 3696, level: 0 }, inv: Array<string>(11).fill('Shrimps'),
            crossing: [
                [2902, 3700, 23, 6], [2899, 3701, 18, 5], [2898, 3701, 20, 4], [2895, 3702, 23, 3],
                [2894, 3702, 17, 3], [2893, 3702, 20, 2], [2892, 3702, 8, 2], [2891, 3702, 11, 1],
                [2889, 3702, 4, 1], [2888, 3702, 7, 0], [2886, 3702, 4, 0], [2883, 3700, 0, 0]
            ] as const
        },
        ...[2900, 2902].map(x => ({
            remaining: 8, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD], bank: ['Shrimps', 'Shrimps'],
            start: { x, z: 3700, level: 0 }, inv: Array<string>(12).fill('Shrimps'),
            crossing: [
                [2900, 3700, 34, 12], [2901, 3700, 29, 12], [2902, 3700, 23, 11], [2902, 3700, 26, 10],
                [2901, 3700, 24, 10], [2902, 3700, 21, 9], [2902, 3699, 17, 9], [2898, 3701, 13, 8],
                [2897, 3702, 10, 7], [2896, 3702, 4, 7], [2893, 3702, 7, 5], [2890, 3702, 0, 5]
            ] as const
        })),
        {
            remaining: 5, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD], bank: Array<string>(10).fill('Shrimps'),
            inv: [...Array<string>(21).fill('Shrimps'), ...Array<string>(4).fill('Lobster')],
            crossing: [
                [2908, 3696, 42, 11], [2902, 3700, 38, 6],
                [2898, 3701, 34, 5], [2897, 3702, 35, 4], [2896, 3702, 29, 4], [2895, 3702, 24, 4],
                [2893, 3702, 26, 3], [2892, 3702, 19, 3], [2891, 3702, 22, 2], [2890, 3702, 17, 2],
                [2885, 3701, 11, 1], [2882, 3699, 14, 0], [2881, 3698, 7, 0], [2880, 3697, 0, 0]
            ] as const
        },
        {
            remaining: 7, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD], bank: [],
            start: { x: 2908, z: 3696, level: 0 }, inv: Array<string>(11).fill('Shrimps'),
            crossing: [
                [2902, 3700, 46, 8], [2900, 3700, 43, 7], [2899, 3701, 37, 7], [2898, 3701, 37, 7],
                [2897, 3702, 38, 6], [2896, 3702, 25, 6], [2895, 3702, 28, 5], [2894, 3702, 21, 5],
                [2892, 3702, 18, 4], [2891, 3702, 11, 3], [2888, 3702, 9, 2], [2885, 3701, 5, 1],
                [2882, 3699, 2, 0], [2881, 3698, 0, 0]
            ] as const
        }
    ])('turns back on the east approach to the General with $remaining food left (case %#)', async ({ remaining, flags, bank, crossing, inv = FOOD, start = CAVE_MOUTH }) => {
        QuestFood.name = 'Shrimps';
        const tile = { ...start };
        const state = ready({ stage: TROLL_STAGE.DEFEATED_DAD, flags, tile, bank, inv });
        const pack = inv.map((name, slot) => ({ name, slot, id: name === 'Shrimps' ? 315 : 379, count: 1, comId: 3214, ops: ['Eat'] }));
        let hp: number = crossing[0][2];
        const samples = crossing.values();
        let retaliate = true;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => pack, groundItems: () => [], npcs: () => [], inCombat: () => true }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 50 : 1, effective: () => hp }),
            stubProps(Prayer, { active: () => false, points: () => 0 }),
            stubProps(Game, { autoRetaliateOn: () => retaliate, setAutoRetaliate: on => { retaliate = on; return true; } }),
            stubProps(Sustain, { hook: null }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (dest.z <= CAVE_MOUTH.z) {
                    Object.assign(tile, dest);
                    return true;
                }
                for (const [x, z, health, food] of samples) {
                    Object.assign(tile, { x, z });
                    pack.length = food;
                    hp = health;
                    await Sustain.run();
                    if (dest.x === x && dest.z === z) return true;
                }
                return false;
            } })
        ];
        try {
            expect(await executeStep(decide(state), [], () => {})).toBe(false);
            expect(hp).toBeGreaterThan(0);
            expect(tile).toEqual(CAVE_MOUTH);
            expect(retaliate).toBe(false);
            expect(pack).toHaveLength(remaining);
            expect(customName(decide({ ...state, inv: nameCounts(pack.map(item => item.name)) }))).toContain('return through Troll Pass');
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each([
        { x: 2904, z: 3699, count: 9, maxHp: 50 },
        { x: 2902, z: 3700, count: 6, maxHp: 59 },
        { x: 2898, z: 3701, count: 8, maxHp: 55 }
    ])('restocks $count Shrimps on the east approach even when they cover the General opening', ({ x, z, count, maxHp }) => {
        QuestFood.name = 'Shrimps';
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile: { x, z, level: 0 }, inv: Array<string>(count).fill('Shrimps')
        });
        state.hitpoints = maxHp;
        state.prayer = 0;
        expect(customName(decide(state))).toContain('return through Troll Pass');
        expect(decide({ ...state, tile: TROLL_PASS })).toMatchObject({ kind: 'wait', prepareFood: { item: 'Shrimps' } });
        expect(customName(decide({ ...state, prayerLevel: 40, prayer: 40 }))).toContain('Troll General');
        expect(customName(decide({ ...state, tile: STRONGHOLD }))).toContain('Troll General');
        expect(customName(decide({ ...state, inv: nameCounts(Array<string>(8).fill('Bread')) }))).toContain('Troll General');
    });

    test('recovers at the south bend when the last Lobster runs out among the throwers', async () => {
        QuestFood.name = 'Shrimps';
        const tile = { ...CAVE_MOUTH };
        const south = { x: 2862, z: 3663, level: 0 };
        const pack = Array.from({ length: 4 }, (_, slot) => ({ name: 'Lobster', slot, id: 379, count: 1, comId: 3214, ops: ['Eat'] }));
        const state = () => ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: pack.map(item => item.name), bank: Array<string>(14).fill('Shrimps')
        });
        const crossing = [
            [2902, 3700, 49, 1], [2899, 3701, 37, 1], [2897, 3702, 43, 0], [2893, 3702, 39, 0],
            [2892, 3702, 33, 0], [2891, 3702, 31, 0], [2889, 3702, 24, 0], [2886, 3701, 18, 0],
            [2883, 3700, 15, 0], [2880, 3697, 8, 0]
        ] as const;
        const samples = crossing.values();
        let hp = 49;
        let retaliate = true;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => pack, groundItems: () => [], npcs: () => [] }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 49 : 1, effective: () => hp }),
            stubProps(Prayer, { active: () => false, points: () => 0 }),
            stubProps(Game, { inCombat: () => tile.z >= 3697, autoRetaliateOn: () => retaliate, setAutoRetaliate: on => { retaliate = on; return true; } }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, { delayUntil: async cond => { hp++; return cond(); } }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (dest.z === CAVE_MOUTH.z || dest.z === 10035) {
                    expect(hp).toBe(49);
                    Object.assign(tile, dest);
                    return true;
                }
                if (dest.x === 2908 && dest.z === 3696) {
                    Object.assign(tile, dest);
                    return true;
                }
                for (const [x, z, health, food] of samples) {
                    Object.assign(tile, { x, z });
                    hp = health;
                    pack.length = food;
                    await Sustain.run();
                    if (dest.x === x && dest.z === z) return true;
                }
                Object.assign(tile, south);
                if (dest.x === south.x && dest.z === south.z) return true;
                Object.assign(tile, { x: 2855, z: 3672 });
                hp++;
                await Sustain.run();
                Object.assign(tile, { x: 2854, z: 3676 });
                hp -= 9;
                return false;
            } })
        ];
        try {
            expect(await executeStep(decide(state()), [], () => {})).toBe(false);
            expect(hp).toBe(8);
            expect(tile).toEqual(south);
            expect(retaliate).toBe(false);
            const retreat = decide(state());
            expect(customName(retreat)).toContain('return through Troll Pass');
            expect(await executeStep(retreat, [], () => {})).toBe(true);
            expect(trollZone(tile)).toBe('trollPass');
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test('keeps retaliation off from the General through the bank walk, including restarts', async () => {
        QuestFood.name = 'Cake';
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile: MOUNTAIN, inv: [], bank: ['Cake']
        });
        let retaliate = false;
        const restore = [
            stubProps(Game, {
                autoRetaliateOn: () => retaliate,
                setAutoRetaliate: on => { retaliate = on; return true; }
            }),
            stubProps(Execution, { delayUntilTicks: async cond => cond() }),
            stubProps(Skills, { level: () => 52, effective: () => 52 })
        ];
        try {
            for (const [tile, enabled] of [[MOUNTAIN, false], [STRONGHOLD, true], [{ x: 2892, z: 3702, level: 0 }, true]] as const) {
                retaliate = enabled;
                const retreat = { ...state, tile };
                expect(customName(decide(retreat))).toContain('return through Troll Pass');
                expect(await prepareQuestRetaliation(trollstronghold, retreat)).toBe(true);
                expect(retaliate).toBe(false);
            }
            for (const tile of [TROLL_PASS, { x: 2904, z: 3643, level: 0 }, SECRET_WAY]) {
                retaliate = tile !== TROLL_PASS;
                const restock = { ...state, tile, bank: nameCounts(Array(3).fill('Lobster')) };
                expect(decide(restock)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 3 }] });
                expect(await prepareQuestRetaliation(trollstronghold, restock)).toBe(true);
                expect(retaliate).toBe(false);
            }
            for (const change of [{ tile: BURTHORPE }, { inv: nameCounts(Array(4).fill('Cake')) }, { inv: nameCounts([ITEM.PRISON_KEY]) }]) {
                retaliate = false;
                expect(await prepareQuestRetaliation(trollstronghold, { ...state, ...change })).toBe(true);
                expect(retaliate).toBe(true);
            }
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each([12, 8])('saves Cake on a General retry (%i per hit) and survives 47 damage returning through Troll Pass', async hit => {
        QuestFood.name = 'Cake';
        const tile = { x: 2830, z: 10085, level: 2 };
        const cakes = Array<string>(4).fill('Cake');
        const state = () => ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: cakes, bank: Array<string>(154).fill('Cake'),
            worn: [ITEM.CLIMBING_BOOTS, 'Iron 2h sword', 'Mithril platebody', 'Adamant platelegs', 'Adamant full helm']
        });
        let hp = 50;
        let tick = 0;
        let nextBite = 0;
        let fighting = false;
        let crossingFood = 0;
        let exitFood = 0;
        const restore = [
            stubProps(reader, {
                worldTile: () => tile, groundItems: () => [],
                inventory: () => cakes.map((name, slot) => ({
                    name, slot, id: name === 'Cake' ? 1891 : name === '2/3 cake' ? 1893 : 1895, count: 1, comId: 3214, ops: ['Eat']
                })),
                npcs: () => trollZone(tile) === 'stronghold' ? [{
                    id: 1115, name: 'Troll General', tile: { ...tile, x: 2831 }, distance: 1, ops: ['Attack'], index: 1,
                    anim: -1, size: 2, level: 113, inCombat: fighting, health: 40, totalHealth: 140, faceEntity: -1
                }] : []
            }),
            stubProps(Game, { tick: () => tick, inCombat: () => fighting, setAutoRetaliate: () => true }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 50 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(EventSignal, { pending: () => hp <= 0 }),
            stubProps(Input, { interactNpc: () => { fighting = true; return true; } }),
            stubProps(Sustain, { hook: async () => {
                if (tick < nextBite) return;
                const meal = selectSustainConsumable(Inventory.items(), trollstronghold.sustain!.foods, hp, 50);
                if (!meal?.item.name) return;
                hp += foodHealAmount(meal.item.name);
                if (cakes[0] === 'Slice of cake') cakes.shift();
                else cakes[0] = cakes[0] === 'Cake' ? '2/3 cake' : 'Slice of cake';
                nextBite = tick + 3;
            } }),
            stubProps(Execution, {
                delayTicks: async n => {
                    for (let i = 0; i < n; i++) if (++tick % 12 === 0 && fighting) hp -= hit;
                },
                delayUntil: async cond => { tick += 100; hp++; return cond(); }
            }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (dest.x === MOUNTAIN.x) exitFood = cakes.length;
                fighting = dest.x === CAVE_MOUTH.x;
                if (fighting) {
                    crossingFood = cakes.length;
                    tick = 2998;
                    hp -= 3;
                    expect(hp).toBe(47);
                    const hits = new Map([
                        [3002, 3], [3003, 5], [3007, 3], [3008, 7], [3009, 2], [3012, 1],
                        [3015, 6], [3020, 7], [3022, 7], [3030, 5], [3037, 1]
                    ]);
                    for (; tick <= 3037; tick++) {
                        hp -= hits.get(tick) ?? 0;
                        if (hp <= 0) return false;
                        await Sustain.run();
                    }
                    fighting = false;
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            expect(await executeStep(decide(state()), [], () => {})).toBe(false);
            expect(tile).toEqual(MOUNTAIN);
            const retreat = decide(state());
            expect(customName(retreat)).toContain('return through Troll Pass');
            const ok = await executeStep(retreat, [], () => {});
            expect(hp).toBeGreaterThan(0);
            expect(exitFood).toBe(3);
            expect(crossingFood).toBeGreaterThan(0);
            expect(ok).toBe(true);
            expect(trollZone(tile)).toBe('trollPass');
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test('leaves room for the Prison key when Shrimps alone cannot cover a General retry', () => {
        QuestFood.name = 'Shrimps';
        const state = ready({ stage: TROLL_STAGE.DEFEATED_DAD, inv: ['Coins'], bank: Array<string>(40).fill('Shrimps') });
        state.hitpoints = 58;
        state.freeSlots = 27;
        expect(decide(state)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Shrimps', qty: 24 }] });
        state.progress = { stage: TROLL_STAGE.DEFEATED_DAD, flags: new Set([TROLL_FLAG.ENTERED_STRONGHOLD]) };
        expect(decide(state)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Shrimps', qty: 26 }] });
    });

    test('only upgrades a full pack of Shrimps before an unprotected mainland retry', () => {
        QuestFood.name = 'Shrimps';
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            inv: Array<string>(25).fill('Shrimps'), bank: Array<string>(14).fill('Shrimps')
        });
        state.hitpoints = 55;
        state.prayerLevel = 40;
        state.prayer = 0;
        state.freeSlots = 3;
        drawGeneralFood(state, new Map(state.bank));
        expect(state.freeSlots).toBe(1);
        expect(decide(state)).toMatchObject({ kind: 'wait', prepareItems: [{ item: 'Trout', count: 13 }] });
        expect(customName(decide({ ...state, prayer: 40 }))).toContain('Troll General');
        expect(customName(decide({ ...state, tile: MOUNTAIN }))).toContain('Troll General');
    });

    const returnHits55 = new Map([
        [51320, 6], [51322, 4], [51324, 6], [51327, 7], [51330, 9],
        [51331, 11], [51336, 7], [51338, 3], [51345, 2]
    ]);
    const returnHits56 = new Map([
        [14026, 7], [14028, 7], [14033, 5], [14035, 12], [14038, 6], [14040, 7], [14042, 7], [14045, 5]
    ]);
    test.each([
        ...[14, 25].map(count => ({ count, lobsters: 0, maxHp: 55, hits: returnHits55 })),
        ...[0, 1, 2, 3].map(lobsters => ({ count: 17, lobsters, maxHp: 56, hits: returnHits56 }))
    ])('survives the $maxHp HP return after drawing $count Shrimps with $lobsters Lobsters left', async ({ count, lobsters, maxHp, hits }) => {
        QuestFood.name = 'Shrimps';
        QuestLoadout.current = null;
        const state = snap({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            inv: Array<string>(lobsters).fill('Lobster'),
            worn: [ITEM.CLIMBING_BOOTS, 'Adamant battleaxe', 'Mithril platebody', 'Adamant platelegs']
        });
        state.hitpoints = maxHp;
        state.prayer = 0;
        state.freeSlots = 28 - lobsters;
        const bank = new Map([['shrimps', count], ['raw tuna', 33], ['burnt lobster', 143]]);
        drawGeneralFood(state, bank);
        expect(state.inv.get('shrimps')).toBe(count);
        const step = decide(state);
        if (lobsters === 3) expect(customName(step)).toContain('Troll General');
        if (step.kind === 'wait') {
            const request = step.prepareItems?.[0];
            if (!request) throw new Error(step.reason);
            const reset = resumePreparation(trollstronghold, { ...state, freeSlots: 0 }, [
                { id: 315, name: 'Shrimps', count }, { id: 379, name: 'Lobster', count: lobsters }
            ], QuestFood.name);
            const kept = reset?.caps.find(item => item.id === 315)?.qty ?? count;
            state.inv.set('shrimps', kept);
            state.freeSlots = 28 - kept - lobsters;
            bank.set('shrimps', count - kept);
            bank.set(request.item.toLowerCase(), request.count);
            drawGeneralFood(state, bank);
        }
        expect(customName(decide(state))).toContain('Troll General');
        const troutHp = (state.inv.get('trout') ?? 0) * foodHealAmount('Trout');
        const spent = Math.ceil((75 - troutHp - lobsters * foodHealAmount('Lobster')) / foodHealAmount('Shrimps'));
        const remaining = Math.max(0, state.inv.get('shrimps')! - spent);
        await replayReturn(state, { x: 2862, z: 3663, level: 0 }, remaining, hits, 'Shrimps');
    });

    test.each([0, 1, 5, 6, 11])('survives the 56 HP return after using thirteen Trout on a General retry (prayer at bank = %i)', async points => {
        QuestFood.name = 'Trout';
        QuestLoadout.current = null;
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            worn: [ITEM.CLIMBING_BOOTS, 'Adamant battleaxe', 'Mithril platebody', 'Adamant platelegs'],
            inv: ['Trout', 'Trout']
        });
        state.hitpoints = 56;
        state.prayerLevel = 45;
        state.prayer = points;
        state.freeSlots = 26;
        const bank = new Map([['trout', 16], ['raw salmon', 291]]);
        drawGeneralFood(state, bank);
        expect(customName(decide(state))).toContain('Troll General');
        const remaining = (state.inv.get('trout') ?? 0) - 13;
        state.prayer = 0;
        await replayReturn(state, { ...MOUNTAIN }, remaining, new Map([
            [73122, 7], [73124, 7], [73126, 6], [73128, 7], [73131, 2],
            [73133, 10], [73136, 7], [73140, 5], [73142, 5]
        ]), 'Trout', { startHp: 54 });
    });

    test('keeps the smaller Trout draw with enough prayer for both crossings or a spare dose', () => {
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            inv: ['Trout', 'Trout'], bank: Array<string>(16).fill('Trout')
        });
        state.hitpoints = 56;
        state.prayerLevel = 45;
        const draw = { kind: 'withdraw', items: [{ name: 'Trout', qty: 11 }] };
        expect(decide({ ...state, prayer: 45 })).toMatchObject(draw);
        expect(decide({ ...state, prayer: 12 })).toMatchObject(draw);
        const bank = new Map(state.bank).set('prayer potion(1)', 1);
        expect(decide({ ...state, bank, prayer: 1 })).toMatchObject({
            kind: 'withdraw', items: [{ name: 'Prayer potion(1)', qty: 1 }, ...draw.items]
        });
        const inv = new Map(state.inv).set('prayer potion(1)', 1);
        expect(decide({ ...state, inv, prayer: 1 })).toMatchObject(draw);
    });

    test('tops up nine Trout with banked Shrimps for the 58 HP return from the General', async () => {
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD], inv: []
        });
        state.hitpoints = 58;
        state.prayerLevel = 45;
        state.prayer = 0;
        const bank = new Map([['trout', 9], ['shrimps', 11], ['anchovies', 5], ['2/3 cake', 1]]);
        QuestFood.name = questFoodRequest(trollstronghold, 'Shrimps', bank)!.item;
        expect(QuestFood.name).toBe('Trout');
        drawGeneralFood(state, bank);
        expect(state.inv.get('trout')).toBe(9);
        expect(customName(decide(state))).toContain('Troll General');

        const spentShrimps = Math.ceil((75 - 9 * foodHealAmount('Trout')) / foodHealAmount('Shrimps'));
        const remaining = Math.max(0, (state.inv.get('shrimps') ?? 0) - spentShrimps);
        await replayReturn(state, { x: 2862, z: 3663, level: 0 }, remaining, new Map([
            [83852, 1], [83854, 5], [83856, 7], [83858, 4], [83861, 2], [83863, 10],
            [83865, 8], [83870, 6], [83872, 7], [83877, 5], [83880, 3]
        ]), 'Shrimps');
        expect(state.inv.get('shrimps')).toBe(7);
    });

    test('packs enough for the 58 HP return after spending 25 Shrimps worth of healing on a General retry', async () => {
        QuestFood.name = 'Shrimps';
        QuestLoadout.current = null;
        const state = snap({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            worn: [ITEM.CLIMBING_BOOTS, 'Iron 2h sword', 'Mithril platebody', 'Adamant platelegs', 'Adamant full helm']
        });
        state.hitpoints = 58;
        state.prayer = 0;
        const bank = new Map([['shrimps', 25], ['cake', 7], ['2/3 cake', 5], ['slice of cake', 24]]);
        state.bank = bank;
        const draw = decide(state);
        if (draw.kind !== 'withdraw') throw new Error(draw.kind);
        const { name, qty } = draw.items[0]!;
        expect(name).toBe('Slice of cake');
        bank.set('slice of cake', 24 - qty);
        state.inv.set('slice of cake', qty);
        state.freeSlots = 28 - qty;
        expect(customName(decide(state))).toContain('Troll General');

        const spent = Math.ceil(25 * foodHealAmount('Shrimps') / foodHealAmount(name));
        await replayReturn(state, { x: 2837, z: 10069, level: 2 }, Math.max(0, qty - spent), new Map([
            [8819, 2], [8822, 7], [8825, 1], [8829, 8], [8831, 3], [8833, 6],
            [8835, 6], [8836, 5], [8838, 7], [8846, 7], [8847, 6]
        ]));
    });

    test.each([[3, 7], [0, 5]])('survives the Troll Pass retry after spending 78 HP of food with %i banked slices and %i cakes', async (sliceCount, cakes) => {
        QuestFood.name = 'Shrimps';
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            inv: ['Coins']
        });
        state.hitpoints = 58;
        state.prayer = 0;
        state.freeSlots = 27;
        drawGeneralFood(state, new Map([['shrimps', 28], ['cake', cakes], ['2/3 cake', 5], ['slice of cake', sliceCount]]));
        expect(customName(decide(state))).toContain('Troll General');
        expect(state.freeSlots).toBeGreaterThanOrEqual(1);

        const slices = (state.inv.get('slice of cake') ?? 0) + 2 * (state.inv.get('2/3 cake') ?? 0) + 3 * (state.inv.get('cake') ?? 0);
        const shrimps = state.inv.get('shrimps') ?? 0;
        const spent = Math.ceil((78 - shrimps * 3) / 4);
        expect(slices).toBeGreaterThanOrEqual(spent);
        await replayReturn(state, { ...MOUNTAIN }, slices - spent, new Map([
            [83255, 7], [83261, 6], [83262, 7], [83266, 5], [83269, 11], [83270, 12], [83273, 2], [83275, 8]
        ]));
    });

    function drawGeneralFood(state: QuestSnapshot, bank: Map<string, number>) {
        state.bank = bank;
        for (let i = 0; i < 2; i++) {
            const draw = decide(state);
            if (draw.kind !== 'withdraw') break;
            for (const { name, qty } of draw.items) {
                const key = name.toLowerCase();
                bank.set(key, bank.get(key)! - qty);
                state.inv.set(key, (state.inv.get(key) ?? 0) + qty);
                state.freeSlots = (state.freeSlots ?? 28) - qty;
            }
        }
    }

    test.each(['first trip', 'retry'])('survives the 58 HP return after spending all eight Lobsters at the General (%s)', async trip => {
        QuestLoadout.current = null;
        const state = snap({
            stage: TROLL_STAGE.DEFEATED_DAD,
            flags: trip === 'retry' ? [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD] : [TROLL_FLAG.BOOTS],
            inv: COINS, worn: ['Iron 2h sword', 'Mithril platebody', 'Adamant platelegs', 'Adamant full helm']
        });
        state.hitpoints = 58;
        state.prayer = 0;
        state.freeSlots = 27;
        const bank = new Map([['lobster', 8], ['shrimps', 19], ['cake', 7], ['2/3 cake', 5], ['slice of cake', 24]]);
        drawGeneralFood(state, bank);
        expect(state.inv.get('lobster')).toBe(8);
        expect(customName(decide(state))).toContain('buy Climbing boots');
        state.worn.add('climbing boots');
        expect(customName(decide(state))).toContain('Troll General');
        state.progress = { stage: TROLL_STAGE.DEFEATED_DAD, flags: new Set([TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD]) };
        const slices = state.inv.get('slice of cake') ?? 0;
        await replayReturn(state, { ...MOUNTAIN }, slices, new Map([
            [12682, 4], [12686, 5], [12690, 11], [12693, 6], [12696, 6], [12697, 6],
            [12699, 1], [12701, 2], [12703, 7], [12704, 7], [12710, 3]
        ]));
        expect(slices).toBe(3);
    });

    test.each(['Lobster', 'Shrimps'])('survives 58 damage returning after spending nine Lobsters on a retry (%s)', async ration => {
        QuestFood.name = ration;
        QuestLoadout.current = null;
        const inv = ration === 'Shrimps' ? ['Shrimps'] : [];
        const state = snap({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            inv, worn: [ITEM.CLIMBING_BOOTS, 'Adamant longsword', 'Mithril platebody', 'Adamant platelegs']
        });
        state.hitpoints = 58;
        state.prayer = 0;
        state.freeSlots = 28 - inv.length;
        drawGeneralFood(state, new Map([['lobster', 9], ['shrimps', 19], ['2/3 cake', 14], ['slice of cake', 11]]));
        expect(state.inv.get('lobster')).toBe(9);
        expect(customName(decide(state))).toContain('Troll General');
        await replayReturn(state, { ...MOUNTAIN }, state.inv.get('slice of cake') ?? 0, new Map([
            [80128, 5], [80132, 11], [80136, 2], [80138, 17], [80143, 4], [80145, 3],
            [80150, 3], [80152, 6], [80156, 1], [80160, 3], [80163, 3]
        ]));
    });

    test.each([55, 58, 66])('survives the first return at %i max HP after spending nine Lobsters before the throwers', async maxHp => {
        QuestLoadout.current = null;
        const state = snap({ stage: TROLL_STAGE.DEFEATED_DAD });
        state.hitpoints = maxHp;
        state.prayer = 0;
        const gear = ['Adamant battleaxe', 'Mithril platebody', 'Adamant platelegs', 'Steel full helm'];
        drawGeneralFood(state, new Map([['coins', 500], ['lobster', 15], ...nameCounts(gear)]));
        const remaining = (state.inv.get('lobster') ?? 0) - 9;
        state.worn = new Set([...gear, ITEM.CLIMBING_BOOTS].map(name => name.toLowerCase()));
        state.progress = { stage: TROLL_STAGE.DEFEATED_DAD, flags: new Set([TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD]) };
        await replayReturn(state, { ...MOUNTAIN }, remaining, new Map([
            [5285, maxHp - 48], [5286, 1], [5289, 4], [5293, 7], [5295, 4], [5297, 6],
            [5298, 4], [5301, 6], [5305, 5], [5309, 5], [5311, -1], [5312, 7]
        ]), 'Lobster');
        expect(remaining).toBe(1);
    });

    test('saves the last Shrimps at the south bend for the 56 damage return', async () => {
        QuestFood.name = 'Shrimps';
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD]
        });
        state.hitpoints = 56;
        state.prayer = 0;
        await replayReturn(state, { ...MOUNTAIN }, 1, returnHits56, 'Shrimps', { bendDamage: 6 });
    });

    const bendHits = new Map([
        [27634, 1], [27636, 5], [27639, 7], [27641, 9], [27644, 5], [27645, 1],
        [27648, 13], [27655, 12], [27663, 2]
    ]);

    test.each(['cross', 'interrupted'])('survives the foodless 55 HP return from the south bend (%s)', async scenario => {
        const tile = { x: 2862, z: 3663, level: 0 };
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: [], bank: ['Raw lobster']
        });
        state.hitpoints = 55;
        state.prayer = 0;
        let tick = 27409;
        let hp = 53;
        let combat = false;
        function advance() {
            tick++;
            if ((tick - 27409) % 100 === 0) hp = Math.min(55, hp + 1);
        }
        async function waitUntil(cond: () => boolean, limit = 100) {
            for (let i = 0; i < limit && !cond(); i++) advance();
            return cond();
        }
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => [], npcs: () => [], inCombat: () => combat }),
            stubProps(Game, { tick: () => tick }),
            stubProps(EventSignal, { pending: () => scenario === 'interrupted' && tick >= 27610 }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 55 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, { delayUntil: cond => waitUntil(cond), delayUntilTicks: waitUntil }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (dest.x === CAVE_MOUTH.x) {
                    for (let offset = 1; offset <= 54; offset++) {
                        advance();
                        combat = offset >= 25;
                        hp -= bendHits.get(27609 + offset) ?? 0;
                        expect(hp, `tick ${tick}`).toBeGreaterThan(0);
                    }
                    combat = false;
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            const ok = await executeStep(decide(state), [], () => {});
            expect(ok).toBe(scenario === 'cross');
            if (scenario === 'cross') expect(trollZone(tile)).toBe('trollPass');
            else expect(tile).toEqual({ x: 2862, z: 3663, level: 0 });
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test('saves the last Shrimps while resting outside the stronghold for the 55 damage return', async () => {
        QuestFood.name = 'Shrimps';
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD]
        });
        state.hitpoints = 55;
        state.prayer = 0;
        await replayReturn(state, { ...MOUNTAIN }, 1, bendHits, 'Shrimps', { startHp: 52, bendDamage: 2 });
    });

    async function replayReturn(
        state: QuestSnapshot, tile: WorldTile, count: number, hits: Map<number, number>,
        name: 'Lobster' | 'Shrimps' | 'Slice of cake' | 'Trout' = 'Slice of cake',
        { startHp, bendDamage = 0 }: { startHp?: number; bendDamage?: number } = {}
    ) {
        const id = { Lobster: 379, Shrimps: 315, 'Slice of cake': 1895, Trout: 333 }[name];
        const pack = Array.from({ length: count }, () => ({ name, actions: () => ['Eat'] }));
        const step = decide({ ...state, tile, inv: nameCounts(pack.map(item => item.name)), freeSlots: 28 - pack.length });
        expect(customName(step)).toContain('return through Troll Pass');
        const foods = resolveSustainPolicy(QuestFood.name, trollstronghold.sustain).foods;
        const maxHp = state.hitpoints ?? 58;
        let hp = startHp ?? maxHp;
        let restTile = hp < maxHp ? MOUNTAIN : CAVE_MOUTH;
        const start = Math.min(...hits.keys());
        const end = Math.max(...hits.keys());
        let tick = start - 1;
        let nextBite = 0;
        const restore = [
            stubProps(reader, {
                worldTile: () => tile, npcs: () => [], inCombat: () => tick >= start && tick <= end,
                inventory: () => pack.map(({ name }, slot) => ({ name, slot, id, count: 1, comId: 3214, ops: ['Eat'] }))
            }),
            stubProps(Skills, {
                level: skill => skill === 'hitpoints' ? maxHp : skill === 'prayer' ? state.prayerLevel ?? 1 : 1,
                effective: skill => skill === 'hitpoints' ? hp : 0
            }),
            stubProps(Sustain, { hook: async () => {
                if (tick < nextBite) return;
                const meal = selectSustainConsumable(pack, foods, hp, maxHp);
                if (!meal) return;
                hp += foodHealAmount(meal.item.name);
                pack.shift();
                nextBite = tick + 3;
            } }),
            stubProps(Execution, { delayUntil: async cond => {
                expect(tile).toEqual(restTile);
                hp++;
                return cond();
            } }),
            stubProps(WalkExecutor, { lastOutcome: 'arrived' }),
            stubProps(Traversal, { walkTo: async dest => {
                if (bendDamage && dest.x === 2862 && dest.z === 3663) {
                    hp -= bendDamage;
                    restTile = { x: 2862, z: 3663, level: 0 };
                }
                if (dest.x === CAVE_MOUTH.x) {
                    restTile = CAVE_MOUTH;
                    for (tick = start; tick <= end; tick++) {
                        hp -= hits.get(tick) ?? 0;
                        expect(hp, `tick ${tick}`).toBeGreaterThan(0);
                        await Sustain.run();
                    }
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            const ok = await executeStep(step, [], () => {});
            expect(hp).toBeGreaterThan(0);
            expect(ok).toBe(true);
            expect(trollZone(tile)).toBe('trollPass');
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    }

    test.each(['rest', 'resume', 'attacked', 'interrupted'])('foodless return saves run energy for the throwers (%s)', async scenario => {
        QuestFood.name = 'Shrimps';
        const bend = { x: 2862, z: 3663, level: 0 };
        const tile = { ...(scenario === 'resume' ? bend : MOUNTAIN) };
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: [], bank: ['Shrimps', 'Shrimps', 'Shrimps']
        });
        let hp = 58;
        let energy = 0;
        let running = false;
        let attacked = false;
        let interrupted = false;
        let departureEnergy = 0;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => [], npcs: () => [] }),
            stubProps(Game, { energy: () => energy, weight: () => 32, runEnabled: () => running, inCombat: () => attacked }),
            stubProps(actions, { setRun: on => { running = on; return true; } }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 58 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(EventSignal, { pending: () => interrupted }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, {
                delayUntilTicks: async cond => {
                    if (cond()) return true;
                    if (!energy) expect(tile).toEqual(bend);
                    attacked = scenario === 'attacked';
                    interrupted = scenario === 'interrupted';
                    energy++;
                    return cond();
                },
                delayUntil: async cond => { hp++; return cond(); }
            }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (dest.z === CAVE_MOUTH.z && !attacked) {
                    departureEnergy = energy;
                    // Why: (2887,3702) is 44 steps from the bend. The next 28 steps took 32 ticks on foot.
                    const runTicks = running ? Math.max(0, energy - 22) : 0;
                    const exitTick = 58513 - Math.min(14, runTicks);
                    hp = 29;
                    const hits = [
                        [58484, 5], [58486, 3], [58487, 1], [58488, 5], [58492, 2],
                        [58495, 2], [58499, 4], [58501, -1], [58502, 5], [58506, 2], [58513, 1]
                    ] as const;
                    for (const [tick, damage] of hits) {
                        if (tick > exitTick) break;
                        hp -= damage;
                        if (hp <= 0) return false;
                    }
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            const ok = await executeStep(decide(state), [], () => {});
            expect(hp).toBeGreaterThan(0);
            expect(ok).toBe(scenario !== 'interrupted');
            if (scenario === 'interrupted') {
                expect(tile).toEqual(bend);
            } else {
                expect(trollZone(tile)).toBe('trollPass');
                if (scenario === 'attacked') expect(energy).toBe(1);
                else expect(departureEnergy).toBeGreaterThanOrEqual(54);
            }
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each([0, 100])('runs past the throwers with one cake slice left and %i% initial energy', async initialEnergy => {
        QuestFood.name = 'Cake';
        const tile = { x: 2862, z: 3663, level: 0 };
        const pack = [{ name: 'Slice of cake', id: 1895, slot: 1, count: 1, comId: 3214, ops: ['Eat'] }];
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: ['Coins', 'Slice of cake'], bank: Array<string>(18).fill('Cake')
        });
        const step = decide(state);
        expect(customName(step)).toContain('return through Troll Pass');
        let hp = 49;
        let energy = initialEnergy;
        let running = false;
        let departureEnergy = 0;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => pack, npcs: () => [] }),
            stubProps(Game, { energy: () => energy, weight: () => 32, runEnabled: () => running, inCombat: () => false }),
            stubProps(actions, { setRun: on => { running = on; return true; } }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 49 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(EventSignal, { pending: () => hp <= 0 }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, {
                delayUntilTicks: async cond => {
                    if (!cond()) energy++;
                    return cond();
                },
                delayUntil: async cond => { hp++; return cond(); }
            }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (dest.z === CAVE_MOUTH.z) {
                    departureEnergy = energy;
                    // Why: (2884,3701) is 41 steps from the bend, with 31 exposed steps and five stalled ticks.
                    const runTicks = running ? Math.max(0, energy - 21) : 0;
                    const exitTick = 70257 + 31 + 5 - Math.min(15, runTicks);
                    const hits = [
                        [70258, 3], [70262, 2], [70264, 5], [70267, 4], [70269, 4], [70272, 7],
                        [70273, 6], [70276, 5], [70280, 6], [70283, 5], [70287, 2]
                    ] as const;
                    for (const [tick, loss] of hits) {
                        if (tick > exitTick) break;
                        if (tick === 70258) pack.pop();
                        hp -= loss;
                        if (hp <= 0) return false;
                    }
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            const ok = await executeStep(step, [], () => {});
            expect(hp).toBeGreaterThan(0);
            expect(departureEnergy).toBeGreaterThanOrEqual(54);
            expect(ok).toBe(true);
            expect(trollZone(tile)).toBe('trollPass');
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.skipIf(!existsSync('out/collision.lcnav.gz'))('a refused Troll Pass entrance cannot send the restock back through the throwers', async () => {
        const tile = { x: 2907, z: 3654, level: 0 };
        const step = decide(ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: ['Lobster'], bankKnown: false
        }));
        expect(customName(step)).toContain('return through Troll Pass');
        const walks: Parameters<typeof Traversal.walkResilient>[] = [];
        const restore = [
            stubProps(reader, { worldTile: () => tile }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 56 : 1, effective: skill => skill === 'hitpoints' ? 56 : 0 }),
            stubProps(Traversal, { walkResilient: async (...args) => { walks.push(args); return false; } })
        ];
        try {
            expect(await executeStep(step, [], () => {})).toBe(false);
        } finally {
            restore.reverse().forEach(reset => reset());
        }
        const [dest, opts] = walks[0]!;
        const finder = loadDefaultFinder('out/collision.lcnav.gz');
        const state = { ...emptyWorldStateData(), skills: { agility: 30 }, worn: { 'Climbing boots': 1 }, items: { Lobster: 1 } };
        const options = { state, avoidZones: resolveDangerZones(opts.avoidZones) };
        const direct = finder.findPath(tile, dest, options);
        if (!direct.ok) throw new Error(direct.reason);
        expect(direct.hops.map(h => h.locName)).toEqual(['Cave Entrance']);
        const entrance = direct.waypoints.find(w => w.transport)!;
        const strikes = new Map<string, number>();
        const avoided: { x: number; z: number }[] = [];
        for (let i = 0; i < DOOR_AVOID_STRIKES; i++) noteFailedDoor(entrance, strikes, avoided);
        const avoidDoors = new Set(avoided.map(t => `${t.x}|${t.z}`));
        const retry = finder.findPath(tile, dest, { ...options, avoidDoors });
        expect(retry).toMatchObject({ ok: false, reason: 'unreachable' });
    });

    test('resumes the foodless return in combat at 4 HP and waits to heal until the south bend', async () => {
        QuestFood.name = 'Shrimps';
        const tile = { x: 2856, z: 3686, level: 0 };
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: ['Coins'], bank: ['Shrimps', 'Shrimps']
        });
        let hp = 4;
        let departureHp = 0;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => [], npcs: () => [], inCombat: () => tile.z === 3686 }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 55 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(Game, { energy: () => 100, runEnabled: () => true }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, { delayUntil: async cond => {
                if (Game.inCombat()) hp = hp === 4 ? 5 : 0;
                else hp++;
                return cond();
            } }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (dest.x === 2862 && dest.z === 3663) departureHp = hp;
                if (dest.x === CAVE_MOUTH.x) expect(hp).toBe(55);
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            const ok = await executeStep(decide(state), [], () => {});
            expect(departureHp).toBe(4);
            expect(ok).toBe(true);
            expect(trollZone(tile)).toBe('trollPass');
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test('recovers between the mountain hit and 53 damage from the throwers with no food', async () => {
        const tile = { ...MOUNTAIN };
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: [], bank: ['Raw lobster']
        });
        let hp = 56;
        let crossingHp = 0;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => [], inCombat: () => false, npcs: () => [] }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 56 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, { delayUntil: async cond => {
                expect(tile).toEqual(crossingHp ? CAVE_MOUTH : { x: 2862, z: 3663, level: 0 });
                hp++;
                return cond();
            } }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (tile.x === MOUNTAIN.x) hp = 53;
                if (dest.x === CAVE_MOUTH.x) {
                    crossingHp = hp;
                    for (const damage of [6, 5, 7, 2, 5, 5, 6, 2, 7, 3, 5]) {
                        hp -= damage;
                        if (hp <= 0) return false;
                    }
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            const ok = await executeStep(decide(state), [], () => {});
            expect(hp).toBeGreaterThan(0);
            expect(crossingHp).toBe(56);
            expect(ok).toBe(true);
            expect(trollZone(tile)).toBe('trollPass');
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each([[57, 3], [67, 13]])('survives the foodless return at %i max HP with a final hit of %i', async (maxHp, lastHit) => {
        const tile = { ...MOUNTAIN };
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: [], bank: ['Raw lobster']
        });
        let hp = 53;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => [], inCombat: () => false, npcs: () => [] }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? maxHp : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, { delayUntil: async cond => {
                hp = Math.min(maxHp, hp + 1);
                return cond();
            } }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (dest.x === CAVE_MOUTH.x) {
                    for (const damage of [7, 7, 7, 5, 9, 13, 5, lastHit]) {
                        hp -= damage;
                        if (hp <= 0) return false;
                    }
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            const ok = await executeStep(decide(state), [], () => {});
            expect(hp).toBeGreaterThan(0);
            expect(ok).toBe(true);
            expect(trollZone(tile)).toBe('trollPass');
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each([0, 50])('survives the foodless return from the General before banking with %i prayer points', async points => {
        const tile = { x: 2868, z: 3680, level: 0 };
        const state = {
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: [], bankKnown: false
        };
        let hp = 36;
        let active: string | null = null;
        let attacked = false;
        const thrower = {
            id: 1130, name: 'Thrower Troll', tile: { x: 2880, z: 3690, level: 0 }, distance: 8, ops: [], index: 1, anim: -1,
            size: 1, level: 67, inCombat: true, health: 95, totalHealth: 95, faceEntity: -1
        };
        const restore = [
            stubProps(QuestPrayerState, { current: trollstronghold.pray!, held: null }),
            stubProps(reader, {
                worldTile: () => tile, inventory: () => [], inCombat: () => attacked, npcs: () => attacked ? [thrower] : []
            }),
            stubProps(Skills, { level: () => 50, effective: skill => skill === 'hitpoints' ? hp : points }),
            stubProps(Prayer, {
                active: name => active === name.toLowerCase(),
                set: async (name, on) => { active = on ? name.toLowerCase() : null; return true; }
            }),
            stubProps(Sustain, { hook: async () => { await prayerUpkeep(); } }),
            stubProps(Execution, { delayUntil: async cond => {
                expect(attacked).toBe(false);
                expect(points).toBe(0);
                hp++;
                return cond();
            } }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (tile.x === 2868) {
                    attacked = true;
                    for (const damage of [4, 7, 4, 2, 1, 2, 7, 4, 5]) {
                        await Sustain.run();
                        if (!Prayer.active('Protect from Missiles')) hp -= damage;
                        if (hp <= 0) return false;
                    }
                    attacked = false;
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            const ok = await executeStep(decide(ready(state)), [], () => {});
            expect(hp).toBeGreaterThan(0);
            if (points) expect(hp).toBe(36);
            expect(ok).toBe(true);
            expect(active).toBeNull();
            expect(trollZone(tile)).toBe('trollPass');
            expect(decide(ready(state)).kind).toBe('scanBank');
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each(['on exit', 'while resting'])('recovers before crossing from the General when combat shows %s', async when => {
        QuestFood.name = 'Cake';
        const tile = { ...MOUNTAIN };
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: ['Coins'], bank: ['Cake']
        });
        let hp = 22;
        let combat = when === 'on exit';
        let interrupted = false;
        let departureHp = 0;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => [], inCombat: () => combat, npcs: () => [] }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 50 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, { delayUntil: async cond => {
                if (when === 'while resting' && !interrupted) {
                    combat = true;
                    interrupted = true;
                    if (cond()) return true;
                }
                combat = false;
                hp++;
                return cond();
            } }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (tile.x === MOUNTAIN.x) {
                    departureHp = hp;
                    hp = Math.min(50, hp + 1);
                    for (const damage of [5, 1, 7, 10]) {
                        hp -= damage;
                        if (hp <= 0) return false;
                    }
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            const ok = await executeStep(decide(state), [], () => {});
            expect(hp).toBeGreaterThan(0);
            expect(departureHp).toBe(50);
            expect(ok).toBe(true);
            expect(trollZone(tile)).toBe('trollPass');
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each(['targeted', 'hit'])('stops resting outside the stronghold when %s', async threat => {
        const tile = { ...MOUNTAIN };
        const state = ready({ stage: TROLL_STAGE.DEFEATED_DAD, tile, inv: [], bank: FOOD });
        let hp = 22;
        let departureHp = 0;
        let combat = false;
        const restore = [
            stubProps(reader, {
                worldTile: () => tile, inCombat: () => combat, selfSlot: () => 1,
                npcs: () => combat && threat === 'targeted' ? [{
                    id: 1106, name: 'Mountain Troll', tile: { ...tile, x: tile.x + 1 }, distance: 1, ops: ['Attack'], index: 1,
                    anim: -1, size: 1, level: 69, inCombat: true, health: 90, totalHealth: 90, faceEntity: 32769
                }] : []
            }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 50 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, { delayUntil: async cond => {
                if (tile.x === CAVE_MOUTH.x) {
                    hp++;
                } else {
                    combat = true;
                    if (threat === 'hit') hp -= 5;
                }
                return cond();
            } }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (tile.x === MOUNTAIN.x) departureHp = hp;
                if (dest.x === CAVE_MOUTH.x) combat = false;
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            expect(await executeStep(decide(state), [], () => {})).toBe(true);
            expect(trollZone(tile)).toBe('trollPass');
            expect(departureHp).toBe(threat === 'hit' ? 17 : 22);
            expect(hp).toBe(50);
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each(['uninterrupted', 'resumed'])('survives the bank walk after the throwers leave 8 HP and no food (%s)', async run => {
        const tile = { ...MOUNTAIN };
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: ['Coins'], worn: [ITEM.CLIMBING_BOOTS, 'Iron 2h sword'], bankKnown: false
        });
        let hp = 52;
        let bankWalkHp = 0;
        let interrupt = run === 'resumed';
        let pending = false;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => [], inCombat: () => false, npcs: () => [] }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 52 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(Sustain, { hook: null }),
            stubProps(EventSignal, { pending: () => pending }),
            stubProps(Execution, { delayUntil: async cond => {
                expect(tile).toEqual(CAVE_MOUTH);
                if (interrupt) pending = true;
                else hp++;
                return cond();
            } }),
            stubProps(Bank, { isOpen: () => false, openBooth: async () => true }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (dest.x === CAVE_MOUTH.x) {
                    for (const damage of [3, 6, 4, 6, 5, 6, 1, 7, 7]) hp -= damage;
                    hp++;
                } else if (trollZone(tile) === 'trollPass') {
                    bankWalkHp = hp;
                    Object.assign(tile, { x: 2918, z: 10033 });
                    hp -= 8;
                    if (hp <= 0) return false;
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            if (interrupt) {
                const step = decide(state);
                if (step.kind !== 'custom') throw new Error(step.kind);
                expect(await executeStep(step, [], () => {})).toBe(false);
                expect(step.interruptedHealHp).toBe(8);
                expect(tile).toEqual(CAVE_MOUTH);
                interrupt = false;
                pending = false;
            }
            expect(await executeStep(decide(state), [], () => {})).toBe(true);
            const bank = decide(state);
            expect(bank.kind).toBe('scanBank');
            const ok = await executeStep(bank, [], () => {});
            expect(hp).toBeGreaterThan(0);
            expect(bankWalkHp).toBe(52);
            expect(ok).toBe(true);
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each([
        { start: CAVE_MOUTH, hp: 41, maxHp: 56, lastHit: 2 },
        { start: { x: 2907, z: 10035, level: 0 }, hp: 42, maxHp: 56, lastHit: 2 },
        { start: TROLL_PASS, hp: 47, maxHp: 65, lastHit: foeMaxHit(foeByNpc(1138)!) }
    ])('survives five hits at the arena cave exit on a foodless bank scan from $hp HP', async scenario => {
        const tile = { ...scenario.start };
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: [], bankKnown: false
        });
        const { maxHp, lastHit } = scenario;
        let hp = scenario.hp;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => [], inCombat: () => false, npcs: () => [] }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? maxHp : 45, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, { delayUntil: async cond => { hp++; return cond(); } }),
            stubProps(Bank, { isOpen: () => false, openBooth: async () => true }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (tile.z === CAVE_MOUTH.z) hp = Math.min(maxHp, hp + 1);
                if (trollZone(dest) !== 'trollPass') {
                    if (tile.z === 10035) hp = Math.min(maxHp, hp + 5);
                    Object.assign(tile, { x: 2904, z: 3643 });
                    for (const damage of [7, 13, 13, 12, lastHit]) {
                        hp -= damage;
                        if (hp <= 0) return false;
                    }
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            const next = () => decide({ ...state, hitpoints: maxHp, prayerLevel: 45, prayer: 0 });
            if (trollZone(tile) === 'mountain') expect(await executeStep(next(), [], () => {})).toBe(true);
            const recovery = next();
            if (recovery.kind === 'custom') expect(await executeStep(recovery, [], () => {})).toBe(true);
            const bank = next();
            expect(bank.kind).toBe('scanBank');
            const ok = await executeStep(bank, [], () => {});
            expect(hp).toBeGreaterThan(0);
            expect(ok).toBe(true);
            expect(tile).toEqual(FALADOR_WEST_BANK);
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each(['food', 'prayer'])('keeps the shorter Troll Pass recovery with %s available', supply => {
        const tile = { x: 2907, z: 10035, level: 0 };
        const inv = supply === 'food' ? ['Lobster'] : [];
        const prayer = supply === 'prayer' ? 45 : 0;
        const hp = prayer ? 27 : 40;
        const restore = [
            stubProps(reader, { inventory: () => inv.map((name, slot) => ({ name, slot, id: 379, count: 1, comId: 3214, ops: ['Eat'] })) }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 56 : 45, effective: skill => skill === 'hitpoints' ? hp : prayer })
        ];
        try {
            const state = ready({ stage: TROLL_STAGE.DEFEATED_DAD, tile, inv, bankKnown: false });
            expect(decide({ ...state, prayer, prayerLevel: 45, hitpoints: 56 }).kind).toBe('scanBank');
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each(['entry', 'resume'])('recovers after a hit inside Troll Pass on the walk to withdraw four Lobsters (%s)', async run => {
        const tile = run === 'entry' ? { x: 2907, z: 10035, level: 0 } : { x: 2916, z: 10025, level: 0 };
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: [], bank: Array<string>(4).fill('Lobster')
        });
        let hp = run === 'entry' ? 15 : 7;
        let withdrawn = 0;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => [], inCombat: () => run === 'resume' && hp === 7, npcs: () => [] }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 52 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, { delayUntil: async cond => {
                expect(trollZone(tile)).toBe('trollPass');
                hp++;
                return cond();
            } }),
            stubProps(Bank, {
                isOpen: () => false, openBooth: async () => true,
                withdrawX: async (name, qty) => { if (name === 'Lobster') withdrawn += qty; return true; }
            }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (tile.z === 10035) {
                    Object.assign(tile, { x: 2916, z: 10034 });
                    hp -= 9;
                    if (hp <= 0) return false;
                    Object.assign(tile, { z: 10025 });
                    hp++;
                }
                if (trollZone(dest) !== 'trollPass') {
                    for (const [x, z, delta] of [
                        [2915, 3634, -4], [2879, 3622, -1], [2860, 3626, 1], [2857, 3613, -3]
                    ] as const) {
                        Object.assign(tile, { x, z });
                        hp += delta;
                        if (hp <= 0) return false;
                    }
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            const step = decide(state);
            if (step.kind === 'custom') expect(await executeStep(step, [], () => {})).toBe(true);
            const bank = decide(state);
            if (bank.kind !== 'withdraw') throw new Error(bank.kind);
            const ok = await executeStep({ ...bank, leaveOpen: true }, [], () => {});
            expect(hp).toBeGreaterThan(0);
            expect(ok).toBe(true);
            expect(withdrawn).toBe(4);
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each(['cave mouth', 'pass entry'])('survives the foodless walk from the %s to withdraw four Cakes', async start => {
        QuestFood.name = 'Cake';
        const tile = start === 'cave mouth' ? { ...CAVE_MOUTH } : { x: 2907, z: 10035, level: 0 };
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: [], bank: [...Array<string>(4).fill('Cake'), ...Array<string>(36).fill('2/3 cake'), ...Array<string>(44).fill('Slice of cake')]
        });
        let hp = start === 'cave mouth' ? 23 : 27;
        let hitInPass = false;
        let withdrawn = 0;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => [], inCombat: () => hitInPass, npcs: () => [] }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 52 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, { delayUntil: async cond => { hp++; return cond(); } }),
            stubProps(Bank, {
                isOpen: () => false, openBooth: async () => true,
                withdrawX: async (name, qty) => { if (name === 'Cake') withdrawn += qty; return true; }
            }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (tile.z === 10035) {
                    Object.assign(tile, { x: 2919, z: 10025 });
                    hitInPass = true;
                    hp -= 9;
                }
                if (trollZone(dest) !== 'trollPass') {
                    for (const [x, z, delta] of [
                        [2904, 3643, -12], [2879, 3622, -1], [2878, 3622, 1],
                        [2860, 3626, -1], [2857, 3613, -3], [2856, 3613, -2]
                    ] as const) {
                        Object.assign(tile, { x, z });
                        hp += delta;
                        if (hp <= 0) return false;
                    }
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            const step = decide(state);
            if (step.kind === 'custom') expect(await executeStep(step, [], () => {})).toBe(true);
            const bank = decide(state);
            if (bank.kind !== 'withdraw') throw new Error(bank.kind);
            const ok = await executeStep({ ...bank, leaveOpen: true }, [], () => {});
            expect(hitInPass).toBe(true);
            expect(hp).toBeGreaterThan(0);
            expect(ok).toBe(true);
            expect(withdrawn).toBe(4);
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test('survives the arena and Secret Way on the walk to withdraw the last Lobster', async () => {
        const tile = { ...CAVE_MOUTH };
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: ['Coins'], bank: ['Lobster', ...Array<string>(13).fill('Shrimps')]
        });
        let hp = 8;
        let withdrawn = false;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => [], inCombat: () => false, npcs: () => [] }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 52 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, { delayUntil: async cond => {
                expect(tile).toEqual(CAVE_MOUTH);
                hp++;
                return cond();
            } }),
            stubProps(Bank, {
                isOpen: () => false, openBooth: async () => true,
                withdrawX: async (name, qty) => { withdrawn = name === 'Lobster' && qty === 1; return withdrawn; }
            }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (trollZone(tile) === 'trollPass') {
                    for (const [x, z, delta] of [
                        [2913, 3636, -10], [2879, 3622, -1], [2878, 3622, 1], [2860, 3626, -1], [2857, 3613, -3]
                    ] as const) {
                        Object.assign(tile, { x, z });
                        hp += delta;
                        if (hp <= 0) return false;
                    }
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            expect(await executeStep(decide(state), [], () => {})).toBe(true);
            expect(trollZone(tile)).toBe('trollPass');
            const step = decide({ ...state, hitpoints: hp });
            if (step.kind !== 'withdraw') throw new Error(step.kind);
            const ok = await executeStep({ ...step, leaveOpen: true }, [], () => {});
            expect(hp).toBeGreaterThan(0);
            expect(ok).toBe(true);
            expect(withdrawn).toBe(true);
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test('survives 43 damage on the foodless return from the stronghold to Troll Pass', async () => {
        QuestFood.name = 'Shrimps';
        const tile = { x: 2830, z: 10063, level: 2 };
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: [], worn: [ITEM.CLIMBING_BOOTS, 'Iron scimitar'], bank: ['Raw trout', 'Raw lobster']
        });
        let hp = 41;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inventory: () => [], inCombat: () => false, npcs: () => [] }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 50 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, { delayUntil: async cond => {
                expect([MOUNTAIN, CAVE_MOUTH]).toContainEqual(tile);
                hp = Math.min(50, hp + 1);
                return cond();
            } }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (dest.x === CAVE_MOUTH.x) {
                    expect(hp).toBe(50);
                    for (const damage of [2, 2, 4, 3, 7, 7, 2, 3, 13]) {
                        hp -= damage;
                        if (hp <= 0) return false;
                    }
                }
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            const ok = await executeStep(decide(state), [], () => {});
            expect(hp).toBeGreaterThan(13);
            expect(ok).toBe(true);
            expect(trollZone(tile)).toBe('trollPass');
            expect(decide(state)).toMatchObject({ kind: 'wait', prepareFood: { item: 'Shrimps', count: 24 } });
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test('recovers at 9 HP outside the stronghold before requesting food from a depleted bank', async () => {
        QuestFood.name = 'Shrimps';
        QuestLoadout.current = null;
        const tile = { ...MOUNTAIN };
        const state = snap({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, worn: [ITEM.CLIMBING_BOOTS, 'Iron scimitar']
        });
        state.inv = new Map([['coins', 488]]);
        state.freeSlots = 27;
        state.bank = new Map([['raw trout', 323], ['raw lobster', 2], ['2/3 cake', 4], ['slice of cake', 7], ['chocolate slice', 1]]);
        const step = decide(state);
        expect(step).toMatchObject({ kind: 'custom' });
        let hp = 9;
        const restore = [
            stubProps(reader, { worldTile: () => tile, inCombat: () => false, npcs: () => [] }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 59 : 1, effective: () => hp }),
            stubProps(Sustain, { hook: null }),
            stubProps(Execution, { delayUntil: async cond => { hp++; return cond(); } }),
            stubProps(Traversal, { walkResilient: async dest => {
                expect(hp).toBeGreaterThan(36);
                Object.assign(tile, dest);
                return true;
            } })
        ];
        try {
            expect(await executeStep(step, [], () => {})).toBe(true);
            expect(trollZone(tile)).toBe('trollPass');
            expect(decide(state)).toMatchObject({ kind: 'wait', prepareFood: { item: 'Shrimps', count: 24 } });
            expect(decide({ ...state, bank: new Map([['shrimps', 24]]) })).toMatchObject({
                kind: 'withdraw', items: [{ name: 'Shrimps', qty: 24 }]
            });
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test('yields to events while recovering outside the stronghold before restocking from a known bank', async () => {
        const state = {
            stage: TROLL_STAGE.DEFEATED_DAD, tile: { x: 2844, z: 10106, level: 1 }, inv: [], bank: FOOD
        };
        const step = decide(ready(state));
        if (step.kind !== 'custom') throw new Error(step.kind);
        let interrupted = false;
        let hp = 35;
        const restore = [
            stubProps(reader, { worldTile: () => state.tile, inventory: () => [], inCombat: () => false, npcs: () => [] }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 50 : 1, effective: skill => skill === 'hitpoints' ? hp : 0 }),
            stubProps(Sustain, { hook: null }),
            stubProps(EventSignal, { pending: () => interrupted }),
            stubProps(Execution, { delayUntil: async cond => { interrupted = true; return cond(); } }),
            stubProps(Traversal, { walkResilient: async dest => {
                expect(dest).toEqual(MOUNTAIN);
                Object.assign(state.tile, dest);
                return true;
            } })
        ];
        try {
            expect(await step.run(() => {})).toBe(false);
            expect(step.interruptedHealHp).toBe(35);
            expect(decide(ready(state)).kind).toBe('custom');
            expect(customName(decide(ready({ ...state, tile: TROLL_PASS })))).toContain('recover in Troll Pass');
            hp = 50;
            expect(decide(ready({ ...state, tile: TROLL_PASS })).kind).toBe('withdraw');
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    async function fightGeneral(step: QuestStep, meals: string[], hp: number, hits: number[]) {
        const tile = { x: 2831, z: 10085, level: 2 };
        if (step.kind !== 'custom') throw new Error(step.kind);
        const boss = foeByNpc(1115)!;
        const general = {
            id: 1115, name: boss.name, tile: { ...tile, z: 10086 }, distance: 1, ops: ['Attack'], index: 1, anim: -1,
            size: 2, level: 113, inCombat: false, health: boss.hitpoints, totalHealth: boss.hitpoints, faceEntity: -1
        };
        const food = meals.map(name => ({ name, actions: () => ['Eat'] }));
        const maxHp = 46;
        let tick = 0;
        let nextBite = 0;
        const restore = [
            stubProps(reader, {
                worldTile: () => tile, npcs: () => [general], groundItems: () => [],
                inventory: () => food.map(({ name }, slot) => ({ name, slot, id: 2309, count: 1, comId: 3214, ops: ['Eat'] }))
            }),
            stubProps(Traversal, { walkResilient: async () => { throw new Error('unexpected retreat'); } }),
            stubProps(Game, { tick: () => tick, inCombat: () => general.inCombat, setAutoRetaliate: () => true }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? maxHp : 1, effective: skill => skill === 'hitpoints' ? hp : 1 }),
            stubProps(EventSignal, { pending: () => hp <= 0 || !hits.length }),
            stubProps(Input, { interactNpc: () => {
                expect(hp).toBeGreaterThan(maxHp / 4);
                general.inCombat = true;
                return true;
            } }),
            stubProps(Sustain, { hook: async () => {
                if (tick < nextBite) return;
                const meal = selectSustainConsumable(food, trollstronghold.sustain!.foods, hp, maxHp);
                if (!meal) return;
                hp += foodHealAmount(meal.item.name);
                food.splice(food.indexOf(meal.item), 1);
                nextBite = tick + 3;
            } }),
            stubProps(Execution, { delayTicks: async n => {
                for (let i = 0; i < n; i++) {
                    tick++;
                    if (general.inCombat && tick % boss.attackTicks === 0) hp -= hits.shift() ?? 0;
                }
            } })
        ];
        try {
            await step.run(() => {});
            expect(hits).toHaveLength(0);
            return { hp, bread: food.length };
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    }

    test('keeps eating Bread below 12 missing HP before the General can land a lethal hit', async () => {
        const meals = Array<string>(8).fill('Bread');
        const step = decide(ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS], tile: { x: 2831, z: 10085, level: 2 }, inv: ['Coins', ...meals],
            worn: [ITEM.CLIMBING_BOOTS, 'Iron scimitar', 'Mithril platebody', 'Adamant platelegs', 'Adamant med helm']
        }));
        const hits = [12, 0, 12, 0, 4, 0, foeMaxHit(foeByNpc(1115)!)];
        expect(await fightGeneral(step, meals, 46, hits)).toEqual({ hp: 8, bread: 1 });
    });

    test('a stage 20 retry can recover from 3 HP after spending eight Bread on the crossing', async () => {
        QuestLoadout.current = null;
        const retry = {
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            worn: ['Mithril platebody', 'Adamant platelegs', 'Adamant med helm'],
            bank: [...COINS, 'Iron scimitar', ...Array<string>(190).fill('Bread')]
        };
        const draw = decide(snap(retry));
        if (draw.kind !== 'withdraw') throw new Error(draw.kind);
        const meals = Array<string>(draw.items.find(item => item.name === 'Bread')?.qty ?? 0).fill('Bread');
        const step = decide(snap({
            ...retry, tile: { x: 2820, z: 3556, level: 0 }, inv: ['Coins', ...meals],
            worn: [...retry.worn, 'Iron scimitar', ITEM.CLIMBING_BOOTS]
        }));
        expect(customName(step)).toContain('Troll General');
        const hits = [...Array<number>(10).fill(0), foeMaxHit(foeByNpc(1115)!)];
        const result = await fightGeneral(step, meals.slice(8), 3, hits);
        expect(result.hp).toBeGreaterThan(0);
        expect(meals).toHaveLength(18);
    });

    test.each([
        {
            ration: 'Shrimps', startHp: 55, maxHp: 55, retreatHp: 15, food: ['Lobster', 'Lobster', 'Lobster', ...Array<string>(8).fill('Shrimps')],
            hits: new Map([[71264, 26], [71268, 38], [71272, 27]]), bites: [71265, 71267, 71271], biteDelay: 1,
            lethalTick: 71272, remaining: 9
        },
        {
            ration: 'Shrimps', startHp: 58, maxHp: 58, retreatHp: 8, food: Array<string>(9).fill('Shrimps'),
            hits: new Map([[53826, 14], [53831, 14], [53835, 31], [53838, 8]]), bites: [53827, 53831, 53833],
            lethalTick: 53838, remaining: 6
        },
        {
            ration: 'Lobster', startHp: 49, maxHp: 57, retreatHp: 10, food: Array<string>(5).fill('Lobster'),
            hits: new Map([[54040, 1], [54044, 38], [54048, 22]]), bites: [54045], biteDelay: 1,
            escapeTicks: 2, lethalTick: 54048, remaining: 5
        },
        {
            ration: 'Lobster', startHp: 50, maxHp: 57, retreatHp: 25, food: Array<string>(5).fill('Lobster'),
            hits: new Map([[151002, 25], [151006, 35], [151009, 2]]), bites: [151004], escapeTicks: 2, remaining: 5
        },
        {
            ration: 'Lobster', startHp: 50, maxHp: 57, retreatHp: 1, food: Array<string>(5).fill('Lobster'),
            hits: new Map([[4, 23], [8, 38], [12, 1]]), bites: [6], lethalTick: 12, remaining: 4
        },
        {
            ration: 'Lobster', startHp: 48, maxHp: 56, retreatHp: 22, food: Array<string>(3).fill('Lobster'),
            hits: new Map([[24952, 26], [24957, 34]]), bites: [24954]
        },
        {
            ration: 'Cake', startHp: 38, maxHp: 55, retreatHp: 4, food: ['Slice of cake', 'Slice of cake', 'Cake', 'Cake', 'Cake'],
            hits: new Map([[5596, 34], [5601, 6], [5604, 6]]), bites: [5597, 5602]
        },
        {
            ration: 'Cake', startHp: 56, maxHp: 56, retreatHp: 27, food: ['Slice of cake', ...Array<string>(12).fill('Cake')],
            hits: new Map([[17265, 29], [17268, 31]]), bites: [17267]
        },
        {
            ration: 'Cake', openingTick: 9644, startHp: 35, maxHp: 58, retreatHp: 20, food: ['Slice of cake', ...Array<string>(14).fill('Cake')],
            hits: new Map([[9653, 1], [9657, 34], [9660, 24]]),
            bites: [9646, 9649, 9651, 9653, 9655, 9658], escapeTicks: 2, lethalTick: 9660, remaining: 13
        },
        {
            ration: 'Cake', startHp: 57, maxHp: 57, retreatHp: 20, food: ['2/3 cake', ...Array<string>(10).fill('Cake')],
            hits: new Map([[1509, 37], [1513, 20]]), bites: []
        },
        {
            ration: 'Cake', startHp: 58, maxHp: 58, retreatHp: 34, food: ['2/3 cake', ...Array<string>(11).fill('Cake'), '2/3 cake'],
            hits: new Map([[5666, 11], [5670, 12], [5673, 9], [5677, 2], [5682, 25], [5685, 19]]),
            bites: [5668, 5671, 5675, 5676, 5679], escapeTicks: 2, lethalTick: 5685, remaining: 12
        },
        {
            ration: 'Bread', startHp: 46, maxHp: 46, retreatHp: 18, food: Array<string>(8).fill('Bread'),
            hits: new Map([[4, 28], [8, 0], [12, 0], [16, 0], [20, 0], [24, 38]]), bites: [4, 7, 10, 13, 16, 19, 22]
        }
    ])('starts at $startHp HP and leaves the General at $retreatHp HP before the next swing with $ration left', async scenario => {
        const { ration, startHp, maxHp, retreatHp, food, hits, bites } = scenario;
        QuestFood.name = ration;
        const foods = resolveSustainPolicy(ration, trollstronghold.sustain).foods;
        const tile = { x: 2830, z: 10085, level: 2 };
        const ids: Record<string, number> = { Shrimps: 315, Lobster: 379, Bread: 2309, Cake: 1891, '2/3 cake': 1893, 'Slice of cake': 1895 };
        const pack = food.map((name, slot) => ({
            name, slot, id: ids[name]!, count: 1, comId: 3214, ops: ['Eat']
        }));
        const step = decide(ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: ['Coins', ...Array<string>(18).fill(ration)], worn: [ITEM.CLIMBING_BOOTS, 'Iron scimitar']
        }));
        if (step.kind !== 'custom') throw new Error(step.kind);
        const [firstHit, nextHit] = hits.keys();
        let tick = scenario.openingTick ?? firstHit - 1;
        let engaged = scenario.openingTick === undefined;
        let swinging = false;
        let hp = startHp;
        let retaliate = true;
        let exit: WorldTile | undefined;
        const restore = [
            stubProps(reader, {
                worldTile: () => tile, inventory: () => pack, groundItems: () => [],
                npcs: () => [{
                    id: 1115, name: 'Troll General', tile: { x: 2831, z: 10086, level: 2 }, distance: 1, ops: ['Attack'],
                    index: 1, anim: -1, size: 2, level: 113, inCombat: engaged, health: 40, totalHealth: 140, faceEntity: -1
                }]
            }),
            stubProps(Game, {
                tick: () => tick, inCombat: () => true, autoRetaliateOn: () => retaliate,
                setAutoRetaliate: on => { retaliate = on; return true; }
            }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? maxHp : 1, effective: () => hp }),
            stubProps(Prayer, { active: () => false, points: () => 0 }),
            stubProps(EventSignal, { pending: () => hp <= 0 }),
            stubProps(Input, { interactNpc: () => { engaged = true; swinging = true; return true; } }),
            stubProps(Sustain, { hook: async () => {
                if (!bites.includes(tick)) return;
                const meal = selectSustainConsumable(Inventory.items(), foods, hp, maxHp);
                if (!meal) return;
                swinging = false;
                if (scenario.biteDelay) await Execution.delayTicks(scenario.biteDelay);
                hp += foodHealAmount(meal.item.name!);
                const index = pack.findIndex(item => item.slot === meal.item.slot);
                if (meal.item.id === 1891) Object.assign(pack[index]!, { name: '2/3 cake', id: 1893 });
                else if (meal.item.id === 1893) Object.assign(pack[index]!, { name: 'Slice of cake', id: 1895 });
                else pack.splice(index, 1);
            } }),
            stubProps(Execution, { delayTicks: async n => {
                for (let i = 0; i < n; i++) hp -= hits.get(++tick) ?? 0;
            } }),
            stubProps(Traversal, { walkResilient: async dest => {
                await Sustain.run();
                if (scenario.escapeTicks) await Execution.delayTicks(scenario.escapeTicks);
                exit = dest;
                return hp > 0;
            } })
        ];
        try {
            expect(await step.run(() => {})).toBe(false);
            expect(hp).toBe(retreatHp);
            expect(tick).toBeLessThan(scenario.lethalTick ?? nextHit);
            if (scenario.openingTick !== undefined) expect(swinging).toBe(true);
            if (scenario.remaining !== undefined) expect(pack).toHaveLength(scenario.remaining);
            expect(retaliate).toBe(false);
            expect(exit).toEqual(MOUNTAIN);
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test('restocks a mixed pack that leaves no HP after two General max hits', () => {
        QuestFood.name = 'Shrimps';
        const state = ready({
            stage: TROLL_STAGE.DEFEATED_DAD, tile: MOUNTAIN, inv: ['Lobster', 'Shrimps', 'Shrimps', 'Shrimps']
        });
        state.hitpoints = 55;
        state.prayerLevel = 43;
        state.prayer = 0;
        expect(customName(decide(state))).toContain('return through Troll Pass');
        expect(decide({ ...state, tile: TROLL_PASS })).toMatchObject({ kind: 'wait', prepareFood: { item: 'Shrimps' } });
        expect(customName(decide({ ...state, prayer: 43 }))).toContain('Troll General');
        expect(customName(decide({ ...state, inv: nameCounts(['Lobster', 'Shrimps', 'Shrimps', 'Bread']) }))).toContain('Troll General');
    });

    const approaches = [
        { remaining: 0, lingering: true, startHp: 46, start: 22623, first: 22629, damage: 28, lethal: 22633 },
        { remaining: 2, lingering: false, startHp: 51, start: 35893, first: 35917, damage: 27, lethal: 35920 },
        { remaining: 3, lingering: true, startHp: 51, start: 35893, first: 35917, damage: 27, lethal: 35920 },
        { remaining: 4, shrimps: 3, lingering: false, startHp: 55, maxHp: 55, start: 7348, first: 7523, damage: 34, lethal: 7526 }
    ].flatMap(run => ['depleted', 'active'].map(prayer => ({ ...run, prayer })));

    test.each(approaches)('checks protection before attacking the General with $remaining food left (prayer $prayer)', async scenario => {
        const { remaining, shrimps = 0, lingering, startHp, maxHp = 56, start, first, damage, lethal, prayer } = scenario;
        if (shrimps) QuestFood.name = 'Shrimps';
        const protectedMelee = prayer === 'active';
        const tile = { ...CAVE_MOUTH };
        const step = decide(ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD], tile, bank: FOOD
        }));
        if (step.kind !== 'custom') throw new Error(step.kind);
        const pack = FOOD.map((name, slot) => ({ name, slot, id: 379, count: 1, comId: 3214, ops: ['Eat'] }));
        let tick = start;
        let hp = startHp;
        let attacks = 0;
        let retaliate = true;
        const restore = [
            stubProps(reader, {
                worldTile: () => tile, inventory: () => pack, groundItems: () => [],
                npcs: () => [{
                    id: 1115, name: 'Troll General', tile: { x: 2831, z: 10086, level: 2 }, distance: 5, ops: ['Attack'],
                    index: 1, anim: -1, size: 2, level: 113, inCombat: attacks > 0, health: 140, totalHealth: 140, faceEntity: -1
                }]
            }),
            stubProps(Game, {
                tick: () => tick, inCombat: () => lingering || attacks > 0, autoRetaliateOn: () => retaliate,
                setAutoRetaliate: on => { retaliate = on; return true; }
            }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? maxHp : 43, effective: () => hp }),
            stubProps(Prayer, {
                active: name => protectedMelee && name.toLowerCase() === 'protect from melee',
                points: () => protectedMelee ? 43 : 0, max: () => 43
            }),
            stubProps(Sustain, { hook: null }),
            stubProps(EventSignal, { pending: () => tick >= lethal }),
            stubProps(Input, { interactNpc: () => { attacks++; return true; } }),
            stubProps(Execution, { delayTicks: async n => {
                for (let i = 0; i < n; i++) {
                    tick++;
                    if (!attacks || protectedMelee) continue;
                    if (tick === first) hp -= damage;
                    if (tick === lethal) hp -= startHp - damage;
                }
            } }),
            stubProps(Traversal, { walkResilient: async dest => {
                if (dest.level === 2) {
                    pack.length = remaining;
                    for (const item of pack.slice(remaining - shrimps)) Object.assign(item, { name: 'Shrimps', id: 315 });
                    Object.assign(tile, { x: 2826, z: 10086, level: 2 });
                } else {
                    await Execution.delayTicks(foeByNpc(1115)!.attackTicks);
                    if (hp <= 0) return false;
                    Object.assign(tile, dest);
                }
                return true;
            } })
        ];
        try {
            expect(await step.run(() => {})).toBe(false);
            expect(hp).toBe(startHp);
            expect(attacks).toBe(protectedMelee ? 1 : 0);
            expect(retaliate).toBe(protectedMelee);
            if (!protectedMelee) {
                expect(tile).toEqual(MOUNTAIN);
                const inv = pack.map(item => item.name);
                const state = { ...ready({ stage: TROLL_STAGE.DEFEATED_DAD, tile, inv, bank: FOOD }), hitpoints: maxHp, prayer: 0 };
                expect(customName(decide(state))).toContain('return through Troll Pass');
                expect(typeof trollstronghold.autoRetaliate === 'function' && trollstronghold.autoRetaliate(state)).toBe(false);
            }
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test('retreats when the General drops HP from 40 to 23 after the last Trout', async () => {
        const tile = { x: 2828, z: 10086, level: 2 };
        const step = decide(ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: ['Coins', ...Array<string>(10).fill('Trout')], worn: [ITEM.CLIMBING_BOOTS, 'Iron 2h sword']
        }));
        if (step.kind !== 'custom') throw new Error(step.kind);
        let tick = 65358;
        let hp = 40;
        let retaliate = true;
        let exit: WorldTile | undefined;
        const restore = [
            stubProps(reader, {
                worldTile: () => tile, inventory: () => [], groundItems: () => [],
                npcs: () => [{
                    id: 1115, name: 'Troll General', tile: { ...tile, x: 2829 }, distance: 1, ops: ['Attack'],
                    index: 1, anim: -1, size: 2, level: 113, inCombat: true, health: 40, totalHealth: 140, faceEntity: -1
                }]
            }),
            stubProps(Game, {
                tick: () => tick, inCombat: () => true, autoRetaliateOn: () => retaliate,
                setAutoRetaliate: on => { retaliate = on; return true; }
            }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 46 : 1, effective: () => hp }),
            stubProps(Prayer, { active: () => false, points: () => 0 }),
            stubProps(EventSignal, { pending: () => hp === 0 }),
            stubProps(Input, { interactNpc: () => true }),
            stubProps(Execution, { delayTicks: async n => {
                tick += n;
                if (tick >= 65378) hp = 23;
                if (tick >= 65386) hp = 0;
            } }),
            stubProps(Traversal, { walkResilient: async dest => { exit = dest; return true; } })
        ];
        try {
            expect(await step.run(() => {})).toBe(false);
            expect(hp).toBe(23);
            expect(retaliate).toBe(false);
            expect(exit).toEqual(MOUNTAIN);
            expect(tick).toBeLessThan(65386);
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test.each(['depleted', 'active'])('uses the last cake slice and only stays with the General if protected (prayer %s)', async prayer => {
        const protectedMelee = prayer === 'active';
        QuestFood.name = 'Cake';
        const tile = { x: 2830, z: 10085, level: 2 };
        const step = decide(ready({
            stage: TROLL_STAGE.DEFEATED_DAD, flags: [TROLL_FLAG.BOOTS, TROLL_FLAG.ENTERED_STRONGHOLD],
            tile, inv: ['Coins', ...Array<string>(18).fill('Cake')], worn: [ITEM.CLIMBING_BOOTS, 'Iron scimitar']
        }));
        if (step.kind !== 'custom') throw new Error(step.kind);
        const pack = [{ id: 1895, name: 'Slice of cake', slot: 1, count: 1, comId: 3214, ops: ['Eat'] }];
        let tick = 4340;
        let hp = 31;
        let retaliate = true;
        let disabledAt = -1;
        let exit: WorldTile | undefined;
        const restore = [
            stubProps(reader, {
                worldTile: () => tile, inventory: () => pack, groundItems: () => [],
                npcs: () => [{
                    id: 1115, name: 'Troll General', tile: { x: 2831, z: 10086, level: 2 }, distance: 1, ops: ['Attack'],
                    index: 1, anim: -1, size: 2, level: 113, inCombat: true, health: 40, totalHealth: 140, faceEntity: -1
                }]
            }),
            stubProps(Game, {
                tick: () => tick, inCombat: () => true, autoRetaliateOn: () => retaliate,
                setAutoRetaliate: on => {
                    retaliate = on;
                    if (!on) disabledAt = tick;
                    return true;
                }
            }),
            stubProps(Skills, { level: skill => skill === 'hitpoints' ? 55 : 43, effective: () => hp }),
            stubProps(Prayer, { active: () => protectedMelee, points: () => protectedMelee ? 43 : 0, max: () => 43 }),
            stubProps(EventSignal, { pending: () => tick >= 4348 }),
            stubProps(Input, { interactNpc: () => true }),
            stubProps(Sustain, { hook: async () => {
                if (tick < 4341) return;
                const meal = selectSustainConsumable(Inventory.items(), trollstronghold.sustain!.foods, hp, 55);
                if (!meal) return;
                hp += foodHealAmount(meal.item.name!);
                pack.pop();
            } }),
            stubProps(Execution, { delayTicks: async n => {
                for (let i = 0; i < n; i++) {
                    tick++;
                    if (!protectedMelee && tick === 4345) hp -= 32;
                    if (!protectedMelee && tick === 4348) hp = Math.max(0, hp - 3);
                }
            } }),
            stubProps(Traversal, { walkResilient: async dest => {
                expect(tick).toBeGreaterThan(disabledAt);
                exit = dest;
                return true;
            } })
        ];
        try {
            expect(await step.run(() => {})).toBe(false);
            expect(hp).toBe(35);
            expect(retaliate).toBe(protectedMelee);
            expect(exit).toEqual(protectedMelee ? undefined : MOUNTAIN);
            if (protectedMelee) expect(tick).toBe(4348);
            else expect(tick).toBeLessThan(4345);
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test('checking for food before engaging the General keeps melee protection up', async () => {
        let active = true;
        const restore = [
            stubProps(QuestPrayerState, { current: trollstronghold.pray!, held: null }),
            stubProps(reader, { inCombat: () => false, inventory: () => [] }),
            stubProps(Game, { tick: () => 1, setAutoRetaliate: () => true }),
            stubProps(Skills, { level: () => 50, effective: () => 46 }),
            stubProps(Prayer, { active: () => active, set: async (_, on) => { active = on; return true; } }),
            stubProps(Sustain, { hook: async () => { await prayerUpkeep(); } })
        ];
        try {
            await fight({
                what: 'Troll General', protect: 'melee', guard: 1,
                won: () => false, target: () => null, onMissing: async () => false
            }, () => {});
            expect(active).toBe(true);
            expect(QuestPrayerState.held).toBeNull();
        } finally {
            restore.reverse().forEach(reset => reset());
        }
    });

    test('goes straight to the prison once the key is in the pack', () => {
        const step = decide(ready({
            stage: TROLL_STAGE.DEFEATED_DAD,
            inv: [ITEM.PRISON_KEY, ...FOOD, ...COINS],
            tile: STRONGHOLD
        }));
        expect(customName(step)?.toLowerCase()).toContain('unlock the troll prison');
    });

    test('frees Mad Eadgar alongside Godric while it is standing there', () => {
        const step = decide(ready({ stage: TROLL_STAGE.ENTERED_PRISON, tile: PRISON }));
        expect(customName(step)).toContain('Mad Eadgar');
        expect(customName(step)).toContain('Godric');
    });

    test('skips Mad Eadgar when the journal says he is already out', () => {
        const step = decide(ready({
            stage: TROLL_STAGE.ENTERED_PRISON,
            flags: [TROLL_FLAG.FREED_EADGAR],
            tile: PRISON
        }));
        expect(customName(step)).not.toContain('Eadgar');
        expect(customName(step)).toContain('Godric');
    });

    test('reports to Dunstan after freeing Godric', () => {
        const step = decide(ready({ stage: TROLL_STAGE.FREED_GODRIC, tile: BURTHORPE }));
        expect(step.kind === 'talk' && step.stop.npc).toBe('Dunstan');
    });

    test('done when complete', () => {
        expect(decide(snap({ stage: TROLL_STAGE.COMPLETE, journal: 'complete' })).kind).toBe('done');
    });
});

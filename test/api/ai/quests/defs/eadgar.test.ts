import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { ER_ITEM, type EadgarItem } from '#/bot/api/ai/quests/defs/eadgar/areas.js';
import { decide, eadgar } from '#/bot/api/ai/quests/defs/eadgar/index.js';
import { EADGAR_FLAG, EADGAR_STAGE } from '#/bot/api/ai/quests/defs/eadgar/journal.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { executeStep } from '#/bot/api/ai/quests/exec/steps.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { QuestLoadout } from '#/bot/api/ai/quests/gear.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { foodHealAmount } from '#/bot/api/combat/food.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { Input } from '#/bot/input/Input.js';
import { resolveSustainPolicy, selectSustainConsumable } from '#/bot/scripts/AIOQuester/AIOQuesterLogic.js';

const FALADOR: WorldTile = { x: 2946, z: 3369, level: 0 };
const ARDOUGNE: WorldTile = { x: 2616, z: 3332, level: 0 };
const CAVE: WorldTile = { x: 2890, z: 10086, level: 2 };
const STRONGHOLD: WorldTile = { x: 2844, z: 10057, level: 1 };
const WEAPON = 'Rune scimitar';

type Stack = readonly [EadgarItem, number];

interface Options {
    stage?: number;
    flags?: string[];
    journal?: QuestSnapshot['journal'];
    inv?: readonly Stack[];
    bank?: readonly Stack[];
    food?: number;
    bankFood?: number;
    worn?: readonly EadgarItem[];
    bankKnown?: boolean;
    tile?: WorldTile | null;
}

function stacks(list: readonly Stack[], food: number): { names: Map<string, number>; ids: Map<number, number> } {
    const names = new Map<string, number>();
    const ids = new Map<number, number>();
    for (const [item, qty] of list) {
        names.set(item.name.toLowerCase(), (names.get(item.name.toLowerCase()) ?? 0) + qty);
        ids.set(item.id, (ids.get(item.id) ?? 0) + qty);
    }
    if (food > 0) {
        names.set('lobster', food);
    }
    return { names, ids };
}

function snap(options: Options = {}): QuestSnapshot {
    const stage = options.stage ?? EADGAR_STAGE.STARTED;
    const pack = stacks(options.inv ?? [], options.food ?? 0);
    const vault = stacks(options.bank ?? [], options.bankFood ?? 0);
    const flags = new Set(options.flags ?? [EADGAR_FLAG.EADGAR_FREED]);
    return {
        journal: options.journal ?? (stage === EADGAR_STAGE.NOT_STARTED ? 'notStarted' : 'inProgress'),
        inv: pack.names,
        invIds: pack.ids,
        worn: new Set((options.worn ?? []).map(item => item.name.toLowerCase())),
        wornIds: new Set((options.worn ?? []).map(item => item.id)),
        noProgress: 0,
        bankCoins: vault.ids.get(ER_ITEM.COINS.id) ?? 0,
        stage,
        progress: { stage, flags },
        bank: vault.names,
        bankIds: vault.ids,
        bankKnown: options.bankKnown ?? true,
        tile: options.tile === undefined ? FALADOR : options.tile,
        freeSlots: 28
    };
}

/** A pack `prepare()` is finished with: boots on, coin float drawn, food aboard. */
function ready(options: Options = {}): QuestSnapshot {
    return snap({
        food: 8,
        worn: [ER_ITEM.CLIMBING_BOOTS],
        ...options,
        inv: [[ER_ITEM.COINS, 1000], ...(options.inv ?? [])]
    });
}

const customName = (step: QuestStep): string | null => (step.kind === 'custom' ? step.name : null);

// Why: the mountain-side talks are custom steps so the crossing can hold a protection prayer, and
// they keep the `talk to <npc>` label a plain `talk` step would have printed.
const talkedTo = (step: QuestStep): string | null => {
    if (step.kind === 'talk') {
        return step.stop.npc;
    }
    return step.kind === 'custom' && step.name.startsWith('talk to ') ? step.name.slice('talk to '.length) : null;
};

const realStatus = Quests.status;

afterEach(() => mock.restore());

beforeEach(() => {
    QuestFood.name = 'Lobster';
    QuestLoadout.current = { name: 'quest', worn: { righthand: WEAPON }, carry: [] };
    Quests.status = realStatus;
});

describe("Eadgar's Ruse module wiring", () => {
    test('is registered against the quest record and owns its own inventory', () => {
        expect(eadgar.record.id).toBe('eadgar');
        expect(eadgar.record.name).toBe("Eadgar's Ruse");
        expect(eadgar.ownsInventory).toBe(true);
        expect(eadgar.readProgress).toBeDefined();
    });

    test('keeps every quest item through a deposit', () => {
        for (const item of Object.values(ER_ITEM)) {
            expect(eadgar.tools).toContain(item.name.toLowerCase());
        }
    });
});

describe("Eadgar's Ruse decide — guards", () => {
    test('a complete journal is done', () => {
        expect(decide(snap({ journal: 'complete', stage: EADGAR_STAGE.COMPLETE })).kind).toBe('done');
    });

    test('an unread journal waits rather than guessing a stage', () => {
        expect(decide(snap({ journal: 'unknown' }))).toEqual({ kind: 'wait', reason: 'quest journal not loaded' });
    });

    test('a stage the parser could not read waits', () => {
        const base = snap();
        const step = decide({ ...base, stage: undefined, progress: undefined });
        expect(step.kind === 'wait' && step.reason).toContain('journal stage unavailable');
    });

    test.each([EADGAR_STAGE.NOT_STARTED, EADGAR_STAGE.STARTED])('stage %i frees Mad Eadgar before the first cave visit', stage => {
        spyOn(Quests, 'status').mockReturnValue('complete');
        const step = decide(ready({ stage, flags: [] }));
        expect(customName(step)).toBe('free Mad Eadgar from the troll prison');
    });

    test('the first conversation with Eadgar proves he is free even without the rescue flag', () => {
        expect(talkedTo(decide(ready({ stage: EADGAR_STAGE.SPOKE_EADGAR, flags: [] })))).toBe('Burntmeat');
    });

    test('stage 30 resumes the parrot leg at the cell without the Troll Stronghold rescue flag', () => {
        const step = decide(ready({
            stage: EADGAR_STAGE.NEEDS_PARROT, flags: [], tile: { x: 2833, z: 10082, level: 0 }
        }));
        expect(step).toMatchObject({ kind: 'buy', item: ER_ITEM.KNIFE.name });
    });

    test('stage 30 leaves the cell for a banked pineapple when the rescue flag is missing', () => {
        const step = decide(ready({
            stage: EADGAR_STAGE.NEEDS_PARROT, flags: [], tile: { x: 2833, z: 10082, level: 0 },
            food: 0,
            inv: [[{ id: 385, name: 'Shark' }, 7], [{ id: 464, name: 'Strange fruit' }, 1]],
            bank: [[ER_ITEM.KNIFE, 1], [ER_ITEM.PINEAPPLE, 1]]
        }));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: ER_ITEM.PINEAPPLE.id, qty: 1 }] });
    });
});

describe("Eadgar's Ruse decide — loadout", () => {
    test('reads the bank before deciding anything about supplies', () => {
        expect(decide(snap({ bankKnown: false })).kind).toBe('scanBank');
    });

    // Why: surface-bank distance is meaningless from the cave's z offset near 10,000.
    test('pins Falador West from above the stile and stays on nearest below it', () => {
        const bankOf = (tile: WorldTile): string => {
            const step = decide(snap({ bankKnown: false, tile }));
            if (step.kind !== 'scanBank') {
                return step.kind;
            }
            return step.bank ? `${step.bank.x},${step.bank.z},${step.bank.level}` : 'nearest';
        };
        expect(bankOf(CAVE)).toBe('2946,3369,0');
        expect(bankOf(STRONGHOLD)).toBe('2946,3369,0');
        expect(bankOf(ARDOUGNE)).toBe('nearest');
    });

    test('banks anything that is not part of the loadout', () => {
        const base = ready();
        base.inv.set('bones', 1);
        expect(decide(base).kind).toBe('deposit');
    });

    test('draws the coin float from the bank before walking anywhere', () => {
        const step = decide(snap({ food: 8, worn: [ER_ITEM.CLIMBING_BOOTS], bank: [[ER_ITEM.COINS, 5000]] }));
        expect(step.kind === 'withdraw' && step.items[0]?.name).toBe(ER_ITEM.COINS.name);
    });

    test('withdraws banked climbing boots rather than buying a second pair', () => {
        const step = decide(snap({
            food: 8,
            inv: [[ER_ITEM.COINS, 1000]],
            bank: [[ER_ITEM.CLIMBING_BOOTS, 1]]
        }));
        expect(step.kind === 'withdraw' && step.items[0]?.name).toBe(ER_ITEM.CLIMBING_BOOTS.name);
    });

    test('buys the boots from Tenzing when the bank has none', () => {
        const step = decide(snap({ food: 8, inv: [[ER_ITEM.COINS, 1000]] }));
        expect(customName(step)).toContain('Climbing boots from Tenzing');
    });

    test('wears the boots it is carrying', () => {
        const step = decide(snap({ food: 8, inv: [[ER_ITEM.COINS, 1000], [ER_ITEM.CLIMBING_BOOTS, 1]] }));
        expect(customName(step)).toBe(`wear ${ER_ITEM.CLIMBING_BOOTS.name}`);
    });

    // Why: past the stile a bank trip means climbing back down the secret way, so only a spent pack
    // or missing boots is worth the walk.
    test('does not walk back down the mountain for a top-up', () => {
        const step = decide(ready({ stage: EADGAR_STAGE.NEEDS_PARROT_BACK, tile: STRONGHOLD, food: 3 }));
        expect(customName(step)).toBe('fetch the parrot back from under the rack');
    });
});

describe("Eadgar's Ruse decide — the quest legs", () => {
    // Why: Sanfew's offer is gated on Troll Stronghold, and the journal reads notStarted either way,
    // so a queue that runs this quest early would otherwise walk to Taverley on every tick.
    test('stage 0 waits on Troll Stronghold, and asks Sanfew once it is complete', () => {
        Quests.status = () => 'inProgress';
        const blocked = decide(ready({ stage: EADGAR_STAGE.NOT_STARTED, journal: 'inProgress' }));
        expect(blocked.kind === 'wait' && blocked.reason).toContain('Troll Stronghold must be complete');

        Quests.status = () => 'complete';
        const step = decide(ready({ stage: EADGAR_STAGE.NOT_STARTED, journal: 'inProgress' }));
        expect(talkedTo(step)).toBe('Sanfew');
    });

    test('stage 10 walks to Eadgar and stage 15 to Burntmeat', () => {
        expect(talkedTo(decide(ready({ stage: EADGAR_STAGE.STARTED })))).toBe('Eadgar');
        expect(talkedTo(decide(ready({ stage: EADGAR_STAGE.SPOKE_EADGAR })))).toBe('Burntmeat');
        expect(talkedTo(decide(ready({ stage: EADGAR_STAGE.SPOKE_BURNTMEAT })))).toBe('Eadgar');
        expect(talkedTo(decide(ready({ stage: EADGAR_STAGE.SPOKE_BURNTMEAT_FIRST })))).toBe('Eadgar');
    });

    const partial = { id: 1893, name: '2/3 cake' };
    const slice = { id: 1895, name: 'Slice of cake' };

    function eatFrom(meals: EadgarItem[], maxHp: number) {
        const { foods } = resolveSustainPolicy(QuestFood.name, eadgar.sustain);
        return (hp: number) => {
            const pack = meals.map(({ name }, slot) => ({ name, slot, actions: () => ['Eat'] }));
            const meal = selectSustainConsumable(pack, foods, hp, maxHp);
            if (!meal) return 0;
            const { slot, name } = meal.item;
            if (name === 'Cake') meals[slot] = partial;
            else if (name === '2/3 cake') meals[slot] = slice;
            else meals.splice(slot, 1);
            return foodHealAmount(name);
        };
    }

    test('the first climb breaks healing ties by bite size and later trips still prefer trout to cake', () => {
        const bank: Stack[] = [[{ id: 333, name: 'Trout' }, 20], [{ id: 1891, name: 'Cake' }, 20]];
        const first = ready({ stage: EADGAR_STAGE.STARTED, food: 0, bank, bankFood: 8 });
        expect(decide(first)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 8 }] });
        const later = ready({ stage: EADGAR_STAGE.NEEDS_PARROT, food: 0, bank });
        expect(decide(later)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Trout', qty: 8 }] });
    });

    test('stage 15 reaches the Burntmeat step after using 56 HP of food on the climb', () => {
        Quests.status = () => 'complete';
        QuestFood.name = 'Trout';
        const trout = { id: 333, name: 'Trout' };
        const cake = { id: 1891, name: 'Cake' };
        const bank: Stack[] = [[ER_ITEM.COINS, 2101137], [trout, 919], [cake, 534], [{ id: 2309, name: 'Bread' }, 189]];
        const worn = [ER_ITEM.CLIMBING_BOOTS];
        const draw = decide(snap({ stage: EADGAR_STAGE.NOT_STARTED, bank, worn }));
        if (draw.kind !== 'withdraw') throw new Error(draw.kind);
        const meals = draw.items.filter(item => item.name !== 'Coins').flatMap(({ name, qty }) =>
            Array<EadgarItem>(qty).fill(bank.find(([item]) => item.name === name)![0]));
        const eat = eatFrom(meals, 46);
        const stocked = (stage: number) => ready({ stage, bank, food: 0, inv: meals.map((item): Stack => [item, 1]) });
        expect(talkedTo(decide(stocked(EADGAR_STAGE.NOT_STARTED)))).toBe('Sanfew');
        expect(talkedTo(decide(stocked(EADGAR_STAGE.STARTED)))).toBe('Eadgar');
        let healed = 0;
        while (healed < 56 && meals.length) {
            const bite = eat(39);
            expect(bite).toBeGreaterThan(0);
            healed += bite;
        }
        expect(healed).toBe(56);
        const step = customName(decide({ ...stocked(EADGAR_STAGE.SPOKE_EADGAR), tile: CAVE }));
        const hits = new Map([[28435, 4], [28437, 7], [28439, 1], [28441, 4], [28443, 7], [28444, 7],
            [28446, 2], [28448, 2], [28450, 5], [28457, 2], [28465, 5]]);
        let hp = 46;
        for (let tick = 28428; tick <= 28465 && hp > 0; tick++) {
            hp -= hits.get(tick) ?? 0;
            if (hp > 0 && tick % 3 === 0) hp += eat(hp);
        }
        expect({ step, survived: hp > 0 }).toEqual({ step: 'talk to Burntmeat', survived: true });
        expect(draw.items).toEqual([{ name: 'Coins', id: 995, qty: 1000 }, { name: 'Cake', qty: 8 }]);
    });

    test('stage 30 sources the parrot supplies from the reported Edgeville state', () => {
        const kit = (...inv: readonly Stack[]): QuestStep => decide(ready({
            stage: EADGAR_STAGE.NEEDS_PARROT, tile: { x: 3109, z: 3507, level: 0 },
            bank: [[{ id: 1359, name: 'Rune axe' }, 1]], inv
        }));

        const noFruit = kit();
        expect(noFruit.kind === 'buy' && noFruit.item).toBe(ER_ITEM.KNIFE.name);

        const withKnife = kit([ER_ITEM.KNIFE, 1]);
        expect(withKnife.kind === 'buy' && withKnife.item).toBe(ER_ITEM.PINEAPPLE.name);

        expect(customName(kit([ER_ITEM.KNIFE, 1], [ER_ITEM.PINEAPPLE, 1]))).toBe('dice the pineapple');

        const withChunks = kit([ER_ITEM.PINEAPPLE_CHUNKS, 1]);
        expect(withChunks.kind === 'buy' && withChunks.item).toBe(ER_ITEM.VODKA.name);

        expect(customName(kit([ER_ITEM.PINEAPPLE_CHUNKS, 1], [ER_ITEM.VODKA, 1]))).toContain('catch a parrot');
        expect(talkedTo(kit([ER_ITEM.DRUNK_PARROT, 1]))).toBe('Eadgar');
    });

    test('stage 30 can retry Eadgar after eight bites without a foodless walk back to Falador', () => {
        QuestFood.name = 'Bread';
        const bread = { id: 2309, name: 'Bread' };
        const cake = { id: 1891, name: 'Cake' };
        const stage = EADGAR_STAGE.NEEDS_PARROT;
        const bank: Stack[] = [[bread, 33], [cake, 728], [partial, 44], [slice, 40]];
        const draw = decide(ready({ stage, food: 0, inv: [[bread, 2]], bank }));
        if (draw.kind !== 'withdraw') throw new Error(draw.kind);
        const meals = [bread, bread, ...draw.items.flatMap(({ name, qty }) =>
            Array<EadgarItem>(qty).fill(bank.find(([item]) => item.name === name)![0]))];
        const eat = eatFrom(meals, 38);
        for (let bite = 0; bite < 8; bite++) expect(eat(32)).toBe(4);
        const retry = snap({
            stage, bank, tile: { x: 2870, z: 3685, level: 0 }, worn: [ER_ITEM.CLIMBING_BOOTS],
            inv: [[ER_ITEM.COINS, 994], [ER_ITEM.KNIFE, 1], [ER_ITEM.DRUNK_PARROT, 1], ...meals.map((item): Stack => [item, 1])]
        });
        const step = customName(decide(retry));
        const hits = new Map([[30424, 6], [30426, 6], [30429, 5], [30430, 7], [30431, 4], [30433, 8], [30438, 2]]);
        let hp = 38;
        for (let tick = 30424; tick <= 30438; tick++) {
            hp -= hits.get(tick) ?? 0;
            if (tick % 3 === 0) hp += eat(hp);
        }
        expect({ step, survived: hp > 0 }).toEqual({ step: 'talk to Eadgar', survived: true });
        expect(draw.items).toEqual([{ name: 'Cake', qty: 6 }]);
    });

    test('stage 30 keeps partially eaten cakes and tops up with stronger food first', () => {
        QuestFood.name = 'Bread';
        const pack = ready({
            stage: EADGAR_STAGE.NEEDS_PARROT, food: 0, bankFood: 12,
            inv: [[{ id: 1893, name: '2/3 cake' }, 1], [{ id: 1895, name: 'Slice of cake' }, 1]],
            bank: [[{ id: 1891, name: 'Cake' }, 728]]
        });
        expect(decide(pack)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 6 }] });
    });

    test.each(['in flight', 'settled'])('stage 30 dices the pineapple with the journal close %s', async close => {
        let fruit: EadgarItem = ER_ITEM.PINEAPPLE;
        const pack = (): Stack[] => [[ER_ITEM.COINS, 999], [ER_ITEM.KNIFE, 1], [{ id: 385, name: 'Shark' }, 8], [fruit, 1]];
        const next = () => decide(snap({
            stage: 30, tile: { x: 2493, z: 3488, level: 1 }, worn: [ER_ITEM.CLIMBING_BOOTS], inv: pack()
        }));
        let now = 0;
        let chat = -1;
        let useQueued = false;
        let closeQueued = close === 'in flight';
        const tick = () => {
            // Why: A PLAYER_INFO already in transit advances delayTicks before the server processes the close.
            if (now === 0 && closeQueued) {
                now += 60;
                return;
            }
            now += 600;
            if (useQueued) chat = 139;
            if (closeQueued) chat = -1;
            useQueued = closeQueued = false;
        };
        spyOn(performance, 'now').mockImplementation(() => now);
        spyOn(Execution, 'delayTicks').mockImplementation(async n => { for (let i = 0; i < n; i++) tick(); });
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        spyOn(reader, 'bankComId').mockReturnValue(-1);
        spyOn(reader, 'inventory').mockImplementation(() => pack().map(([item, count], slot) => ({ ...item, count, slot, comId: 3214, ops: [] })));
        spyOn(reader, 'modals').mockImplementation(() => ({ main: -1, side: -1, chat }));
        spyOn(reader, 'chatContinueComId').mockReturnValue(-1);
        spyOn(reader, 'chatOptions').mockImplementation(() => chat === 139 ? [
            { comId: 144, text: '\\n\\n\\n\\nSlice the pineapple.' },
            { comId: 145, text: '\\n\\n\\n\\nDice the pineapple.' }
        ] : []);
        spyOn(Input, 'useItemOnItem').mockImplementation((from, _slot, _com, to) => {
            useQueued = from === 946 && to === 2114;
            return useQueued;
        });
        spyOn(actions, 'ifButton').mockImplementation(id => {
            if (chat !== 139 || id !== 145) return false;
            chat = -1;
            fruit = ER_ITEM.PINEAPPLE_CHUNKS;
            return true;
        });

        const step = next();
        expect(customName(step)).toBe('dice the pineapple');
        const ok = await executeStep(step, [], () => {});
        expect(ok, 'dice after ' + now + ' ms').toBe(true);
        expect(next()).toMatchObject({ kind: 'buy', item: 'Vodka' });
    });

    // Why: the aviary refuses a second parrot while one is in the bank, so the banked one is the
    // only one this account will ever get.
    test('a banked parrot is withdrawn rather than caught again', () => {
        const step = decide(ready({
            stage: EADGAR_STAGE.NEEDS_PARROT,
            inv: [[ER_ITEM.AXE, 1]],
            bank: [[ER_ITEM.DRUNK_PARROT, 1]]
        }));
        expect(step.kind === 'withdraw' && step.items[0]?.id).toBe(ER_ITEM.DRUNK_PARROT.id);
    });

    test('stage 50 hides the parrot, and re-asks Eadgar when it is nowhere', () => {
        const withParrot = decide(ready({ stage: EADGAR_STAGE.EXPLAINED_PLAN, inv: [[ER_ITEM.DRUNK_PARROT, 1]] }));
        expect(customName(withParrot)).toBe('hide the parrot under the prison rack');

        const lost = decide(ready({ stage: EADGAR_STAGE.EXPLAINED_PLAN }));
        expect(talkedTo(lost)).toBe('Eadgar');
    });

    test('withdraws a banked axe for logs and keeps it through the next decision', () => {
        const axe = { id: 1359, name: 'Rune axe' };
        const stage = EADGAR_STAGE.HID_PARROT;
        expect(decide(ready({ stage, bank: [[axe, 1]] }))).toMatchObject({
            kind: 'withdraw', items: [{ ...axe, qty: 1 }]
        });
        expect(customName(decide(ready({ stage, inv: [[axe, 1]] })))).toBe('chop 1 logs');
        expect(customName(decide(ready({ stage, worn: [ER_ITEM.CLIMBING_BOOTS, axe] })))).toBe('chop 1 logs');
    });

    test('stage 60 gathers the whole scarecrow before it walks up the mountain', () => {
        const empty = decide(ready({ stage: EADGAR_STAGE.HID_PARROT, tile: ARDOUGNE }));
        expect(empty.kind === 'buy' && empty.item).toBe(ER_ITEM.AXE.name);

        const withAxe = decide(ready({
            stage: EADGAR_STAGE.HID_PARROT,
            tile: ARDOUGNE,
            inv: [[ER_ITEM.AXE, 1]]
        }));
        expect(customName(withAxe)).toBe('chop 1 logs');

        const withLogs = decide(ready({
            stage: EADGAR_STAGE.HID_PARROT,
            tile: ARDOUGNE,
            inv: [[ER_ITEM.LOGS, 1]]
        }));
        expect(customName(withLogs)).toContain('kill chickens');

        const withChickens = decide(ready({
            stage: EADGAR_STAGE.HID_PARROT,
            tile: ARDOUGNE,
            inv: [[ER_ITEM.LOGS, 1], [ER_ITEM.RAW_CHICKEN, 5]]
        }));
        expect(withChickens.kind === 'pickLoc' && withChickens.loc).toBe('Wheat');

        const stocked = decide(ready({
            stage: EADGAR_STAGE.HID_PARROT,
            inv: [[ER_ITEM.LOGS, 1], [ER_ITEM.RAW_CHICKEN, 5], [ER_ITEM.GRAIN, 10]]
        }));
        expect(talkedTo(stocked)).toBe('Eadgar');
    });

    test('stage 60 prefers a banked sheaf over a walk to the wheat field', () => {
        const step = decide(ready({
            stage: EADGAR_STAGE.HID_PARROT,
            inv: [[ER_ITEM.LOGS, 1], [ER_ITEM.RAW_CHICKEN, 5]],
            bank: [[ER_ITEM.GRAIN, 10]]
        }));
        expect(step.kind === 'withdraw' && step.items[0]?.name).toBe(ER_ITEM.GRAIN.name);
    });

    // Why: Tegid only parts with a robe while the quest sits at stage 70, so the journal's needs
    // list is what says whether the trip is still owed.
    test('stage 70 fetches only what the journal still lists', () => {
        const robeOnly = decide(ready({
            stage: EADGAR_STAGE.NEEDS_ITEMS,
            flags: [EADGAR_FLAG.EADGAR_FREED, EADGAR_FLAG.NEED_CLOTHES]
        }));
        expect(talkedTo(robeOnly)).toBe('Tegid');

        const grainOnly = decide(ready({
            stage: EADGAR_STAGE.NEEDS_ITEMS,
            flags: [EADGAR_FLAG.EADGAR_FREED, `${EADGAR_FLAG.NEED_GRAIN}:3`],
            tile: ARDOUGNE
        }));
        expect(grainOnly.kind === 'pickLoc' && grainOnly.loc).toBe('Wheat');

        const nothingLeft = decide(ready({ stage: EADGAR_STAGE.NEEDS_ITEMS }));
        expect(talkedTo(nothingLeft)).toBe('Eadgar');
    });

    async function expectProtectedReturn(pack: QuestSnapshot) {
        spyOn(Game, 'tile').mockReturnValue(CAVE);
        spyOn(Bank, 'isOpen').mockReturnValue(false);
        spyOn(reader, 'locs').mockReturnValue([]);
        spyOn(reader, 'npcs').mockReturnValue([{
            id: 1101, index: 1, name: 'Thrower Troll', distance: 8, tile: { x: 2890, z: 3660, level: 0 },
            level: 67, size: 1, anim: -1, ops: [], inCombat: true, health: 95, totalHealth: 95, faceEntity: -1
        }]);
        spyOn(Skills, 'level').mockReturnValue(40);
        spyOn(Prayer, 'max').mockReturnValue(40);
        spyOn(Prayer, 'points').mockReturnValue(40);
        let active: string | null = null;
        spyOn(Prayer, 'active').mockImplementation(name => active === name);
        spyOn(Prayer, 'set').mockImplementation(async (name, on) => {
            active = on ? name : null;
            return true;
        });
        const walk = spyOn(Traversal, 'walkResilient').mockImplementation(async destination => {
            expect(destination).toMatchObject(FALADOR);
            await Sustain.run();
            expect(active).toBe('protect from missiles');
            return true;
        });
        const host = Sustain.hook;
        const step = decide(pack);
        expect(step.kind).toBe('custom');
        expect(await executeStep(step, [], () => {})).toBe(true);
        expect(walk).toHaveBeenCalledTimes(1);
        expect(active).toBeNull();
        expect(Sustain.hook).toBe(host);
    }

    test('stage 70 uses Protect from Missiles on the walk back for food', async () => {
        const stage = EADGAR_STAGE.NEEDS_ITEMS;
        const flags = [EADGAR_FLAG.EADGAR_FREED, EADGAR_FLAG.NEED_CLOTHES];
        const pack = ready({ stage, flags, tile: CAVE, food: 0, bankFood: 20 });
        await expectProtectedReturn(pack);
        expect(decide({ ...pack, tile: FALADOR })).toMatchObject({
            kind: 'withdraw', items: [{ name: 'Lobster', qty: 8 }]
        });
        expect(talkedTo(decide(ready({ stage, flags, tile: FALADOR, food: 8, bankFood: 12 })))).toBe('Tegid');
    });

    test('stage 70 withdraws a banked robe rather than asking Tegid twice', () => {
        const step = decide(ready({
            stage: EADGAR_STAGE.NEEDS_ITEMS,
            flags: [EADGAR_FLAG.EADGAR_FREED, EADGAR_FLAG.NEED_CLOTHES],
            bank: [[ER_ITEM.DIRTY_ROBE, 1]]
        }));
        expect(step.kind === 'withdraw' && step.items[0]?.id).toBe(ER_ITEM.DIRTY_ROBE.id);
    });

    test('the stage 70 robe trip leaves food for the stage 80 return after 56 HP of healing', () => {
        QuestFood.name = 'Trout';
        const trout = { id: 333, name: 'Trout' };
        const cake = { id: 1891, name: 'Cake' };
        const bank: Stack[] = [[trout, 880], [cake, 534], [ER_ITEM.TINDERBOX, 1]];
        const robe = ready({
            stage: EADGAR_STAGE.NEEDS_ITEMS, flags: [EADGAR_FLAG.NEED_CLOTHES],
            inv: [[ER_ITEM.DIRTY_ROBE, 1]], food: 0, bank
        });
        const draw = decide(robe);
        if (draw.kind !== 'withdraw') throw new Error(draw.kind);
        const meals = draw.items.flatMap(({ name, qty }) =>
            Array<EadgarItem>(qty).fill(bank.find(([item]) => item.name === name)![0]));
        const pack = meals.map((item): Stack => [item, 1]);
        expect(talkedTo(decide(ready({
            stage: EADGAR_STAGE.NEEDS_ITEMS, flags: [EADGAR_FLAG.NEED_CLOTHES],
            inv: [[ER_ITEM.DIRTY_ROBE, 1], ...pack], food: 0, bank
        })))).toBe('Eadgar');
        const back = ready({ stage: EADGAR_STAGE.NEEDS_POTION, tile: CAVE, flags: [], inv: pack, food: 0, bank });
        expect(customName(decide(back))).toBe('return to Falador for supplies');

        const eat = eatFrom(meals, 51);
        let healed = 0;
        while (healed < 56 && meals.length) {
            const bite = eat(44);
            expect(bite).toBeGreaterThan(0);
            healed += bite;
        }
        expect(healed).toBe(56);
        const hits = new Map([[8346, 6], [8348, 4], [8351, 13], [8354, 7], [8355, 1],
            [8358, 3], [8362, 5], [8365, 3], [8369, 2]]);
        let hp = 44;
        for (let tick = 8345; tick <= 8369 && hp > 0; tick++) {
            hp -= hits.get(tick) ?? 0;
            if (tick % 3 === 0) hp += eat(hp);
        }
        expect(hp).toBeGreaterThan(0);
        expect(draw.items).toEqual([{ name: 'Cake', qty: 8 }]);
    });

    test('stage 80 uses Protect from Missiles on the walk back for a banked tinderbox', async () => {
        const shark = { id: 385, name: 'Shark' };
        const pack = snap({
            stage: EADGAR_STAGE.NEEDS_POTION, tile: CAVE, worn: [ER_ITEM.CLIMBING_BOOTS],
            inv: [[ER_ITEM.COINS, 994], [ER_ITEM.KNIFE, 1], [shark, 8]],
            bank: [[ER_ITEM.TINDERBOX, 2], [shark, 382]]
        });
        await expectProtectedReturn(pack);
        expect(decide({ ...pack, tile: FALADOR })).toMatchObject({
            kind: 'withdraw', items: [{ id: 590, name: 'Tinderbox', qty: 1 }]
        });
    });

    // Why: the thistle only grows on Trollheim and everything that processes it is bought at the
    // bottom, so an empty pack shops before it climbs.
    test('stage 80 buys the whole kit before it picks anything', () => {
        const fresh = decide(ready({ stage: EADGAR_STAGE.NEEDS_POTION, tile: CAVE }));
        expect(fresh.kind === 'buy' && fresh.item).toBe(ER_ITEM.TINDERBOX.name);

        const kitted = decide(ready({
            stage: EADGAR_STAGE.NEEDS_POTION,
            tile: CAVE,
            inv: [[ER_ITEM.TINDERBOX, 1], [ER_ITEM.LOGS, 1], [ER_ITEM.PESTLE, 1], [ER_ITEM.RANARR_VIAL, 1]]
        }));
        expect(customName(kitted)).toBe('pick a Troll Thistle');
    });

    test('stage 80 walks the thistle chain in order', () => {
        const picked = decide(ready({
            stage: EADGAR_STAGE.NEEDS_POTION,
            tile: CAVE,
            inv: [[ER_ITEM.THISTLE, 1], [ER_ITEM.TINDERBOX, 1], [ER_ITEM.LOGS, 1]]
        }));
        expect(customName(picked)).toBe('dry the thistle over a fire');

        const dried = decide(ready({
            stage: EADGAR_STAGE.NEEDS_POTION,
            tile: CAVE,
            inv: [[ER_ITEM.DRIED_THISTLE, 1], [ER_ITEM.PESTLE, 1]]
        }));
        expect(customName(dried)).toBe('grind the dried thistle');

        const ground = decide(ready({
            stage: EADGAR_STAGE.NEEDS_POTION,
            tile: CAVE,
            inv: [[ER_ITEM.GROUND_THISTLE, 1], [ER_ITEM.RANARR_VIAL, 1]]
        }));
        expect(customName(ground)).toBe('mix the troll truth potion');

        const brewed = decide(ready({ stage: EADGAR_STAGE.NEEDS_POTION, inv: [[ER_ITEM.TROLL_POTION, 1]] }));
        expect(talkedTo(brewed)).toBe('Eadgar');
    });

    test('stage 80 mixes the unfinished potion from a banked ranarr weed', () => {
        const needsHerb = decide(ready({
            stage: EADGAR_STAGE.NEEDS_POTION,
            inv: [[ER_ITEM.GROUND_THISTLE, 1]],
            bank: [[ER_ITEM.RANARR, 1]]
        }));
        expect(needsHerb.kind === 'withdraw' && needsHerb.items[0]?.id).toBe(ER_ITEM.RANARR.id);

        const needsVial = decide(ready({
            stage: EADGAR_STAGE.NEEDS_POTION,
            inv: [[ER_ITEM.GROUND_THISTLE, 1], [ER_ITEM.RANARR, 1]]
        }));
        expect(needsVial.kind === 'buy' && needsVial.item).toBe(ER_ITEM.VIAL_WATER.name);

        const canMix = decide(ready({
            stage: EADGAR_STAGE.NEEDS_POTION,
            inv: [[ER_ITEM.GROUND_THISTLE, 1], [ER_ITEM.RANARR, 1], [ER_ITEM.VIAL_WATER, 1]]
        }));
        expect(customName(canMix)).toBe('mix a ranarr potion (unf)');
    });

    test('stage 80 identifies one banked ranarr by id and continues to the water vial', async () => {
        const herb = { id: 207, name: 'Herb' };
        const kit: Stack[] = [[ER_ITEM.TINDERBOX, 1], [ER_ITEM.LOGS, 1], [ER_ITEM.PESTLE, 1]];
        const next = (item?: EadgarItem) => decide(ready({
            stage: EADGAR_STAGE.NEEDS_POTION,
            inv: item ? [...kit, [item, 1]] : kit,
            bank: [[{ id: 199, name: 'Herb' }, 26], [herb, item ? 28 : 29], [ER_ITEM.VIAL_WATER, 25]]
        }));
        expect(next()).toMatchObject({ kind: 'withdraw', items: [{ id: 207, qty: 1 }] });

        let carried: EadgarItem = herb;
        spyOn(reader, 'bankComId').mockReturnValue(-1);
        spyOn(reader, 'inventory').mockImplementation(() => [{ id: 199, name: 'Herb' }, carried].map((item, slot) =>
            ({ ...item, count: 1, slot, comId: 3214, ops: ['Identify'] })));
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        const identify = spyOn(Input, 'heldOp').mockImplementation((id, slot) => {
            if (id !== 207 || slot !== 1) return false;
            carried = ER_ITEM.RANARR;
            return true;
        });
        const step = next(carried);
        expect(step.kind).toBe('custom');
        expect(await executeStep(step, [], () => {})).toBe(true);
        expect(identify).toHaveBeenCalledTimes(1);
        expect(next(carried)).toMatchObject({ kind: 'withdraw', items: [{ id: 227, qty: 1 }] });
    });

    test.each([ER_ITEM.RANARR_VIAL, ER_ITEM.RANARR, { id: 207, name: 'Herb' }])(
        'stage 80 guards the return for %o and prefers prepared ranarr', async item => {
            const pack = ready({
                stage: EADGAR_STAGE.NEEDS_POTION, tile: CAVE,
                inv: [[ER_ITEM.GROUND_THISTLE, 1]],
                bank: [[{ id: 207, name: 'Herb' }, 28], [item, 1]]
            });
            await expectProtectedReturn(pack);
            expect(decide({ ...pack, tile: FALADOR })).toMatchObject({ kind: 'withdraw', items: [{ id: item.id, qty: 1 }] });
        }
    );

    test('stage 80 only keeps the unidentified ranarr through a deposit', () => {
        const step = decide(ready({
            stage: EADGAR_STAGE.NEEDS_POTION,
            inv: [[{ id: 199, name: 'Herb' }, 1], [{ id: 207, name: 'Herb' }, 1]]
        }));
        expect(step.kind).toBe('deposit');
        if (step.kind !== 'deposit') return;
        expect(step.keepIds).toContain(207);
        expect(step.keepIds).not.toContain(199);
        expect(step.keep).not.toContain('herb');
    });

    test('stage 80 ignores other unidentified herbs and unfinished potions', () => {
        const step = decide(ready({
            stage: EADGAR_STAGE.NEEDS_POTION,
            inv: [[ER_ITEM.GROUND_THISTLE, 1]],
            bank: [[{ id: 199, name: 'Herb' }, 26], [{ id: 91, name: 'Unfinished potion' }, 1]]
        }));
        expect(step).toMatchObject({ kind: 'wait', prepareItems: [{ item: 'Ranarr weed', count: 1 }] });
    });

    test('stage 80 requests one missing ranarr before climbing for the thistle', () => {
        const pack = snap({
            stage: EADGAR_STAGE.NEEDS_POTION, tile: { x: 3011, z: 3355, level: 0 }, worn: [ER_ITEM.CLIMBING_BOOTS],
            inv: [
                [ER_ITEM.COINS, 994], [{ id: 1359, name: 'Rune axe' }, 1], [ER_ITEM.KNIFE, 1],
                [ER_ITEM.TINDERBOX, 1], [{ id: 385, name: 'Shark' }, 8], [ER_ITEM.LOGS, 1], [ER_ITEM.PESTLE, 1]
            ],
            bank: [[ER_ITEM.VIAL_WATER, 24], [{ id: 217, name: 'Herb' }, 7], [{ id: 255, name: 'Harralander' }, 33]]
        });
        expect(decide(pack)).toMatchObject({ kind: 'wait', prepareItems: [{ item: 'Ranarr weed', count: 1 }] });
        expect(decide({ ...pack, bankIds: new Map(pack.bankIds).set(257, 1) }))
            .toMatchObject({ kind: 'withdraw', items: [{ id: 257, qty: 1 }] });
    });

    test('stage 80 guards the return before gathering a missing ranarr', async () => {
        const pack = ready({ stage: EADGAR_STAGE.NEEDS_POTION, tile: CAVE, inv: [[ER_ITEM.GROUND_THISTLE, 1]] });
        await expectProtectedReturn(pack);
        expect(decide({ ...pack, tile: FALADOR })).toMatchObject({ kind: 'wait', prepareItems: [{ item: 'Ranarr weed', count: 1 }] });
    });

    test('stages 85 to 87 run the parrot back through Eadgar to Burntmeat', () => {
        expect(customName(decide(ready({ stage: EADGAR_STAGE.NEEDS_PARROT_BACK }))))
            .toBe('fetch the parrot back from under the rack');
        expect(talkedTo(decide(ready({ stage: EADGAR_STAGE.GOT_PARROT_BACK })))).toBe('Eadgar');
        expect(talkedTo(decide(ready({ stage: EADGAR_STAGE.GOT_FAKE_MAN, inv: [[ER_ITEM.FAKE_MAN, 1]] }))))
            .toBe('Burntmeat');
    });

    test('stage 90 searches the drawers, then unlocks the door with what it found', () => {
        const noKey = decide(ready({ stage: EADGAR_STAGE.GOT_BURNT_MEAT, tile: STRONGHOLD }));
        expect(customName(noKey)).toContain('kitchen drawers');

        const withKey = decide(ready({
            stage: EADGAR_STAGE.GOT_BURNT_MEAT,
            tile: STRONGHOLD,
            inv: [[ER_ITEM.STOREROOM_KEY, 1]]
        }));
        expect(customName(withKey)).toBe('unlock the troll storeroom');
    });

    test('stage 100 takes the goutweed, then carries it to Sanfew', () => {
        const empty = decide(ready({ stage: EADGAR_STAGE.UNLOCKED_STOREROOM, tile: STRONGHOLD }));
        expect(customName(empty)).toContain('goutweed');

        const carrying = decide(ready({
            stage: EADGAR_STAGE.UNLOCKED_STOREROOM,
            tile: STRONGHOLD,
            inv: [[ER_ITEM.GOUTWEED, 1]]
        }));
        expect(talkedTo(carrying)).toBe('Sanfew');
    });

    // Why: decide() is pure, so a bot killed mid-quest re-derives its leg from the same snapshot.
    test('resumes from a half-full pack without repeating a finished leg', () => {
        const midScarecrow = ready({
            stage: EADGAR_STAGE.NEEDS_ITEMS,
            flags: [EADGAR_FLAG.EADGAR_FREED, `${EADGAR_FLAG.NEED_CHICKENS}:2`],
            tile: ARDOUGNE,
            inv: [[ER_ITEM.RAW_CHICKEN, 2], [ER_ITEM.GRAIN, 10]]
        });
        expect(talkedTo(decide(midScarecrow))).toBe('Eadgar');
    });
});

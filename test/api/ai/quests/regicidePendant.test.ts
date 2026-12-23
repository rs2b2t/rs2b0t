import { afterEach, describe, expect, spyOn, test } from 'bun:test';

import { reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { RG_ITEM } from '#/bot/api/ai/quests/defs/regicide/areas.js';
import { decide, regicide } from '#/bot/api/ai/quests/defs/regicide/index.js';
import { RG_FLAG, RG_STAGE } from '#/bot/api/ai/quests/defs/regicide/journal.js';
import { ARDOUGNE as ARDOUGNE_POCKET, planRoute, pocketAt } from '#/bot/api/ai/quests/defs/regicide/pockets.js';
import { ARROW_TARGET, FOOD_TARGET, ROPE_TARGET, WOOL_TARGET } from '#/bot/api/ai/quests/defs/regicide/supplies.js';
import { QuestEngine, type QuestHost } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { planRoomTrims } from '#/bot/api/ai/quests/engine/room.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { WalkOut } from '#/bot/api/ai/quests/exec/walkout.js';
import { Bank } from '#/bot/api/bank/Bank.js';
import { Banking } from '#/bot/api/bank/Banking.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Modals } from '#/bot/api/ui/widgets/Modals.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';

type Stack = [number, number];

const ARDOUGNE = { x: 2655, z: 3283, level: 0 };
const ELF_CAMP = { x: 2205, z: 3252, level: 0 };
const PASS = { x: 2450, z: 9716, level: 0 };
const PENDANT = RG_ITEM.PENDANT.id;
const PACK_SLOTS = 28;
/** Something the quest has no use for. */
const FEATHER_HAT = 1050;

const KIT: Stack[] = [
    [RG_ITEM.BALL_OF_WOOL.id, WOOL_TARGET],
    [RG_ITEM.PICKAXE.id, 1],
    [RG_ITEM.PESTLE.id, 1],
    [RG_ITEM.ROPE.id, ROPE_TARGET],
    [RG_ITEM.SHORTBOW.id, 1],
    [RG_ITEM.BRONZE_ARROW.id, ARROW_TARGET],
    [RG_ITEM.TINDERBOX.id, 1],
    [RG_ITEM.SPADE.id, 1],
    [RG_ITEM.SHARK.id, FOOD_TARGET]
];

const slotsOf = (id: number, count: number): number => count <= 0 ? 0 : id === RG_ITEM.BRONZE_ARROW.id ? 1 : count;
const slots = (pack: ReadonlyMap<number, number>): number => [...pack].reduce((sum, [id, count]) => sum + slotsOf(id, count), 0);
const holdings = (pack: ReadonlyMap<number, number>) =>
    new Map([...pack].map(([id, count]) => [id, { count, slots: slotsOf(id, count) }]));

/** The tracker stage, the pendant given: what the journal says while the pack, the bank or the worn items hold it. */
function snapshot(over: Partial<QuestSnapshot> & { carried?: Stack[]; banked?: Stack[]; flags?: string[] } = {}): QuestSnapshot {
    const { carried = KIT, banked = [], flags = [RG_FLAG.PENDANT], ...rest } = over;
    const invIds = new Map(carried);
    return {
        journal: 'inProgress',
        inv: new Map(),
        invIds,
        worn: new Set(['rune scimitar']),
        wornIds: new Set(),
        noProgress: 0,
        bankCoins: 0,
        bank: new Map(),
        bankIds: new Map(banked),
        bankKnown: true,
        freeSlots: PACK_SLOTS - slots(invIds),
        stage: RG_STAGE.SPOKEN_TRACKER,
        progress: { stage: RG_STAGE.SPOKEN_TRACKER, flags: new Set(flags) },
        tile: ARDOUGNE,
        ...rest
    } as QuestSnapshot;
}

const name = (step: QuestStep): string => step.kind === 'custom' ? step.name : step.kind;

/** Runs the bank steps `decide` asks for in Ardougne until it asks for anything else. */
function bankUntilReady(carried: Stack[], banked: Stack[]): { pack: Map<number, number>; steps: QuestStep[] } {
    const pack = new Map(carried);
    const bank = new Map(banked);
    const move = (from: Map<number, number>, to: Map<number, number>, id: number, count: number): void => {
        from.set(id, (from.get(id) ?? 0) - count);
        to.set(id, (to.get(id) ?? 0) + count);
    };
    const steps: QuestStep[] = [];
    while (steps.length < 30) {
        const held = [...pack].filter(([, count]) => count > 0);
        const step = decide(snapshot({ carried: held, banked: [...bank], freeSlots: PACK_SLOTS - slots(pack) }));
        steps.push(step);
        if (step.kind === 'deposit') {
            for (const [id, count] of held) if (!step.keepIds?.includes(id)) move(pack, bank, id, count);
        } else if (step.kind === 'withdraw') {
            const item = step.items[0];
            const short = slotsOf(item.id!, item.qty) - (PACK_SLOTS - slots(pack));
            for (const trim of planRoomTrims(holdings(pack), short, step.room ?? {})) move(pack, bank, trim.id, trim.held - trim.keep);
            if (slots(pack) + slotsOf(item.id!, item.qty) <= PACK_SLOTS) move(bank, pack, item.id!, item.qty);
        } else {
            break;
        }
    }
    return { pack, steps };
}

const restores: (() => void)[] = [];
afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

describe('the crystal pendant left in the bank', () => {
    test('on the mainland it is drawn before the kit and the walk in', () => {
        const banked: Stack[] = [...KIT, [PENDANT, 1]];
        expect(decide(snapshot({ banked }))).toMatchObject({ kind: 'withdraw', items: [{ id: PENDANT, qty: 1 }] });
        expect(decide(snapshot({ banked, carried: [] }))).toMatchObject({ kind: 'withdraw', items: [{ id: PENDANT, qty: 1 }] });
    });

    test('an unread bank is read before the walk in, though the kit is complete', () => {
        expect(decide(snapshot({ bankKnown: false })).kind).toBe('scanBank');
        expect(name(decide(snapshot({ bankKnown: false, carried: [...KIT, [PENDANT, 1]] })))).toContain('Underground Pass');
        expect(name(decide(snapshot({ bankKnown: false, wornIds: new Set([PENDANT]) })))).toContain('Underground Pass');
        expect(name(decide(snapshot({ bankKnown: false, flags: [] })))).toContain('Underground Pass');
    });

    const spare = PACK_SLOTS - slots(new Map(KIT));
    test.each([
        ['things the quest has no use for', [...KIT, [FEATHER_HAT, spare]] as Stack[]],
        ['spare food', [...KIT.slice(0, -1), [RG_ITEM.SHARK.id, FOOD_TARGET + spare]] as Stack[]]
    ])('a pack full of %s makes the slot, draws it once and keeps it', (_what, carried) => {
        expect(slots(new Map(carried))).toBe(PACK_SLOTS);
        const { pack, steps } = bankUntilReady(carried, [[PENDANT, 1]]);
        expect(steps.filter(step => step.kind === 'withdraw' && step.items[0].id === PENDANT)).toHaveLength(1);
        expect(['scanBank', 'withdraw', 'deposit']).not.toContain(steps.at(-1)!.kind);
        expect(pack.get(PENDANT)).toBe(1);
        for (const [id, count] of KIT) expect(pack.get(id)).toBeGreaterThanOrEqual(count);
    });

    test('in the forest the tracker is not asked while the bank may hold it', () => {
        expect(planRoute(pocketAt(ELF_CAMP)!, ARDOUGNE_POCKET, RG_STAGE.SPOKEN_TRACKER)).toBeNull();
        expect(decide(snapshot({ tile: ELF_CAMP, bankKnown: false })).kind).toBe('scanBank');
        expect(decide(snapshot({ tile: ELF_CAMP, banked: [[PENDANT, 1]] })).kind).toBe('withdraw');
        expect(name(decide(snapshot({ tile: ELF_CAMP })))).toContain('tracker');
        expect(name(decide(snapshot({ tile: ELF_CAMP, bankKnown: false, carried: [...KIT, [PENDANT, 1]] })))).toContain('tracker');
        expect(name(decide(snapshot({ tile: ELF_CAMP, bankKnown: false, wornIds: new Set([PENDANT]) })))).toContain('tracker');
        expect(name(decide(snapshot({ tile: PASS, bankKnown: false })))).toContain('Underground Pass');
    });
});

function forestEngine(teleports: boolean) {
    const state = { tile: { ...ELF_CAMP } as WorldTile, sent: 0, bankWalks: [] as WorldTile[] };
    const host: QuestHost = {
        log: () => {}, verbose: () => false, foodItem: () => null,
        pickedIds: () => new Set(['regicide']),
        skipPending: () => false, consumeSkip: () => false, consumeDeath: () => false,
        noteState: () => {},
        finish: () => {}
    };
    const pack = KIT.flatMap(([id, count]) => slotsOf(id, count) === 1 ? [{ id, name: `obj ${id}`, count }]
        : Array.from({ length: count }, () => ({ id, name: `obj ${id}`, count: 1 })));
    const { readProgress } = regicide;
    restores.push(() => { regicide.readProgress = readProgress; });
    regicide.readProgress = async () => ({ stage: RG_STAGE.SPOKEN_TRACKER, flags: new Set([RG_FLAG.PENDANT]) });
    const spies = [
        spyOn(Game, 'tile').mockImplementation(() => state.tile as never),
        spyOn(Game, 'inCombat').mockReturnValue(false),
        spyOn(EventSignal, 'pending').mockReturnValue(false),
        spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 }),
        spyOn(Bank, 'isOpen').mockReturnValue(false),
        spyOn(Bank, 'items').mockReturnValue([]),
        spyOn(Banking, 'open').mockImplementation(async () => { state.bankWalks.push({ ...state.tile }); return false; }),
        spyOn(Modals, 'close').mockResolvedValue(true),
        spyOn(Modals, 'closeIfOpen').mockResolvedValue(undefined),
        spyOn(GameMessages, 'recent').mockReturnValue([]),
        spyOn(Equipment, 'items').mockReturnValue([{ id: 1333, name: 'Rune scimitar', count: 1 }] as never),
        spyOn(Inventory, 'items').mockReturnValue(pack as never),
        spyOn(Inventory, 'used').mockReturnValue(pack.length),
        spyOn(Inventory, 'free').mockReturnValue(PACK_SLOTS - pack.length),
        spyOn(Skills, 'level').mockReturnValue(99),
        spyOn(Skills, 'effective').mockReturnValue(99),
        spyOn(Skills, 'hpFraction').mockReturnValue(1),
        spyOn(Skills, 'xp').mockReturnValue(0),
        spyOn(Quests, 'status').mockImplementation(quest => quest === regicide.record.name ? 'inProgress' : 'complete'),
        spyOn(Quests, 'points').mockReturnValue(100),
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined),
        spyOn(Execution, 'delayUntil').mockResolvedValue(true),
        spyOn(Traversal, 'walkResilient').mockResolvedValue(false),
        spyOn(WalkOut, 'bankRoute').mockImplementation(async from => from.x === ELF_CAMP.x ? 'stranded' : 'routable'),
        spyOn(WalkOut, 'teleportOut').mockImplementation(async () => {
            state.sent++;
            if (teleports) state.tile = { ...ARDOUGNE };
            return teleports;
        })
    ];
    restores.push(...spies.map(spy => () => spy.mockRestore()));
    const engine = new QuestEngine(host);
    for (const set of ['provisioned', 'deposited', 'freshened'] as const) engine[set].add('regicide');
    return { engine, state };
}

describe('leaving the forest for the pendant', () => {
    test('a teleport the pack pays for takes the account out, and the bank is read from outside', async () => {
        const { engine, state } = forestEngine(true);
        await engine.execute();
        expect(state.sent).toBe(1);
        expect(state.tile).toEqual(ARDOUGNE);
        expect(engine['parked'].size).toBe(0);
        await engine.execute();
        expect(state.bankWalks).toEqual([ELF_CAMP, ARDOUGNE]);
    });

    test('with no teleport the quest parks and says where it is stranded', async () => {
        const { engine, state } = forestEngine(false);
        await engine.execute();
        expect(state.sent).toBeGreaterThan(0);
        expect(engine['parked'].has('regicide')).toBe(true);
        expect(engine['parkedReasons'].get('regicide')?.join(' ')).toContain('stranded at (2205,3252)');
    });
});

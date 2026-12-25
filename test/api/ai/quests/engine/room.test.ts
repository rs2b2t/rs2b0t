import { describe, expect, test } from 'bun:test';
import {
    ROOM_FOOD_FLOOR, RoomNotes, describeTrims, packHolders, planRoomTrims, roomDepositFrees, shedAllBut, withdrawSlots,
    type Holding, type RoomKeep
} from '#/bot/api/ai/quests/engine/room.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';

const COINS = 995;
const SHARK = 385;
const SWORDFISH = 373;
const GOLD_BAR = 2357;
const AIR_RUNE = 556;
const BERRIES = 247;
const FOODS = [385, 373, 379, 365, 361, 329, 333, 2309, 1891, 1893, 1895];

// Why: a Watch Tower pack at stage 9 had 28 of 28 slots, every one on the quest's keep list, when its potion kit wanted 2 more.
function watchTowerPack(): Map<number, Holding> {
    return new Map<number, Holding>([
        [594, { count: 1, slots: 1 }], [GOLD_BAR, { count: 9, slots: 9 }], [2376, { count: 1, slots: 1 }],
        [AIR_RUNE, { count: 95, slots: 1 }], [554, { count: 20, slots: 1 }], [199, { count: 1, slots: 1 }],
        [563, { count: 14, slots: 1 }], [COINS, { count: 2000, slots: 1 }], [555, { count: 9, slots: 1 }],
        [SHARK, { count: 10, slots: 10 }], [BERRIES, { count: 1, slots: 1 }]
    ]);
}
const watchTowerRoom: RoomKeep = { caps: [{ id: GOLD_BAR, qty: 1 }], foods: FOODS };

describe('planRoomTrims', () => {
    test('banks the gold bars past the one the quest uses and leaves the sharks', () => {
        const pack = watchTowerPack();
        expect([...pack.values()].reduce((sum, held) => sum + held.slots, 0)).toBe(28);
        const kit = [{ id: 227, qty: 1 }, { id: 233, qty: 1 }];
        const short = withdrawSlots(kit, new Map());
        expect(short).toBe(2);
        const trims = planRoomTrims(pack, short, watchTowerRoom, new Map([[227, 1], [233, 1]]));
        expect(trims).toEqual([{ id: GOLD_BAR, name: '', held: 9, keep: 1, freed: 8 }]);
        expect(describeTrims(trims)).toContain('8 obj 2357 (keeping 1)');
    });

    test('takes food only as far as the kit needs, never below the floor, worst first', () => {
        const pack = watchTowerPack();
        pack.set(GOLD_BAR, { count: 1, slots: 1 });
        expect(planRoomTrims(pack, 3, watchTowerRoom)).toEqual([{ id: SHARK, name: '', held: 10, keep: 7, freed: 3 }]);
        expect(planRoomTrims(pack, 20, watchTowerRoom).map(trim => trim.keep)).toEqual([ROOM_FOOD_FLOOR]);

        pack.set(SWORDFISH, { count: 2, slots: 2 });
        expect(planRoomTrims(pack, 3, watchTowerRoom).map(trim => [trim.id, trim.keep])).toEqual([[SWORDFISH, 0], [SHARK, 9]]);

        const kitSharks = watchTowerPack();
        kitSharks.set(GOLD_BAR, { count: 1, slots: 1 });
        expect(planRoomTrims(kitSharks, 3, watchTowerRoom, new Map([[SHARK, 10]]))).toEqual([]);
    });

    test('leaves uncapped items alone and frees a capped stack only whole', () => {
        const pack = new Map<number, Holding>([[BERRIES, { count: 5, slots: 5 }], [AIR_RUNE, { count: 95, slots: 1 }]]);
        expect(planRoomTrims(pack, 4, { caps: [{ id: AIR_RUNE, qty: 10 }] })).toEqual([]);
        expect(planRoomTrims(pack, 1, { caps: [{ id: AIR_RUNE, qty: 0 }] }))
            .toEqual([{ id: AIR_RUNE, name: '', held: 95, keep: 0, freed: 1 }]);
        expect(planRoomTrims(pack, 0, watchTowerRoom)).toEqual([]);
        const bars = new Map<number, Holding>([[GOLD_BAR, { count: 9, slots: 9 }]]);
        expect(planRoomTrims(bars, 2, { caps: [{ id: GOLD_BAR, qty: 1 }] }, new Map([[GOLD_BAR, 2]])).map(trim => trim.keep)).toEqual([2]);
    });
});

test('withdrawSlots counts a stack once, and not at all when it is already held', () => {
    const items = [{ id: 554, qty: 50, stackable: true }, { id: SHARK, qty: 3 }, { id: COINS, qty: 100 }];
    expect(withdrawSlots(items, new Map())).toBe(5);
    expect(withdrawSlots(items, new Map([[554, 1], [COINS, 5]]))).toBe(3);
});

const packSnap = (pack: Record<number, number>, stackable: (id: number) => boolean = id => id === COINS): QuestSnapshot => {
    const invIds = new Map(Object.entries(pack).map(([id, count]) => [Number(id), count]));
    const used = [...invIds].reduce((sum, [id, count]) => sum + (stackable(id) ? 1 : count), 0);
    return { journal: 'inProgress', inv: new Map(), invIds, worn: new Set(), noProgress: 0, bankCoins: 0, freeSlots: 28 - used };
};
const keepAll = (snap: QuestSnapshot): number[] => [...snap.invIds?.keys() ?? []];
const zero = (...ids: number[]) => ids.map(id => ({ id, qty: 0 }));

describe('roomDepositFrees', () => {
    test('a Doric pack frees the copper past the count and the spare pickaxe', () => {
        const snap = packSnap({ 436: 20, 440: 2, 1265: 1, 1267: 1, [COINS]: 1 });
        expect(snap.freeSlots).toBe(3);
        const caps = [{ id: 434, qty: 6 }, { id: 436, qty: 4 }, { id: 440, qty: 2 }, ...zero(1265)];
        expect(roomDepositFrees(snap, keepAll(snap), { caps })).toBe(17);
    });

    test('a Biohazard errand frees the spent key and gown and the sharks above the floor', () => {
        const stackable = (id: number): boolean => id === COINS || (id >= 554 && id <= 566);
        const snap = packSnap({ [COINS]: 300, 418: 1, 419: 1, 423: 1, 430: 1, [SHARK]: 19 }, stackable);
        expect(snap.freeSlots).toBe(4);
        expect(roomDepositFrees(snap, keepAll(snap), { caps: zero(423, 430), foods: FOODS }, stackable)).toBe(16);
    });

    test('a Prince Ali tour frees its spent pickaxes and shears, and nothing from a pack of needed items', () => {
        const tour = packSnap({ [COINS]: 300, 333: 5, 2349: 1, 590: 1, 954: 2, 1917: 3, 1937: 2, 1933: 1, 1951: 1, 1013: 1,
            1735: 1, 1759: 3, 1267: 1, 1271: 1, 434: 1, 1957: 1 });
        expect(tour.freeSlots).toBe(2);
        expect(roomDepositFrees(tour, keepAll(tour), { caps: zero(1267, 1271, 1735), foods: FOODS })).toBe(3);

        const needed = { [COINS]: 300, 2349: 1, 1511: 1, 590: 1, 954: 2, 1917: 3, 1937: 2, 1933: 1, 1951: 1, 1013: 1, 1759: 3, 434: 1, 1957: 2 };
        const atFloor = packSnap({ ...needed, [SHARK]: 5 });
        expect(roomDepositFrees(atFloor, keepAll(atFloor), { foods: FOODS })).toBe(0);
        const overFloor = packSnap({ ...needed, [SHARK]: 6 });
        expect(roomDepositFrees(overFloor, keepAll(overFloor), { foods: FOODS })).toBe(1);
    });

    test('counts unread slots as freed and never the bloated toad', () => {
        expect(roomDepositFrees({ invIds: new Map([[COINS, 1]]), freeSlots: 20 }, [COINS])).toBe(7);
        expect(roomDepositFrees(packSnap({ 2875: 1 }), [])).toBe(0);
    });
});

test('shedAllBut caps every held alternate but the one in use', () => {
    const snap = packSnap({ 1265: 1, 1267: 1 });
    expect(shedAllBut(snap, [1265, 1267, 1269, 1271], 1267)).toEqual([{ id: 1265, qty: 0 }]);
    expect(shedAllBut(snap, [1265, 1267], 1267, [{ id: 1265, qty: 0 }])).toEqual([{ id: 1265, qty: 0 }]);
});

test('packHolders names the most copies first', () => {
    expect(packHolders(new Map([['Shark', 14], ['Coins', 738], ['Rope', 2]]))).toBe('738 Coins, 14 Shark, 2 Rope');
    expect(packHolders(new Map())).toBe('nothing read');
});

describe('RoomNotes', () => {
    const step: Extract<QuestStep, { kind: 'deposit' }> = { kind: 'deposit', keep: [], room: 5, reason: 'room in the pack' };
    const pack = new Map([[COINS, 300], [333, 5], [1957, 1]]);
    const names = new Map([['Coins', 300], ['Trout', 5], ['Onion', 1]]);

    test('refuses the same deposit over the same pack once it left the pack short', () => {
        const notes = new RoomNotes();
        expect(notes.repeat(step, pack)).toBeNull();
        expect(notes.note(step, 2, pack, names)).toContain('2 free slots of the 5 it is for, the pack held by 300 Coins');
        expect(notes.repeat(step, pack)).toContain('asked again over the same pack');
        expect(notes.repeat({ ...step, reason: 'room for the wool' }, pack)).toBeNull();
        expect(notes.repeat(step, new Map([[COINS, 300], [333, 5]]))).toBeNull();
    });

    test('forgets the shortfall once a deposit makes its room', () => {
        const notes = new RoomNotes();
        notes.note(step, 2, pack, names);
        expect(notes.note(step, 5, pack, names)).toBeNull();
        expect(notes.repeat(step, pack)).toBeNull();
    });

    test('lets a deposit the bank cut short be tried once more over the same pack', () => {
        const notes = new RoomNotes();
        expect(notes.note(step, 2, pack, names, false)).toBeNull();
        expect(notes.repeat(step, pack)).toBeNull();
        const other = new Map([[COINS, 300], [333, 5]]);
        expect(notes.note(step, 2, other, names, false)).toBeNull();
        expect(notes.repeat(step, other)).toBeNull();
        expect(notes.note(step, 2, other, names, false)).toContain('2 free slots of the 5 it is for');
        expect(notes.repeat(step, other)).toContain('the bank did not take the rest');
        expect(notes.repeat(step, pack)).toBeNull();
    });

    test('a park forgets what the bank cut short, not what a finished deposit left', () => {
        const notes = new RoomNotes();
        notes.note(step, 2, pack, names, false);
        notes.note(step, 2, pack, names, false);
        notes.forgetCutShort();
        expect(notes.repeat(step, pack)).toBeNull();
        expect(notes.note(step, 2, pack, names, false)).toBeNull();
        notes.note(step, 2, pack, names);
        notes.forgetCutShort();
        expect(notes.repeat(step, pack)).toContain('nothing it keeps may be banked');
    });

    test('forgets a refusal once a deposit makes its room', () => {
        const notes = new RoomNotes();
        notes.note(step, 2, pack, names, false);
        notes.note(step, 5, pack, names);
        expect(notes.note(step, 2, pack, names, false)).toBeNull();
        expect(notes.repeat(step, pack)).toBeNull();
    });
});

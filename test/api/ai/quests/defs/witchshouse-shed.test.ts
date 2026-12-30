import { expect, test } from 'bun:test';
import { reader, type InvItemSnapshot, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { takeBall } from '#/bot/api/ai/quests/defs/witchshouse/garden.js';
import { decide } from '#/bot/api/ai/quests/defs/witchshouse/index.js';
import { FOUNTAIN_STAND } from '#/bot/api/ai/quests/defs/witchshouse/patrol.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Autocast } from '#/bot/api/magic/Autocast.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Input } from '#/bot/input/Input.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

type Loadout = { cakes: number; shrimps: number } | { trout: number; filler?: number };

function stubPack(pack: InvItemSnapshot[]) {
    let eating = -1;
    return [
        stubProps(reader, { inventory: () => pack, inventorySize: () => 28 }),
        stubProps(Input, {
            heldOp: (id, slot, _, op) => {
                eating = pack.findIndex(item => item.slot === slot && item.id === id && item.ops[op - 1] === 'Eat');
                return eating >= 0;
            }
        }),
        stubProps(Execution, { delayUntil: async check => check(), delayUntilTicks: async check => {
            if (eating >= 0) pack.splice(eating, 1);
            eating = -1;
            return check();
        } })
    ];
}

function freeSlot(pack: InvItemSnapshot[]) {
    return Array.from({ length: 28 }, (_, i) => i).find(i => !pack.some(item => item.slot === i));
}

async function leaveFountain(loadout: Loadout) {
    const tile = { x: 2910, z: 3469, level: 0 };
    const pack: InvItemSnapshot[] = [];
    function add(id: number, name: string, count = 1, ops: string[] = []) {
        pack.push({ id, name, slot: pack.length, count, ops, comId: 3214 });
    }
    const helmWorn = 'cakes' in loadout;
    if (helmWorn) {
        add(562, 'Chaos rune', 2);
        add(557, 'Earth rune', 10);
        add(561, 'Nature rune', 3);
        add(995, 'Coins', 1000);
        for (let i = 0; i < loadout.cakes; i++) add(1891, 'Cake', 1, ['Eat']);
        for (let i = 0; i < loadout.shrimps; i++) add(315, 'Shrimps', 1, ['Eat']);
    } else {
        add(565, 'Blood rune');
        add(557, 'Earth rune', 15);
        add(561, 'Nature rune', 4);
        add(995, 'Coins', 910);
        add(1161, 'Adamant full helm');
        for (let i = 0; i < 12; i++) add(379, 'Lobster', 1, ['Eat']);
        for (let i = 0; i < loadout.trout; i++) add(333, 'Trout', 1, ['Eat']);
        for (let i = 0; i < (loadout.filler ?? 0); i++) add(1511, 'Logs');
    }
    add(556, 'Air rune', 300);
    add(554, 'Fire rune', 4);
    add(2408, 'Diary');
    add(2411, 'Key');
    add(1329, 'Mithril scimitar');
    add(558, 'Mind rune', 150);
    add(2409, 'Door key');
    const worn = [
        ...(helmWorn ? [{ id: 1161, name: 'Adamant full helm', slot: 0 }] : []),
        { id: 1387, name: 'Staff of fire', slot: 3 },
        { id: 1121, name: 'Mithril platebody', slot: 4 },
        { id: 1073, name: 'Adamant platelegs', slot: 7 },
        { id: 1059, name: 'Leather gloves', slot: 9 }
    ].map(item => ({ ...item, count: 1, ops: ['Remove'], comId: 1688 }));
    const walks: WorldTile[] = [];
    const log: string[] = [];
    const restore = [
        ...stubPack(pack),
        stubProps(reader, { equipment: () => worn, serverTile: () => tile }),
        stubProps(Game, { tile: () => tile, setAutoRetaliate: () => true, autoRetaliateOn: () => false }),
        stubProps(Autocast, { armed: () => false }),
        stubProps(Skills, { effective: () => 50 }),
        stubProps(Input, {
            invButton: (id, slot) => {
                const index = worn.findIndex(item => item.slot === slot && item.id === id);
                const free = freeSlot(pack);
                if (index < 0 || free === undefined) return false;
                pack.push({ ...worn.splice(index, 1)[0], slot: free, comId: 3214, ops: ['Wear'] });
                return true;
            }
        }),
        stubProps(DirectNavigator, { walkTo: async dest => { walks.push(dest); return false; } })
    ];
    try {
        const step = decide({ stage: 3, journal: 'inProgress', tile, noProgress: 0, bankKnown: true, bankCoins: 2169089,
            inv: new Map(pack.map(item => [item.name!.toLowerCase(), Inventory.count(item.id)])),
            invIds: new Map(pack.map(item => [item.id, Inventory.count(item.id)])),
            worn: new Set(worn.map(item => item.name.toLowerCase())), magic: 50, freeSlots: Inventory.free() });
        if (step.kind !== 'custom') throw new Error(step.kind);
        await step.run(line => log.push(line));
        return { walks, log, worn: worn.map(item => item.id), trout: Inventory.count(333),
            cakes: Inventory.count(1891), shrimps: Inventory.count(315),
            lobsters: Inventory.count(379), key: Inventory.count(2411), doorKey: Inventory.count(2409) };
    } finally {
        restore.reverse().forEach(undo => undo());
    }
}

test('surplus shrimps make room for the helm, body and legs without touching the cakes', async () => {
    expect(await leaveFountain({ cakes: 12, shrimps: 5 })).toMatchObject({
        walks: [FOUNTAIN_STAND], log: [], worn: [1387, 1059], shrimps: 2, cakes: 12, key: 1, doorKey: 1
    });
});

test('a bite of a whole cake cannot free an armour slot', async () => {
    expect(await leaveFountain({ cakes: 17, shrimps: 0 })).toMatchObject({ walks: [], cakes: 17, key: 1 });
});

test('a full pack at the fountain makes room for both armour pieces before walking to the shed', async () => {
    expect(await leaveFountain({ trout: 4 })).toMatchObject({
        walks: [FOUNTAIN_STAND], log: [], worn: [1387, 1059], trout: 2, lobsters: 12, key: 1, doorKey: 1
    });
});

test('open slots count toward armour space', async () => {
    expect(await leaveFountain({ trout: 3 })).toMatchObject({ walks: [FOUNTAIN_STAND], trout: 2, lobsters: 12 });
});

test('a full pack without surplus food keeps the fight reserve and the key', async () => {
    expect(await leaveFountain({ trout: 0, filler: 4 })).toMatchObject({ walks: [], lobsters: 12, key: 1 });
});

test.each([3, 2])('stage 6 takes the ball with %i trout, eating one only if the pack is full', async trout => {
    const tile = { x: 2935, z: 3461, level: 0 };
    const ball = { id: 2407, name: 'Ball', count: 1, tile, distance: 0, ops: [null, null, 'Take'] };
    const pack: InvItemSnapshot[] = [
        [554, 56], [558, 95], [562, 3], [1123, 1], [1073, 1], [557, 190], [2408, 1],
        [995, 936], [2411, 1], [556, 95], [2409, 1], [1157, 1], [1329, 1]
    ].map(([id, count], slot) => ({ id, count, slot, name: null, ops: [], comId: 3214 }));
    for (let i = 0; i < 12 + trout; i++) {
        const food = i < 12 ? { id: 379, name: 'Lobster' } : { id: 333, name: 'Trout' };
        pack.push({ ...food, count: 1, slot: pack.length, ops: ['Eat'], comId: 3214 });
    }
    const restore = [
        ...stubPack(pack),
        stubProps(reader, { groundItems: () => [ball], toLocal: () => ({ lx: 47, lz: 53 }) }),
        stubProps(Game, { tile: () => tile }),
        stubProps(Traversal, { walkResilient: async () => true }),
        stubProps(Input, {
            takeObj: (_x, _z, id, op) => {
                if (id !== ball.id || ball.ops[op - 1] !== 'Take') return false;
                const slot = freeSlot(pack);
                if (slot !== undefined) pack.push({ ...ball, slot, comId: 3214 });
                return true;
            }
        })
    ];
    try {
        expect(await takeBall(() => {})).toBe(true);
        expect(Inventory.count(2407)).toBe(1);
        expect(Inventory.count(333)).toBe(2);
        expect(Inventory.count(379)).toBe(12);
        expect(Inventory.count(2411)).toBe(1);
        expect(Inventory.count(2409)).toBe(1);
    } finally {
        restore.reverse().forEach(undo => undo());
    }
});

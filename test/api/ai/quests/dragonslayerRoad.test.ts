import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { actions, reader, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { DS_ID } from '#/bot/api/ai/quests/defs/dragonslayer/areas.js';
import { DEMON_BY_HAND_FROM, DEMON_CLOSET, demonRunes, strikeDemon, strikesDemon, strikesFreely } from '#/bot/api/ai/quests/defs/dragonslayer/demon.js';
import { decide, dragonslayer } from '#/bot/api/ai/quests/defs/dragonslayer/index.js';
import { DRAGON_STAGE } from '#/bot/api/ai/quests/defs/dragonslayer/journal.js';
import { MazeRun } from '#/bot/api/ai/quests/defs/dragonslayer/maze.js';
import { PLACES, PLACE_AT, nearestPlace, roadLeg, roadLength, shortestRoad, type ErrandRoad } from '#/bot/api/ai/quests/defs/dragonslayer/road.js';
import { RUNE, unarmoured } from '#/bot/api/ai/quests/defs/dragonslayer/runes.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { WalkOut } from '#/bot/api/ai/quests/exec/walkout.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { GroundItems, type GroundItem } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Npcs, type Npc } from '#/bot/api/npcs/Npcs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { stubProps } from '../../../lib/stubSingletons.js';

type Counts = [number, number][];
const OZIACH = { x: 3069, z: 3517, level: 0 };

function snap(over: Partial<QuestSnapshot> & { held?: Counts; banked?: Counts; flags?: string[]; coins?: number } = {}): QuestSnapshot {
    const { held = [], banked = [], flags = [], coins = 0, ...rest } = over;
    return {
        journal: 'inProgress',
        inv: new Map([['coins', coins], ['lobster', 8]]),
        invIds: new Map([[DS_ID.MAZE_KEY, 1], ...held] as Counts),
        worn: new Set(),
        wornIds: new Set(),
        noProgress: 0,
        freeSlots: 20,
        bankCoins: 0,
        bank: new Map(),
        bankIds: new Map(banked),
        bankKnown: true,
        progress: { stage: DRAGON_STAGE.SPOKEN_OZIACH, flags: new Set(flags) },
        tile: OZIACH,
        ...rest
    } as QuestSnapshot;
}

const says = (step: QuestStep): string => (step.kind === 'custom' ? step.name : step.kind === 'talk' ? step.stop.npc : step.kind);
const undo = (restore: (() => void)[]): void => restore.reverse().forEach(fn => fn());
const log = (): void => {};
const MAZE = "Melzar's Maze";
const PAY = 'buy the map piece from Wormbrain';
const GRAB = 'take the map piece from Wormbrain with Telekinetic Grab';

describe('the road between the errands', () => {
    const errands: ErrandRoad[] = [
        { errand: 'maze', over: ['maze'] },
        { errand: 'oracle', over: ['sarim', 'falador', 'clay', 'varrock', 'wheel', 'oracle', 'door'] },
        { errand: 'wormbrain', over: ['bank', 'wormbrain'] },
        { errand: 'shield', over: ['duke'] }
    ];

    test('from Oziach with nothing owned, the shield is fetched on the way and not from the far end', () => {
        const road = shortestRoad('edgeville', errands);
        expect(road.map(r => r.errand)).toEqual(['shield', 'wormbrain', 'oracle', 'maze']);
        expect(roadLength('edgeville', errands)).toBe(2488);
        expect(roadLength('edgeville', road)).toBe(2105);
    });

    test('no order is longer than the old fixed one, and once an errand is done the rest keeps its length', () => {
        for (const from of PLACES) {
            for (let mask = 1; mask < 16; mask++) {
                const open = errands.filter((_, i) => mask & (1 << i));
                const road = shortestRoad(from, open);
                expect(roadLength(from, road)).toBeLessThanOrEqual(roadLength(from, open));
                const after = road[0].over[road[0].over.length - 1];
                const rest = road.slice(1);
                expect(roadLength(after, shortestRoad(after, rest)), `${from} ${mask}`).toBe(roadLength(after, rest));
            }
        }
    });

    test('every leg is known, and is about as long as the crow flies or longer', () => {
        const down = (z: number): number => (z >= 6400 ? z - 6400 : z);
        for (const a of PLACES) {
            for (const b of PLACES) {
                const [p, q] = [PLACE_AT[a], PLACE_AT[b]];
                const crow = a === b ? 0 : Math.max(Math.abs(p.x - q.x), Math.abs(down(p.z) - down(q.z))) - 30;
                expect(roadLeg(a, b), `${a}-${b}`).toBeGreaterThanOrEqual(crow);
                expect(roadLeg(a, b)).toBe(roadLeg(b, a));
            }
        }
    });

    test('below ground counts as the ground above', () => {
        expect(nearestPlace({ x: 2935, z: 9656 })).toBe('maze');
        expect(nearestPlace({ x: 3050, z: 9841 })).toBe('door');
        expect(nearestPlace(OZIACH)).toBe('edgeville');
    });
});

describe('Dragon Slayer takes the errand on its way', () => {
    test('near the Duke the shield is asked for before the walk back west', () => {
        const at = { tile: { x: 3222, z: 3218, level: 0 }, held: [[DS_ID.MAP_MELZAR, 1]] as Counts, coins: 13_000 };
        expect(says(decide(snap(at)))).toBe('Duke Horacio');
        expect(says(decide(snap({ ...at, flags: ['has-shield'] })))).not.toBe('Duke Horacio');
        expect(says(decide(snap({ ...at, held: [[DS_ID.MAP_MELZAR, 1], [DS_ID.SHIELD, 1]] })))).not.toBe('Duke Horacio');
    });

    test('at the jail with his coins he is paid on the way', () => {
        const step = decide(snap({ tile: { x: 3013, z: 3190, level: 0 }, coins: 13_000, held: [[DS_ID.SHIELD, 1], [DS_ID.MAP_ORACLE, 1]] }));
        expect(says(step)).toBe(PAY);
    });

    test('a maze that is begun is finished, whatever lies nearer', () => {
        expect(says(decide(snap({ tile: { x: 2929, z: 9649, level: 0 }, coins: 13_000 })))).toBe(MAZE);
    });

    test("behind the Oracle's door her chest is opened, though its charms are gone and other errands lie nearer", () => {
        const step = decide(snap({ tile: { x: 3056, z: 9841, level: 0 }, coins: 13_000 }));
        expect(says(step)).toContain('chest under Ice Mountain');
    });

    test('an account short of his price does the rest before it asks the bank for coins', () => {
        const at = { tile: { x: 3093, z: 3243, level: 0 }, held: [[DS_ID.SHIELD, 1], [DS_ID.MAP_ORACLE, 1]] as Counts };
        expect(says(decide(snap(at)))).toBe(MAZE);
        expect(decide(snap({ ...at, bankCoins: 20_000 }))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Coins' }] });
    });

    test('an account short of his price fetches the shield too before it asks for coins', () => {
        const at = { tile: { x: 3012, z: 3192, level: 0 }, held: [[DS_ID.MAP_MELZAR, 1], [DS_ID.MAP_ORACLE, 1]] as Counts };
        expect(says(decide(snap(at)))).toBe('Duke Horacio');
        expect(says(decide(snap({ ...at, coins: 10_000 })))).toBe(PAY);
    });

    test('the ship is paid from the same visit to the bank when the coins are there', () => {
        const held: Counts = [[DS_ID.MAP_MELZAR, 1], [DS_ID.MAP_ORACLE, 1], [DS_ID.SHIELD, 1]];
        expect(decide(snap({ held, bankCoins: 50_000 }))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Coins', qty: 13_000 }] });
        expect(decide(snap({ held, bankCoins: 11_500 }))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Coins', qty: 11_000 }] });
    });

    test('with the clay in hand the silk is bought on the way to the wheel', () => {
        const held: Counts = [[DS_ID.MAP_MELZAR, 1], [DS_ID.SHIELD, 1], [DS_ID.LOBSTER_POT, 1], [DS_ID.MIND_BOMB, 1]];
        const restore = stubProps(Skills, { effective: () => 99 });
        try {
            const clay = snap({ held, tile: { x: 3181, z: 3373, level: 0 }, flags: ['asked-oracle'] });
            (clay.inv as Map<string, number>).set('clay', 1);
            expect(decide(clay)).toMatchObject({ kind: 'buy', item: 'Silk' });
            (clay.inv as Map<string, number>).delete('clay');
            expect(decide(clay)).not.toMatchObject({ kind: 'buy', item: 'Silk' });
        } finally {
            restore();
        }
    });
});

describe("Wormbrain's piece for a law rune", () => {
    const held: Counts = [[DS_ID.MAP_MELZAR, 1], [DS_ID.MAP_ORACLE, 1], [DS_ID.SHIELD, 1]];
    const runes: Counts = [[RUNE.LAW, 1], [RUNE.AIR, 16], [RUNE.MIND, 15]];

    test('is taken at Magic 33, and paid for below it or without the rune', () => {
        expect(says(decide(snap({ held: [...held, ...runes], magic: 33 })))).toBe(GRAB);
        expect(says(decide(snap({ held: [...held, ...runes], magic: 32, coins: 10_000 })))).toBe(PAY);
        expect(says(decide(snap({ held, magic: 99, coins: 10_000 })))).toBe(PAY);
    });

    test('banked runes are drawn, missing strike runes bought, and a staff of air pays its share', () => {
        expect(decide(snap({ held, banked: runes, magic: 33 }))).toMatchObject({
            kind: 'withdraw', items: [{ id: RUNE.LAW, qty: 1 }, { id: RUNE.AIR, qty: 16 }, { id: RUNE.MIND, qty: 15 }]
        });
        expect(decide(snap({ held: [...held, [RUNE.LAW, 1]], magic: 33, coins: 3000, worn: new Set(['staff of air']) })))
            .toMatchObject({ kind: 'buy', item: 'Mind rune', qty: 15, shop: { npc: 'Betty' } });
    });

    describe('at his cell', () => {
        let cast: string[];
        let lies: boolean;
        let piece: number;
        let mind: number;
        let grabs: boolean;
        let restore: (() => void)[];
        const query = (found: () => unknown) => (): never => {
            const q = { name: () => q, action: () => q, where: () => q, within: () => q, nearest: found };
            return q as never;
        };
        beforeEach(() => {
            cast = [];
            lies = false;
            piece = 0;
            mind = 15;
            grabs = true;
            restore = [
                stubProps(Traversal, { walkResilient: async () => true }),
                stubProps(Equipment, { items: () => [] }),
                stubProps(Skills, { effective: () => 33 }),
                stubProps(Inventory, { count: () => 50, countById: id => (id === DS_ID.MAP_WORMBRAIN ? piece : id === RUNE.MIND ? mind : 50) }),
                stubProps(Execution, { delayUntilTicks: async check => check() }),
                stubProps(Npcs, { query: query(() => (lies ? null : { index: 7 })) }),
                stubProps(GroundItems, { query: query(() => (lies ? { id: DS_ID.MAP_WORMBRAIN } : null)) }),
                stubProps(Game, {
                    autoRetaliateOn: () => false,
                    setAutoRetaliate: () => true,
                    castOnNpc: async spell => { cast.push(spell); mind--; lies = mind <= 12; return true; },
                    castOnGroundItem: async spell => { cast.push(spell); piece = grabs ? 1 : 0; return true; }
                })
            ];
        });
        afterEach(() => undo(restore));
        const go = async (): Promise<boolean> => {
            const step = decide(snap({ held: [...held, ...runes], magic: 33 }));
            return step.kind === 'custom' && step.name === GRAB && step.run(log);
        };

        test('he is struck through the bars and the piece grabbed off the floor', async () => {
            expect(await go()).toBe(true);
            expect(cast).toEqual(['Wind Strike', 'Wind Strike', 'Wind Strike', 'Telekinetic Grab']);
        });

        test('a piece already on the floor costs no strike, and after three failed tries he is paid', async () => {
            lies = true;
            expect(await go()).toBe(true);
            expect(cast).toEqual(['Telekinetic Grab']);
            piece = 0;
            grabs = false;
            for (let i = 0; i < 3; i++) expect(await go()).toBe(false);
            expect(says(decide(snap({ held: [...held, ...runes], magic: 33, coins: 10_000 })))).toBe(PAY);
        });
    });
});

test('a spell at an item on the ground names the item and its own tile', async () => {
    const sent: unknown[][] = [];
    const restore = [
        stubProps(reader, { sideTabInterface: () => 1151, targetButtonByBase: () => 8123, toLocal: () => ({ lx: 40, lz: 50 }) }),
        stubProps(actions, { menuAction: (...args: unknown[]) => { sent.push(args); return true; } } as Partial<typeof actions>)
    ];
    try {
        const item = { id: 1536, tile: () => ({ x: 3014, z: 3186, level: 0 }) } as unknown as GroundItem;
        expect(await Game.castOnGroundItem('Telekinetic Grab', item)).toBe(true);
        expect(sent.map(args => args.slice(1))).toEqual([[0, 0, 8123], [1536, 40, 50]]);
        restore.push(stubProps(reader, { toLocal: () => null }));
        expect(await Game.castOnGroundItem('Telekinetic Grab', item)).toBe(false);
        expect(sent.length).toBe(2);
    } finally {
        undo(restore);
    }
});

describe("Melzar's lesser demon from the closet", () => {
    const LOW = DEMON_BY_HAND_FROM - 1;
    const demon = (x: number, z: number): Npc => ({ size: 2, networkTile: () => ({ x: x + 1, z: z + 1, level: 0 }) }) as unknown as Npc;

    test('a low account brings the runes; a strong one, or one without Magic 13, fights as before', () => {
        expect(demonRunes(snap({ combatLevel: LOW, magic: 13, coins: 20_000 }))).toMatchObject({ kind: 'buy', item: 'Mind rune' });
        expect(demonRunes(snap({ combatLevel: DEMON_BY_HAND_FROM, magic: 13, coins: 20_000 }))).toBeNull();
        expect(demonRunes(snap({ combatLevel: LOW, magic: 12, coins: 20_000 }))).toBeNull();
        expect(demonRunes(snap({ magic: 99, coins: 20_000 }))).toBeNull();
    });

    test('they are never bought from the coins the quest itself needs', () => {
        expect(demonRunes(snap({ combatLevel: LOW, magic: 13, coins: 12_500 }))).toBeNull();
    });

    test('once Wormbrain is paid only the price of the ship is kept back', () => {
        const low = { combatLevel: LOW, magic: 13, tile: { x: 3012, z: 3186, level: 0 }, held: [[DS_ID.SHIELD, 1], [DS_ID.MAP_ORACLE, 1], [DS_ID.MAP_WORMBRAIN, 1]] as Counts };
        expect(decide(snap({ ...low, coins: 5000 }))).toMatchObject({ kind: 'buy', item: 'Mind rune' });
        expect(says(decide(snap({ ...low, coins: 4000 })))).toBe(MAZE);
    });

    test('they are fetched before the maze and never from inside it', () => {
        const low = { combatLevel: LOW, magic: 13, coins: 20_000, held: [[DS_ID.SHIELD, 1], [DS_ID.MAP_ORACLE, 1], [DS_ID.MAP_WORMBRAIN, 1]] as Counts };
        expect(decide(snap({ ...low }))).toMatchObject({ kind: 'buy', item: 'Mind rune' });
        expect(says(decide(snap({ ...low, tile: { x: 2929, z: 9649, level: 0 } })))).toBe(MAZE);
    });

    test('he is struck only with a tile between', () => {
        const restore = stubProps(Reachability, { lineOfSight: () => true });
        try {
            expect(strikesFreely(DEMON_CLOSET, demon(2930, 9654))).toBe(true);
            expect(strikesFreely(DEMON_CLOSET, demon(2930, 9653))).toBe(false);
        } finally {
            restore();
        }
    });

    test('the pack decides: runes for a start and room for the armour', () => {
        let count = 45 * 3;
        let free = 5;
        let level = LOW;
        const restore = [
            stubProps(Equipment, { items: () => [{ name: 'Iron platebody' }] as never }),
            stubProps(Inventory, { countById: () => count, free: () => free }),
            stubProps(reader, { combatLevel: () => level }),
            stubProps(Skills, { effective: () => 13 })
        ];
        try {
            expect(strikesDemon()).toBe(true);
            free = 0;
            expect(strikesDemon()).toBe(false);
            free = 5;
            count = 10;
            expect(strikesDemon()).toBe(false);
            count = 200;
            level = DEMON_BY_HAND_FROM;
            expect(strikesDemon()).toBe(false);
        } finally {
            undo(restore);
        }
    });

    test.each([{ level: LOW, did: ['Fire Strike'] }, { level: DEMON_BY_HAND_FROM, did: ['Attack'] }])('behind the magenta door an account of combat $level begins with $did', async ({ level, did }) => {
        let here: WorldTile = { x: 2929, z: 9651, level: 0 };
        let key = 1;
        const done: string[] = [];
        const find = {
            ...demon(2936, 9650), index: 7, id: 752, valid: () => false, targetsMe: () => false, distance: () => 5,
            networkTile: () => ({ x: 2937, z: 9651, level: 0 }), interact: async (op: string) => { done.push(op); return true; }
        } as unknown as Npc;
        const q = { where: () => q, action: () => q, nearest: () => find };
        const useOn = async (): Promise<boolean> => { key = 0; here = { x: 2929, z: 9652, level: 0 }; return true; };
        const restore = [
            stubProps(reader, {
                worldTile: () => here, serverTile: () => null, combatLevel: () => level, groundItems: () => [],
                locs: () => [{ typecode: 0, id: 1535, name: 'Door', tile: { x: 2929, z: 9652, level: 0 }, distance: 1, ops: ['Open'] }]
            }),
            stubProps(Npcs, { query: () => q as never }),
            stubProps(Equipment, { items: () => [] }),
            stubProps(Skills, { effective: () => 13 }),
            stubProps(Inventory, {
                items: () => [{ id: DS_ID.MAGENTA_KEY, useOn }] as never, free: () => 5, count: name => (/^(mind|air|fire) rune$/i.test(String(name)) ? 200 : 0),
                countById: id => (id === DS_ID.MAGENTA_KEY ? key : [RUNE.MIND, RUNE.AIR, RUNE.FIRE].some(rune => rune === id) ? 200 : 0)
            }),
            stubProps(Execution, { delayUntilTicks: async check => check(), delayUntil: async check => check(), delayTicks: async () => {} }),
            stubProps(Traversal, { walkResilient: async to => { here = to; return true; } }),
            stubProps(DirectNavigator, { walk: async () => true }),
            stubProps(Reachability, { lineOfSight: () => true }),
            stubProps(Game, { autoRetaliateOn: () => false, setAutoRetaliate: () => true, castOnNpc: async spell => { done.push(spell); return false; } })
        ];
        try {
            const run = new MazeRun();
            expect(await run.step(log)).toBe(true);
            await run.step(log);
            expect(done).toEqual(did);
        } finally {
            undo(restore);
        }
    });

    test('three passes without a strike landed and he is fought by hand; a demon not there yet does not count', async () => {
        const there = demon(2936, 9650);
        const restore = [
            stubProps(Equipment, { items: () => [] }),
            stubProps(Inventory, { countById: () => 200, free: () => 5, count: () => 200 }),
            stubProps(reader, { combatLevel: () => LOW }),
            stubProps(Skills, { effective: () => 13 }),
            stubProps(Execution, { delayUntilTicks: async check => check(), delayTicks: async () => {} }),
            stubProps(Game, { autoRetaliateOn: () => false, setAutoRetaliate: () => true }),
            stubProps(Reachability, { lineOfSight: () => false }),
            stubProps(Traversal, { walkResilient: async () => false })
        ];
        try {
            for (let i = 0; i < 5; i++) expect(await strikeDemon(() => null, log)).toBe(false);
            expect(strikesDemon()).toBe(true);
            for (let i = 0; i < 3; i++) expect(await strikeDemon(() => there, log)).toBe(false);
            expect(strikesDemon()).toBe(false);
            expect(demonRunes(snap({ combatLevel: LOW, magic: 13, coins: 20_000 }))).toBeNull();
        } finally {
            undo(restore);
        }
    });

    test('the attack style and autocast are put back with the weapon', async () => {
        let mode = 3;
        let magic = 3;
        let worn = ['Rune scimitar'];
        const pressed: number[] = [];
        const restore = [
            stubProps(Equipment, {
                items: () => worn.map(name => ({ name })) as never,
                contains: name => worn.includes(name),
                unequip: async () => { worn = []; mode = Math.min(mode, 2); return true; },
                equip: async name => { worn = [name]; return true; }
            }),
            stubProps(Inventory, { count: () => 100 }),
            stubProps(Skills, { effective: () => 13 }),
            stubProps(Execution, { delayUntilTicks: async check => check() }),
            stubProps(reader, { varp: id => (id === 108 ? magic : 0) }),
            stubProps(actions, { ifButton: com => { pressed.push(com); magic ^= 1; return true; } }),
            stubProps(Game, {
                autoRetaliateOn: () => false, setAutoRetaliate: () => true, openSideTab: async () => true,
                combatMode: () => mode, setCombatMode: to => { mode = to; return true; }
            })
        ];
        try {
            let during: unknown;
            await unarmoured(async () => { during = [mode, magic]; return true; }, log);
            expect(during).toEqual([2, 2]);
            expect([mode, magic, worn]).toEqual([3, 3, ['Rune scimitar']]);
            expect(pressed.length).toBe(2);
        } finally {
            undo(restore);
        }
    });

    test('what came off for the spell goes back on, also when the cast fails', async () => {
        let worn = ['Iron platebody', 'Amulet of magic'];
        let retaliate = true;
        const restore = [
            stubProps(Equipment, {
                items: () => worn.map(name => ({ name })) as never,
                contains: name => worn.includes(name),
                unequip: async name => { worn = worn.filter(w => w !== name); return true; },
                equip: async name => { worn.push(name); return true; }
            }),
            stubProps(Inventory, { count: () => 100 }),
            stubProps(Skills, { effective: () => 13 }),
            stubProps(Execution, { delayUntilTicks: async check => check() }),
            stubProps(Game, { autoRetaliateOn: () => retaliate, setAutoRetaliate: on => { retaliate = on; return true; } })
        ];
        try {
            let during: string[] = [];
            expect(await unarmoured(async () => { during = [...worn]; return false; }, log)).toBe(false);
            expect(during).toEqual(['Amulet of magic']);
            expect([...worn].sort()).toEqual(['Amulet of magic', 'Iron platebody']);
            expect(retaliate).toBe(true);
        } finally {
            undo(restore);
        }
    });
});

describe('a door whose click was lost', () => {
    let here: WorldTile;
    let uses: number;
    let opensAt: number;
    let restore: (() => void)[];
    beforeEach(() => {
        here = { x: 2931, z: 9643, level: 0 };
        uses = 0;
        opensAt = 3;
        const useOn = async (): Promise<boolean> => {
            if (++uses >= opensAt) here = { x: 2930, z: 9643, level: 0 };
            return true;
        };
        restore = [
            stubProps(reader, {
                worldTile: () => here,
                groundItems: () => [],
                npcs: () => [],
                locs: () => [{ typecode: 0, id: 1535, name: 'Door', tile: { x: 2931, z: 9643, level: 0 }, distance: 1, ops: ['Open'] }]
            }),
            stubProps(Inventory, { items: () => [{ id: DS_ID.BLUE_KEY, useOn }] as never, countById: id => (id === DS_ID.BLUE_KEY ? 1 : 0) }),
            stubProps(Traversal, { walkResilient: async () => true }),
            stubProps(Execution, { delayUntilTicks: async check => check(), delayUntil: async check => check() })
        ];
    });
    afterEach(() => undo(restore));

    test('gets the key again in the same pass', async () => {
        await new MazeRun().step(log);
        expect(uses).toBe(3);
    });

    test('the front door is not opened again from the inside when a foe moved the account on from its doorstep', async () => {
        here = { x: 2941, z: 3248, level: 0 };
        const useOn = async (): Promise<boolean> => {
            uses++;
            here = { x: here.x <= 2940 ? 2941 : 2938, z: 3249, level: 0 };
            return true;
        };
        restore.push(
            stubProps(reader, { locs: () => [{ typecode: 0, id: 1535, name: 'Door', tile: { x: 2941, z: 3248, level: 0 }, distance: 1, ops: ['Open'] }] }),
            stubProps(Inventory, { items: () => [{ id: DS_ID.MAZE_KEY, useOn }] as never, countById: id => (id === DS_ID.MAZE_KEY ? 1 : 0) })
        );
        expect(await new MazeRun().step(log)).toBe(true);
        expect(uses).toBe(1);
    });

    test('is given back to the engine after four uses', async () => {
        opensAt = 99;
        await new MazeRun().step(log);
        expect(uses).toBe(4);
    });
});

describe('the way home from Elvarg', () => {
    const LAIR = { x: 2845, z: 9636, level: 0 };
    let events: string[];
    let done: boolean;
    let teleports: boolean;
    let hp: number;
    let restore: (() => void)[];
    beforeEach(() => {
        events = [];
        done = true;
        teleports = false;
        hp = 20;
        const interact = async (): Promise<boolean> => {
            hp += 12;
            events.push(`eat to ${hp}`);
            return true;
        };
        restore = [
            stubProps(reader, { worldTile: () => events.includes('teleport') && teleports ? OZIACH : LAIR, locs: () => [], npcs: () => [] }),
            stubProps(Quests, { status: () => (done ? 'complete' : 'inProgress') }),
            stubProps(WalkOut, { teleportOut: async () => { events.push('teleport'); return teleports; } }),
            stubProps(Inventory, { items: () => [{ name: 'Lobster', interact }] as never }),
            stubProps(Skills, { effective: () => hp, level: () => 60 }),
            stubProps(Execution, { delayUntil: async check => check(), delayTicks: async () => {} }),
            stubProps(Traversal, { walkResilient: async () => { events.push('walk'); return false; } })
        ];
    });
    afterEach(() => undo(restore));

    test('goes by teleport when the pack pays for one', async () => {
        teleports = true;
        expect(await dragonslayer.exit!(log)).toBe(true);
        expect(events).toEqual(['teleport']);
    });

    test('without one the account eats its fill before it walks past the lesser demons', async () => {
        await dragonslayer.exit!(log);
        expect(events.slice(0, 5)).toEqual(['teleport', 'eat to 32', 'eat to 44', 'eat to 56', 'walk']);
    });

    test('before the kill the wall is walked as ever, so that it opens for the way back', async () => {
        done = false;
        await dragonslayer.exit!(log);
        expect(events[0]).toBe('walk');
    });

    test('one banked escape jewel is packed before the ship sails, and only one', () => {
        const ashore = (over: Parameters<typeof snap>[0]): QuestStep => decide(snap({
            progress: { stage: DRAGON_STAGE.NED_GIVEN_MAP, flags: new Set() }, wornIds: new Set([DS_ID.SHIELD]), ...over
        }));
        expect(ashore({ banked: [[2552, 2]] })).toMatchObject({ kind: 'withdraw', items: [{ id: 2552, qty: 1 }] });
        expect(says(ashore({ banked: [[2552, 2]], held: [[2554, 1]] }))).toBe('board the Lady Lumbridge');
        expect(says(ashore({}))).toBe('board the Lady Lumbridge');
    });

    test('a pack that is full sails with a dozen fish and does not ask for more without end', () => {
        const before = QuestFood.name;
        QuestFood.name = 'Lobster';
        const ashore = (fish: number, freeSlots: number): QuestStep => decide(snap({
            progress: { stage: DRAGON_STAGE.NED_GIVEN_MAP, flags: new Set() }, wornIds: new Set([DS_ID.SHIELD]),
            inv: new Map([['lobster', fish]]), bank: new Map([['lobster', 100]]), freeSlots
        }));
        try {
            expect(ashore(3, 20)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 15 }] });
            expect(ashore(14, 0)).toMatchObject({ kind: 'custom', name: 'board the Lady Lumbridge' });
            expect(ashore(3, 0).kind).toBe('withdraw');
        } finally {
            QuestFood.name = before;
        }
    });
});

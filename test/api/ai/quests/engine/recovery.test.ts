import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'fflate';
import { DS_LOC } from '#/bot/api/ai/quests/defs/dragonslayer/areas.js';
import { dragonslayer } from '#/bot/api/ai/quests/defs/dragonslayer/index.js';
import { openBankLeg } from '#/bot/api/ai/quests/exec/steps.js';
import { bankTile } from '#/bot/api/bank/BankLocations.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { loadDefaultNavEdges } from '#/bot/event/webwalk/loadTransportGraph.js';
import { Navigator } from '#/bot/event/webwalk/Navigator.js';
import { PathFinder } from '#/bot/event/webwalk/PathFinder.js';
import { WalkExecutor } from '#/bot/event/webwalk/WalkExecutor.js';
import { Input } from '#/bot/input/Input.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import { CollisionFlag } from '#/client/dash3d/CollisionFlag.js';
import { HERO_ID, HERO_LOC, HERO_TILE } from '#/bot/api/ai/quests/defs/heroquest/areas.js';
import { heroquest } from '#/bot/api/ai/quests/defs/heroquest/index.js';
import { LQ_ID, LQ_ITEM, LQ_LOC, LQ_STAGE, LQ_TILE, legendsArea } from '#/bot/api/ai/quests/defs/legends/areas.js';
import { legends } from '#/bot/api/ai/quests/defs/legends/index.js';
import { mortton } from '#/bot/api/ai/quests/defs/mortton/index.js';
import { SC_TILE } from '#/bot/api/ai/quests/defs/scorpcatcher/areas.js';
import { scorpcatcher } from '#/bot/api/ai/quests/defs/scorpcatcher/index.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { reader, SCENE_SIZE, type WorldTile } from '#/bot/adapter/ClientAdapter.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Loc } from '#/bot/api/model/Loc.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import * as prompts from '#/bot/api/ai/quests/exec/prompts.js';
import { Game } from '#/bot/api/game/Game.js';
import { tbwt } from '#/bot/api/ai/quests/defs/tbwt/index.js';
import { upass } from '#/bot/api/ai/quests/defs/upass/index.js';
import { QuestBankReset, type QuestBankResetPort, type RecoveryItem } from '#/bot/api/ai/quests/engine/recovery.js';
import { pocketAt } from '#/bot/api/ai/quests/engine/stranded.js';
import type { QuestModule, QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';

const item = (id: number, name: string | null, count = 1): RecoveryItem => ({ id, name, count });
const moduleFor = (extra: Partial<QuestModule> = {}): QuestModule => ({
    record: { id: 'imp', name: 'Imp Catcher', questPoints: 1, requirements: {}, items: [] },
    decide: () => ({ kind: 'done' }), ...extra
});
const snapshot = (): QuestSnapshot => ({
    journal: 'inProgress', inv: new Map(), worn: new Set(), noProgress: 0, bankCoins: 0,
    tile: { x: 3200, z: 3200, level: 0 }
});

class World implements QuestBankResetPort {
    pack: RecoveryItem[] = [item(779, 'Crest part'), item(780, 'Crest part'), item(605, 'Bone key'), item(1436, 'Rune essence', 20)];
    worn: RecoveryItem[] = [item(1333, 'Rune scimitar'), item(882, 'Bronze arrow', 100)];
    bank: RecoveryItem[] = [];
    open = false;
    visits = 0;
    deposits = 0;
    travel = 0;
    refuseDeposit = false;
    refuseWithdraw = false;
    refuseUnequip = false;
    sideReady = true;
    combat = false;
    position = { x: 3200, z: 3200, level: 0 };
    inventory = () => this.pack;
    equipment = () => this.worn;
    tile = () => this.position;
    inCombat = () => this.combat;
    async openBank() { this.travel++; if (!this.open) this.visits++; this.open = true; return true; }
    async closeBank() { this.open = false; return true; }
    async bankInventory() { return this.open && this.sideReady ? this.pack : null; }
    async depositAll() {
        this.deposits++;
        if (this.refuseDeposit) return;
        for (const item of this.pack) this.add(this.bank, item);
        this.pack = [];
    }
    async unequip(id: number) {
        if (this.refuseUnequip) return false;
        const found = this.worn.find(item => item.id === id);
        if (found) this.add(this.pack, found);
        this.worn = this.worn.filter(item => item.id !== id);
        return true;
    }
    async withdraw(id: number, qty: number) {
        if (this.refuseWithdraw) return false;
        const found = this.bank.find(item => item.id === id);
        if (!found || found.count < qty) return false;
        this.add(this.pack, { ...found, count: qty });
        found.count -= qty;
        return true;
    }
    async equip(id: number) {
        const found = this.pack.find(item => item.id === id);
        if (!found) return false;
        this.add(this.worn, found);
        this.pack = this.pack.filter(item => item.id !== id);
        return true;
    }
    async runStep() { this.position = { x: 3201, z: 3200, level: 0 }; return true; }
    private add(items: RecoveryItem[], item: RecoveryItem) {
        const found = items.find(candidate => candidate.id === item.id);
        if (found) found.count += item.count;
        else items.push({ ...item });
    }
}
const log = () => {};

describe('Dragon Slayer after leaving Crandor for food', () => {
    afterEach(() => mock.restore());

    test.skipIf(!existsSync('out/collision.lcnav.gz')).each(['blocked', 'reachable', 'count prompt'])('only reroutes a blocked Seers loadout reset to Catherby (%s)', async outcome => {
        const finder = new PathFinder(gunzipSync(readFileSync('out/collision.lcnav.gz')));
        loadDefaultNavEdges(finder);
        const world = new World();
        world.position = DS_LOC.SECRET_WALL_KARAMJA_STAND;
        world.pack = [item(2875, 'Bloated toad'), item(995, 'Coins', 1040)];
        world.worn = [item(1540, 'Dragonfire shield')];
        const snap = {
            ...snapshot(), tile: world.position, bankKnown: true, stage: 9,
            progress: { stage: 9, flags: new Set(['secret-passage', 'has-shield']) }
        };
        const seers = bankTile('Seers');
        const catherby = bankTile('Catherby');
        const entrance = new Tile(2725, 3488);
        const center = SCENE_SIZE / 2;
        const blockedFrom = outcome === 'reachable' ? 3494 : 3490;
        const booths = [2721, 2722, 2724, 2727, 2728, 2729].map(x => new Tile(x, 3494));
        const logs: string[] = [];
        const record = (message: string) => logs.push(message);
        world.openBank = () => openBankLeg('no bank', dragonslayer.bank === 'nearest' ? undefined : dragonslayer.bank, record);
        spyOn(reader, 'worldTile').mockImplementation(world.tile);
        spyOn(reader, 'inventory').mockImplementation(() => world.pack.map((i, slot) => ({ ...i, slot, comId: 3214, ops: [] })));
        spyOn(reader, 'bankComId').mockImplementation(() => world.open ? 5382 : -1);
        spyOn(reader, 'bankSnapshotReady').mockImplementation(() => world.open);
        spyOn(reader, 'countDialogOpen').mockImplementation(() => outcome === 'count prompt' && entrance.equals(world.position));
        spyOn(reader, 'locs').mockImplementation(() => [...booths, catherby.translate(0, 1)]
            .filter(tile => tile.distanceTo(world.position) < center).map(tile => ({
                id: 2213, typecode: 0, name: 'Bank booth', ops: ['Use-quickly'], tile, distance: tile.distanceTo(world.position)
            })));
        spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x - world.position.x + center, lz: z - world.position.z + center }));
        spyOn(reader, 'collisionFlags').mockImplementation((_, z) => world.position.z + z - center >= blockedFrom ? CollisionFlag.WALK_SCENERY : 0);
        spyOn(Navigator, 'findPath').mockImplementation(async (from, to, opts) => finder.findPath(from, to, {
            ...opts, avoidDoors: new Set(opts?.avoidDoors?.map(t => `${t.x}|${t.z}`))
        }));
        spyOn(Object.getPrototypeOf(WalkExecutor), 'followPath').mockImplementationOnce(async (_: unknown, dest: WorldTile) => {
            expect(dest).toEqual(seers);
            world.position = entrance;
            return 'repath';
        });
        spyOn(Input, 'walk').mockImplementation((x, z) => {
            if (reader.collisionFlags(x, z)) return false;
            world.position = Tile.from(world.position).translate(x - center, z - center);
            return true;
        });
        spyOn(DirectNavigator, 'walkTo').mockResolvedValue(false);
        const tick = BotHost.tickCount;
        spyOn(Execution, 'delayTicks').mockImplementation(async n => { BotHost.tickCount += n; });
        spyOn(Execution, 'delayUntil').mockImplementation(async check => { await Promise.resolve(); return check(); });
        spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc) {
            world.open = this.distance() <= 1 || outcome === 'reachable';
            return world.open;
        });
        const previous = WalkExecutor.lastOutcome;
        const missing = WalkExecutor.lastMissingGateItems;
        try {
            const reset = new QuestBankReset(null, world);
            const ok = await reset.prepare(dragonslayer, snap, record);
            if (outcome === 'count prompt') {
                expect(reset.reason).toBe('cannot reach a bank for the loadout reset');
                expect(world.position).toEqual(entrance);
                expect(world.deposits).toBe(0);
                return;
            }
            expect(ok, logs.slice(-10).join('\n')).toBe(true);
            expect(world.position).toEqual(outcome === 'blocked' ? catherby : seers);
            expect(world.bank.map(i => i.id)).toEqual([2875, 995, 1540]);
        } finally {
            BotHost.tickCount = tick;
            WalkExecutor.lastOutcome = previous;
            WalkExecutor.lastMissingGateItems = missing;
        }
    });
});

describe('Scorpion Catcher after the Taverley catch', () => {
    afterEach(() => mock.restore());

    function secretRoom() {
        const world = new World();
        world.position = new Tile(2880, 9797);
        world.pack = [item(458, 'Scorpion cage'), item(1590, 'Dusty key')];
        world.worn = [];
        const snap = {
            ...snapshot(), tile: world.position, progress: { stage: 2, flags: new Set<string>() },
            invIds: new Map([[458, 1], [1590, 1]]), bankKnown: true
        };
        const open = world.openBank.bind(world);
        world.openBank = async () => SC_TILE.DEEP_GATE.equals(world.position) && open();
        spyOn(Game, 'tile').mockImplementation(world.tile);
        spyOn(Prayer, 'active').mockReturnValue(false);
        spyOn(Prayer, 'set').mockResolvedValue(true);
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
        const walk = spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
            const reachable = SC_TILE.SECRET_WALL.equals(world.position) ? SC_TILE.DEEP_DUNGEON : SC_TILE.SECRET_ROOM;
            if (!reachable.equals(dest)) return false;
            world.position = dest;
            return true;
        });
        spyOn(reader, 'locs').mockImplementation(() => [
            { id: 2117, typecode: 0, name: 'Old wall', ops: ['Search'], tile: SC_TILE.SECRET_WALL, distance: SC_TILE.SECRET_WALL.distanceTo(world.position) },
            { id: 2623, typecode: 0, name: 'Gate', ops: ['Open'], tile: SC_TILE.DEEP_GATE, distance: SC_TILE.DEEP_GATE.distanceTo(world.position) }
        ]);
        spyOn(Loc.prototype, 'interact').mockImplementation(function (this: Loc, op) {
            if (this.id === 2117 && op === 'Search' && SC_TILE.SECRET_ROOM.equals(world.position)) world.position = SC_TILE.SECRET_WALL;
            else if (this.id === 2623 && op === 'Open' && SC_TILE.DEEP_DUNGEON.equals(world.position)) world.position = SC_TILE.DEEP_GATE;
            else return false;
            return true;
        });
        return { world, snap, walk };
    }

    test('the resumed monastery leg searches the wall before walking to the gate', async () => {
        const { world, snap, walk } = secretRoom();
        const step = scorpcatcher.decide(snap);
        if (step.kind !== 'custom') throw new Error(step.kind);
        expect(step.name).toContain('monastery');
        await step.run(log);
        expect(world.position).toEqual(SC_TILE.DEEP_GATE);
        expect(walk.mock.calls.at(-1)?.[0]).toEqual(SC_TILE.ABBOT);
    });

    test('a loadout reset leaves the secret room and gate before banking', async () => {
        const { world, snap } = secretRoom();
        const reset = new QuestBankReset(null, world);
        expect(await reset.tick(scorpcatcher, snap, log), reset.reason).toBe(true);
        expect(world.pack).toContainEqual(item(458, 'Scorpion cage'));
    });

    test('the reset skips the Taverley exit in White Wolf Mountain dungeon', async () => {
        const { world, walk } = secretRoom();
        world.position = HERO_TILE.WWM_DUNGEON;
        expect(await scorpcatcher.exit?.(log)).toBe(true);
        expect(walk).not.toHaveBeenCalled();
    });
});

describe('QuestBankReset', () => {
    test('Legends retreats from the west fire wall through the jungle before banking the black dagger', async () => {
        const world = new World();
        world.position = LQ_TILE.FIRE_WALL_WEST;
        const dagger = item(LQ_ID.DEATH_DAGGER, LQ_ITEM.DEATH_DAGGER);
        world.pack = [dagger, item(LQ_ID.MAP_COMPLETE, LQ_ITEM.MAP_COMPLETE), item(LQ_ID.MACHETE, LQ_ITEM.MACHETE), item(LQ_ID.RUNE_AXE, LQ_ITEM.RUNE_AXE)];
        const open = world.openBank.bind(world);
        world.openBank = async () => legendsArea(world.position) === 'mainland' && open();
        const reset = new QuestBankReset(null, world);
        const spies = [
            spyOn(Game, 'tile').mockImplementation(world.tile),
            spyOn(Execution, 'delayTicks').mockResolvedValue(undefined),
            spyOn(Execution, 'delayUntil').mockImplementation(async done => done()),
            spyOn(Traversal, 'walkResilient').mockImplementation(async tile => {
                if (legendsArea(world.position) !== legendsArea(tile)) return false;
                world.position = tile;
                return true;
            }),
            spyOn(reader, 'locs').mockImplementation(() => {
                const cave = LQ_TILE.CAVE_EXIT.equals(world.position);
                return [{ id: 1, typecode: 1, name: cave ? LQ_LOC.CAVE_ENTRANCE : LQ_LOC.JUNGLE_BUSH,
                    ops: [cave ? 'Walk through' : 'Chop-down'], tile: Tile.from(world.position).translate(0, 1), distance: 1 }];
            }),
            spyOn(Loc.prototype, 'interact').mockImplementation(op => {
                world.position = op === 'Walk through' ? LQ_TILE.CAVE_EXIT_LANDING : Tile.from(world.position).translate(0, 2);
                return true;
            })
        ];
        try {
            const snap = { ...snapshot(), tile: world.position, stage: LQ_STAGE.RECEIVED_DAGGER };
            expect(await reset.tick(legends, snap, log), reset.reason).toBe(true);
            expect(world.position).toEqual(LQ_TILE.JUNGLE_MOUTH);
            expect(world.pack).toContainEqual(dagger);
        } finally {
            for (const spy of spies) spy.mockRestore();
        }
    });

    test('Hero can also leave a partially completed exit when another quest is selected', () => {
        for (const tile of [HERO_TILE.ARROW_SLIT, HERO_TILE.YARD, HERO_TILE.GARDEN, HERO_TILE.KITCHEN_PANEL]) {
            expect(heroquest.resumeAt?.(tile)).toBe(true);
            expect(pocketAt([heroquest], tile)?.leave).toBe(heroquest.exit);
        }
        expect(heroquest.resumeAt?.(HERO_TILE.KITCHEN_DOOR)).toBe(false);
    });

    test('Hero leaves the arrow slit before banking and restores the spare key', async () => {
        const world = new World();
        world.position = HERO_TILE.ARROW_SLIT;
        world.pack = [item(HERO_ID.MISC_KEY, 'Miscellaneous key')];
        const reset = new QuestBankReset(null, world);
        const tile = spyOn(Game, 'tile').mockImplementation(world.tile);
        const door = spyOn(prompts, 'crossTeleportDoor').mockImplementation(async crossing => {
            expect(world.travel).toBe(0);
            if (crossing.id === HERO_LOC.SIDE_DOOR) world.position = HERO_TILE.YARD;
            if (crossing.id === HERO_LOC.KITCHEN_PANEL) world.position = HERO_TILE.KITCHEN_PANEL;
            if (crossing.id === HERO_LOC.KITCHEN_DOOR) world.position = HERO_TILE.KITCHEN_DOOR;
            return crossing.isFar();
        });
        try {
            expect(await reset.tick(heroquest, { ...snapshot(), tile: world.position }, log)).toBe(true);
            expect(world.position).toEqual(HERO_TILE.KITCHEN_DOOR);
            expect(world.pack).toEqual([item(HERO_ID.MISC_KEY, 'Miscellaneous key')]);
        } finally {
            door.mockRestore();
            tile.mockRestore();
        }
    });

    function morttonWalk(pack: RecoveryItem[], onArrival: (pack: RecoveryItem[]) => RecoveryItem[]) {
        const world = new World();
        world.position = { x: 3490, z: 3290, level: 0 };
        world.pack = pack;
        const open = world.openBank.bind(world);
        world.openBank = async () => {
            if (!world.visits) world.pack = onArrival(world.pack);
            return open();
        };
        const snap = { ...snapshot(), tile: world.position, stage: 15, progress: { stage: 15, flags: new Set<string>() } };
        return { world, snap, reset: new QuestBankReset('Swordfish', world) };
    }

    test('Mortton restarts with the surviving rations when a swordfish rots on the bank walk', async () => {
        const kit = [item(590, 'Tinderbox'), item(3412, 'Serum 207 (2)'), item(3410, 'Serum 207 (3)'), item(1511, 'Logs')];
        const pack = [item(995, 'Coins', 30000), ...kit, item(373, 'Swordfish', 3), item(379, 'Lobster', 2)];
        const { world, snap, reset } = morttonWalk(pack, arrived => {
            arrived.find(entry => entry.id === 373)!.count--;
            return [...arrived, item(2959, 'Rotten food')];
        });
        world.bank = [item(379, 'Lobster')];
        const worn = [...world.worn];
        expect(await reset.tick(mortton, snap, log), reset.reason).toBe(true);
        expect(world.pack).toEqual([...kit, item(373, 'Swordfish', 2), item(379, 'Lobster', 2)]);
        expect(world.worn).toEqual(worn);
    });

    test('Mortton keeps the first bank arrival counts across a failed unequip', async () => {
        const pack = [item(3412, 'Serum 207 (2)'), item(373, 'Swordfish'), item(379, 'Lobster', 2)];
        const { world, snap, reset } = morttonWalk(pack, arrived => arrived.filter(entry => entry.id !== 373));
        world.refuseUnequip = true;
        expect(await reset.prepare(mortton, snap, log)).toBe(false);
        expect(world.pack).toEqual([]);
        world.refuseUnequip = false;
        expect(await reset.tick(mortton, snap, log), reset.reason).toBe(true);
        expect(world.pack).toEqual([item(3412, 'Serum 207 (2)'), item(379, 'Lobster', 2)]);
    });

    test('Mortton still requires the exact serum missing at bank arrival', async () => {
        const { world, snap, reset } = morttonWalk([item(3412, 'Serum 207 (2)'), item(373, 'Swordfish')], () => []);
        world.bank = [item(3410, 'Serum 207 (3)')];
        expect(await reset.tick(mortton, snap, log)).toBe(false);
        expect(reset.reason).toContain('cannot restore quest item Serum 207 (2)');
        world.bank.push(item(3412, 'Serum 207 (2)'));
        expect(await reset.tick(mortton, snap, log)).toBe(true);
        expect(world.pack).toEqual([item(3412, 'Serum 207 (2)')]);
    });

    test('Underground Pass restores the spade without a toad that disappeared before banking', async () => {
        const world = new World();
        world.position = { x: 2655, z: 3283, level: 0 };
        world.pack = [item(2875, 'Bloated toad'), item(952, 'Spade')];
        world.worn = [];
        const open = world.openBank.bind(world);
        world.openBank = async () => {
            world.pack = world.pack.filter(entry => entry.id !== 2875);
            return open();
        };
        const reset = new QuestBankReset(null, world);
        const snap = { ...snapshot(), tile: world.position, stage: 0, progress: { stage: 0, flags: new Set(['started']) } };
        expect(await reset.prepare(upass, snap, log)).toBe(true);
        const supplies = reset.supplies;
        const restored = await reset.restore(log);
        expect(restored, reset.reason).toBe(true);
        expect(supplies).toEqual([{ item: 'Spade', id: 952, count: 1 }]);
        expect(world.pack).toEqual([item(952, 'Spade')]);
    });

    test('banks the entire loadout and restores exact quest IDs and equipped stack quantities', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        expect(world.pack).toEqual([]);
        expect(world.worn).toEqual([]);
        expect(world.bank.map(item => item.id)).toEqual([779, 780, 605, 1436, 1333, 882]);
        expect(await reset.restore(log)).toBe(true);
        expect(world.pack).toEqual([item(779, 'Crest part'), item(780, 'Crest part'), item(605, 'Bone key')]);
        expect(world.worn).toEqual([item(1333, 'Rune scimitar'), item(882, 'Bronze arrow', 100)]);
        expect(reset.pending).toBe(false);
    });

    test('restores Boots of lightness through their bank and worn forms', async () => {
        const world = new World();
        world.worn = [item(89, 'Boots of lightness')];
        const unequip = world.unequip.bind(world);
        world.unequip = async id => {
            if (!(await unequip(id))) return false;
            world.pack.find(row => row.id === 89)!.id = 88;
            return true;
        };
        const equip = world.equip.bind(world);
        world.equip = async id => {
            if (!(await equip(id))) return false;
            world.worn.find(row => row.id === 88)!.id = 89;
            return true;
        };
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        expect(reset.supplies).toContainEqual({ item: 'Boots of lightness', id: 88, count: 1 });
        expect(await reset.restore(log)).toBe(true);
        expect(world.worn).toEqual([item(89, 'Boots of lightness')]);
    });

    test('restores worn items in one batch and captures stock before closing the bank', async () => {
        const world = new World();
        world.worn.push(item(1189, 'Bronze kiteshield'), item(1129, 'Leather body'));
        const reset = new QuestBankReset(null, world);
        let observed = false;
        expect(await reset.tick(moduleFor(), snapshot(), log, () => { observed = world.open; })).toBe(true);
        expect(observed).toBe(true);
        expect(world.visits).toBe(3);
        expect(world.worn).toHaveLength(4);
    });

    test('retries a partial equipment batch without withdrawing the first item again', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        const original = world.withdraw.bind(world);
        let refuseArrows = true;
        const drawn: number[] = [];
        world.withdraw = async (id, qty) => {
            if (id === 882 && refuseArrows) return false;
            drawn.push(id);
            return original(id, qty);
        };
        expect(await reset.restore(log)).toBe(false);
        refuseArrows = false;
        expect(await reset.restore(log)).toBe(true);
        expect(drawn.filter(id => id === 1333)).toEqual([1333]);
        expect(world.worn).toEqual([item(1333, 'Rune scimitar'), item(882, 'Bronze arrow', 100)]);
    });

    test('retries a shield from the backpack before reopening the bank for supplies', async () => {
        const world = new World();
        world.worn.push(item(1197, 'Mithril kiteshield'));
        const reset = new QuestBankReset(null, world);
        const equip = world.equip.bind(world);
        const visits: number[] = [];
        world.equip = async id => {
            if (id === 1197) {
                visits.push(world.visits);
                if (visits.length === 1) return false;
            }
            return equip(id);
        };
        expect(await reset.tick(moduleFor(), snapshot(), log)).toBe(false);
        expect(world.pack).toContainEqual(item(1197, 'Mithril kiteshield'));
        expect(await reset.restore(log)).toBe(true);
        expect(visits).toEqual([2, 2]);
        expect(world.worn).toContainEqual(item(1197, 'Mithril kiteshield'));
    });

    test('Trio reset restores the current recipe and six mixed food portions', async () => {
        const world = new World();
        world.pack = [item(946, 'Knife'), item(303, 'Small fishing net'), item(3166, 'Monkey corpse'),
            item(401, 'Seaweed'), item(1891, 'Cake', 4), item(1893, '2/3 cake', 4)];
        const snap = { ...snapshot(), progress: { stage: 3, flags: new Set(['lubufu:31', 'tiadeche:4', 'tamayu:4', 'tinsay:4']) } };
        const reset = new QuestBankReset('Cake', world);
        expect(await reset.tick(tbwt, snap, log)).toBe(true);
        expect(world.pack).toEqual([item(3166, 'Monkey corpse'), item(401, 'Seaweed'), item(1891, 'Cake', 4), item(1893, '2/3 cake', 2)]);
        expect(world.worn).toEqual([item(1333, 'Rune scimitar'), item(882, 'Bronze arrow', 100)]);
        expect(world.bank.find(item => item.id === 946)?.count).toBe(1);
    });

    test('reports original exact-ID supplies across backpack and worn stacks for replenishment', async () => {
        const world = new World();
        world.pack.push(item(882, 'Bronze arrow', 50), item(995, 'Coins', 50000), item(99999, null));
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        expect(reset.supplies).toEqual([
            { item: 'Crest part', id: 779, count: 1 }, { item: 'Crest part', id: 780, count: 1 },
            { item: 'Bone key', id: 605, count: 1 }, { item: 'Bronze arrow', id: 882, count: 150 },
            { item: '#99999', id: 99999, count: 1 }, { item: 'Rune scimitar', id: 1333, count: 1 }
        ]);
    });

    test('does not require training expenses to be returned to the original coin stack', async () => {
        const world = new World();
        world.pack.push(item(995, 'Coins', 50000));
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        world.bank.find(item => item.id === 995)!.count = 1000;
        expect(await reset.restore(log)).toBe(true);
        expect(world.pack.some(item => item.id === 995)).toBe(false);
        expect(reset.pending).toBe(false);
        expect(reset.supplies).toEqual([]);
    });

    test('keeps the original snapshot across a partial deposit and a failed restore', async () => {
        const world = new World();
        world.refuseUnequip = true;
        const reset = new QuestBankReset(null, world);
        expect(await reset.tick(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.pending).toBe(true);
        expect(world.pack).toEqual([]);
        world.refuseUnequip = false;
        world.refuseWithdraw = true;
        expect(await reset.tick(moduleFor(), snapshot(), log)).toBe(false);
        world.refuseWithdraw = false;
        expect(await reset.tick(moduleFor(), snapshot(), log)).toBe(true);
        expect(world.pack.map(item => item.id)).toEqual([779, 780, 605]);
        expect(world.worn).toEqual([item(1333, 'Rune scimitar'), item(882, 'Bronze arrow', 100)]);
    });

    test('banks child equipment and inventory before restoring the quest loadout', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        world.pack = [item(1436, 'Rune essence', 28)];
        world.worn = [item(1265, 'Bronze pickaxe')];
        expect(await reset.restore(log)).toBe(true);
        expect(world.worn.map(item => item.id)).toEqual([1333, 882]);
        expect(world.pack.map(item => item.id)).toEqual([779, 780, 605]);
    });

    test('does not report a successful deposit when the bank backpack still holds items', async () => {
        const world = new World();
        world.refuseDeposit = true;
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.banked).toBe(false);
        expect(world.worn.length).toBe(2);
    });

    test('requires a ready bank backpack before removing equipment', async () => {
        const world = new World();
        world.sideReady = false;
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(world.deposits).toBe(0);
        expect(world.worn.length).toBe(2);
    });

    test.each([431, 723, 724, 725, 726])('refuses travel with fragile quest object %i', async id => {
        const world = new World();
        world.pack.push(item(id, 'Quest object'));
        const reset = new QuestBankReset(null, world);
        expect(await reset.tick(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.reason).toMatch(/rum|bowl/i);
        expect(world.travel).toBe(0);
        expect(reset.pending).toBe(false);
    });

    test('refuses a bank walk out of a quest pocket without a safe exit', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        expect(await reset.tick(moduleFor({ resumeAt: () => true }), snapshot(), log)).toBe(false);
        expect(reset.reason).toMatch(/exit/i);
        expect(world.travel).toBe(0);
    });

    test('does not treat a successful recovery action as proof that the quest pocket was exited', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        const module = moduleFor({ resumeAt: () => true, recover: () => ({ kind: 'custom', name: 'rescue', run: async () => true }) });
        expect(await reset.tick(module, snapshot(), log)).toBe(false);
        expect(world.travel).toBe(0);
    });

    test('runs an explicit exit before attempting any bank travel', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        const module = moduleFor({ resumeAt: tile => tile.x === 3200, exit: async () => { world.position.x = 3201; return true; } });
        expect(await reset.tick(module, snapshot(), log)).toBe(true);
        expect(world.position.x).toBe(3201);
    });

    test('does not run an end-of-quest exit when preparing an unstarted quest in the open', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        const module = moduleFor({ exit: async () => { throw new Error('end-of-quest exit'); } });
        expect(await reset.prepare(module, { ...snapshot(), journal: 'notStarted' }, log)).toBe(true);
    });

    test('does not run an end-of-quest exit for an in-progress quest on the surface', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        const module = moduleFor({ exit: async () => { throw new Error('end-of-quest exit'); } });
        expect(await reset.prepare(module, snapshot(), log)).toBe(true);
    });

    test('verifies an exit actually left the protected quest area', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        expect(await reset.prepare(moduleFor({ resumeAt: () => true, exit: async () => true }), snapshot(), log)).toBe(false);
        expect(world.travel).toBe(0);
        expect(reset.pending).toBe(false);
    });

    test('does not repeat quest exits after a partial bank reset', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        world.position.z = 9600;
        let exits = 0;
        const module = moduleFor({ exit: async () => ++exits === 1 });
        world.refuseUnequip = true;
        expect(await reset.prepare(module, snapshot(), log)).toBe(false);
        world.refuseUnequip = false;
        expect(await reset.tick(module, snapshot(), log)).toBe(true);
        expect(world.pack.map(item => item.id)).toEqual([779, 780, 605]);
    });

    test('marks combat, a missing snapshot and a missing tile as refusals that clear, and a permanent one as not', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        world.combat = true;
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.refusal).toBe('combat');
        world.combat = false;
        world.inventory = (() => null) as unknown as typeof world.inventory;
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.refusal).toBe('snapshot');
        world.inventory = () => world.pack;
        world.tile = (() => null) as unknown as typeof world.tile;
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.refusal).toBe('tile');
        world.tile = () => world.position;
        world.pack.push(item(431, 'Karamja rum'));
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.refusal).toBeNull();
        world.pack.pop();
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        world.combat = true;
        expect(await reset.restore(log)).toBe(false);
        expect(reset.refusal).toBe('combat');
        world.combat = false;
        expect(await reset.restore(log)).toBe(true);
        expect(reset.refusal).toBeNull();
    });

    test('a retreat in combat walks to the bank once and leaves it closed, so the account can still eat', async () => {
        const world = new World();
        world.combat = true;
        const reset = new QuestBankReset(null, world);
        for (let i = 0; i < 3; i++) {
            expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
            expect(await reset.retreat(moduleFor(), log)).toBe('bank');
        }
        expect(world.travel).toBe(1);
        expect(world.open).toBe(false);
        expect(world.deposits).toBe(0);
        world.position = { x: 3300, z: 3200, level: 0 };
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(await reset.retreat(moduleFor(), log)).toBe('bank');
        expect(world.travel).toBe(2);
    });

    test('a bank left open on arrival is closed once the attacker catches up', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        expect(await reset.retreat(moduleFor(), log)).toBe('bank');
        expect(world.open).toBe(true);
        world.combat = true;
        expect(await reset.retreat(moduleFor(), log)).toBe('bank');
        expect(world.open).toBe(false);
        expect(world.travel).toBe(1);
    });

    test('has unpacked the account from its first deposit until the loadout is back', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        const open = world.openBank.bind(world);
        world.openBank = async () => false;
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.pending).toBe(true);
        expect(reset.unpacked).toBe(false);
        world.openBank = open;
        world.refuseUnequip = true;
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(false);
        expect(reset.banked).toBe(false);
        expect(reset.unpacked).toBe(true);
        world.refuseUnequip = false;
        expect(await reset.prepare(moduleFor(), snapshot(), log)).toBe(true);
        expect(reset.unpacked).toBe(true);
        expect(await reset.restore(log)).toBe(true);
        expect(reset.unpacked).toBe(false);
    });

    test('a retreat in combat takes the declared exit, and never walks to a bank out of an area without one', async () => {
        const world = new World();
        world.combat = true;
        const inside = (tile: { x: number }): boolean => tile.x === 3200;
        const reset = new QuestBankReset(null, world);
        expect(await reset.retreat(moduleFor({ resumeAt: inside }), log)).toBe('blocked');
        expect(reset.reason).toContain('explicit safe exit');
        expect(reset.refusal).toBeNull();
        expect(world.travel).toBe(0);
        expect(await reset.retreat(moduleFor({ resumeAt: inside, exit: async () => true }), log)).toBe('blocked');
        expect(world.travel).toBe(0);
        expect(await reset.retreat(moduleFor({ resumeAt: inside, exit: async () => { world.position.x = 3201; return true; } }), log)).toBe('bank');
        expect(world.position.x).toBe(3201);
        expect(world.travel).toBe(1);
    });

    test('a retreat in combat carries no fragile quest object off', async () => {
        const world = new World();
        world.combat = true;
        world.pack.push(item(431, 'Karamja rum'));
        const reset = new QuestBankReset(null, world);
        expect(await reset.retreat(moduleFor(), log)).toBe('blocked');
        expect(reset.reason).toContain('Karamja rum');
        expect(world.travel).toBe(0);
    });

    test('a retreat through areas left one at a time is under way until the last of them', async () => {
        const world = new World();
        world.combat = true;
        world.position.z = 3202;
        const module = moduleFor({
            resumeAt: tile => tile.z > 3200,
            recover: tile => tile.z > 3200 ? { kind: 'custom', name: 'leave this area', run: async () => true } : null
        });
        world.runStep = async () => { world.position = { ...world.position, z: world.position.z - 1 }; return true; };
        const reset = new QuestBankReset(null, world);
        expect(await reset.retreat(module, log)).toBe('underway');
        expect(world.travel).toBe(0);
        expect(await reset.retreat(module, log)).toBe('bank');
        expect(world.travel).toBe(1);
    });

    test('a retreat says when the walk to the bank or the way out failed, and waits for a pack not read yet', async () => {
        const world = new World();
        world.combat = true;
        const reset = new QuestBankReset(null, world);
        world.openBank = async () => { world.travel++; return false; };
        expect(await reset.retreat(moduleFor(), log)).toBe('walkFailed');
        expect(world.travel).toBe(1);
        expect(await reset.retreat(moduleFor({ resumeAt: () => true, exit: async () => false }), log)).toBe('exitFailed');
        world.runStep = async () => false;
        expect(await reset.retreat(moduleFor({ recover: () => ({ kind: 'custom', name: 'climb out', run: async () => false }) }), log)).toBe('exitFailed');
        world.inventory = (() => null) as unknown as typeof world.inventory;
        expect(await reset.retreat(moduleFor(), log)).toBe('underway');
        expect(world.travel).toBe(1);
    });

    test('a retreat while the loadout is banked goes straight to the bank, not out by the quest exit', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        const module = moduleFor({ exit: async () => { throw new Error('end-of-quest exit'); } });
        expect(await reset.prepare(module, snapshot(), log)).toBe(true);
        world.combat = true;
        world.position = { x: 3200, z: 9600, level: 0 };
        const before = world.travel;
        expect(await reset.retreat(module, log)).toBe('bank');
        expect(world.travel).toBe(before + 1);
    });

    test('propagates cancellation and retains restoration state', async () => {
        const world = new World();
        const reset = new QuestBankReset(null, world);
        const abort = new Error('Aborted');
        world.depositAll = async () => { throw abort; };
        await expect(reset.prepare(moduleFor(), snapshot(), log)).rejects.toBe(abort);
        expect(reset.pending).toBe(true);
    });
});

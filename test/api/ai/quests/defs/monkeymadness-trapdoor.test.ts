import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { reader, type InvItemSnapshot, type LocSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { MM_LOC, MM_OBJ, MM_TILE, inTempleBasement, onAtoll } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import { smithLeg } from '#/bot/api/ai/quests/defs/monkeymadness/atoll.js';
import { WalkOut } from '#/bot/api/ai/quests/exec/walkout.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';

const LOBSTER = 379;
const BASEMENT = new Tile(2807, 9201, 0);
const FLAMES = new Tile(2809, 9208, 0);
const ROPE_TOP = new Tile(2806, 2784, 0);
const VARROCK = new Tile(3213, 3424, 0);
const DOWN = ['Open', 'Climb-down'];
const SMITHED = ['smith', 'string', 'Climb'];

interface Visit {
    /** The clicks on the trapdoor, counted from 0, that the server reads while a dose holds the player. */
    dropped?: readonly number[];
    /** The tick the trapdoor shuts at. */
    openUntil?: number;
    /** Ticks from the climb's click to its landing. */
    climb?: number;
    food?: number;
    hp?: number;
    /** Where the leg finds the account. */
    from?: Tile;
    /** The run energy it has there; a percent comes back every 6 ticks it stands still. */
    energy?: number;
    /** The walks to the trapdoor's stand that the guards' bodies stop halfway. */
    blocked?: number;
    /** The food each stopped walk costs. */
    bites?: number;
    /** The tick a guard's hit lands at. */
    hitAt?: number;
}

/** Between the stage and the trapdoor, among its guards. */
const HALFWAY = new Tile(2803, 2784, 0);

afterEach(() => mock.restore());

/** The trapdoor, the flames and the rope as mm_temple.rs2 and quest_mm.rs2 have them; a click on a held player is dropped. */
function server({
    dropped = [], openUntil = 0, climb = 4, food = 8, hp = 1, from = MM_TILE.templeTrapStand, energy = 100, blocked = 0, bites = 0, hitAt = -1
}: Visit = {}) {
    const pack: number[] = [MM_OBJ.ENCHANTED_BAR, MM_OBJ.MOULD, MM_OBJ.BALL_OF_WOOL, ...Array.from({ length: food }, () => LOBSTER)];
    const state = {
        tick: 0, tile: from, heldUntil: 0, openUntil, landedAt: 0, clicks: 0, casts: 0, hp, energy, approaches: [] as number[], did: [] as string[]
    };
    let due: { at: number; run: () => void }[] = [];
    const wait = (ticks: number): void => {
        for (let i = 0; i < ticks; i++) {
            state.tick++;
            if (state.tick % 6 === 0) state.energy = Math.min(100, state.energy + 1);
            if (state.tick === hitAt) state.hp -= 0.2;
            const now = due.filter(event => event.at <= state.tick);
            due = due.filter(event => event.at > state.tick);
            for (const event of now) event.run();
        }
    };
    const act = (what: string, ticks: number, held: number, run: () => void): boolean => {
        if (state.tick < state.heldUntil) return true;
        state.did.push(what);
        state.heldUntil = state.tick + held;
        due.push({ at: state.tick + ticks, run });
        return true;
    };
    const swap = (from: number, to: number): void => { pack[pack.indexOf(from)] = to; };
    const locs = (): { id: number; tile: Tile; ops: string[] }[] => {
        if (inTempleBasement(state.tile)) return [{ id: MM_LOC.FIREWALL, tile: FLAMES, ops: [] }, { id: MM_LOC.ROPE_TEMPLE, tile: MM_TILE.templeRope, ops: ['Climb'] }];
        if (!onAtoll(state.tile)) return [];
        return state.tick < state.openUntil
            ? [{ id: MM_LOC.TEMPLE_TRAPDOOR_OPEN, tile: MM_TILE.templeTrapdoor, ops: ['Climb-down', 'Close'] }]
            : [{ id: MM_LOC.TEMPLE_TRAPDOOR, tile: MM_TILE.templeTrapdoor, ops: ['Open'] }];
    };
    spyOn(performance, 'now').mockImplementation(() => state.tick * 600);
    spyOn(Execution, 'delay').mockImplementation(async ms => wait(Math.ceil(ms / 600)));
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => wait(ticks));
    spyOn(Execution, 'delayUntil').mockImplementation(async (done, ms = 6000) => {
        for (let left = Math.ceil(ms / 600); left > 0 && !done(); left--) wait(1);
        return done();
    });
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(reader, 'worldTile').mockImplementation(() => state.tile);
    spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 });
    spyOn(reader, 'chatContinueComId').mockReturnValue(-1);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'inventory').mockImplementation(() => pack.map(
        (id, slot): InvItemSnapshot => ({ slot, id, name: `${id}`, count: 1, ops: id === LOBSTER ? ['Eat'] : [], comId: 1 })));
    spyOn(reader, 'equipment').mockReturnValue([]);
    spyOn(reader, 'npcs').mockReturnValue([]);
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x, lz: z }));
    spyOn(reader, 'locs').mockImplementation(() => locs().map(
        ({ id, tile, ops }): LocSnapshot => ({ id, typecode: id, name: 'Trapdoor', ops, tile, distance: tile.distanceTo(state.tile) })));
    spyOn(Skills, 'hpFraction').mockImplementation(() => state.hp);
    spyOn(Game, 'energy').mockImplementation(() => state.energy);
    spyOn(Prayer, 'max').mockReturnValue(52);
    spyOn(Prayer, 'points').mockReturnValue(40);
    spyOn(Prayer, 'active').mockReturnValue(true);
    spyOn(Prayer, 'set').mockResolvedValue(true);
    spyOn(Input, 'heldOp').mockImplementation(id => act('Eat', 1, 0, () => {
        pack.splice(pack.indexOf(id), 1);
        state.hp += 0.2;
    }));
    spyOn(Input, 'interactLoc').mockImplementation((_x, _z, id) => {
        if (id === MM_LOC.ROPE_TEMPLE) return act('Climb', 3, 3, () => { state.tile = ROPE_TOP; });
        if (dropped.includes(state.clicks++)) return true;
        if (id === MM_LOC.TEMPLE_TRAPDOOR) return act('Open', 1, 1, () => { state.openUntil = state.tick + 500; });
        return act('Climb-down', climb, climb + 5, () => {
            state.tile = BASEMENT;
            state.landedAt = state.tick;
        });
    });
    spyOn(Input, 'useItemOnLoc').mockImplementation(id => act('smith', 7, 7, () => {
        state.tile = new Tile(FLAMES.x, FLAMES.z - 1, 0);
        swap(id, MM_OBJ.AMULET_UNSTRUNG);
    }));
    spyOn(Input, 'useItemOnItem').mockImplementation(() => act('string', 1, 1, () => {
        swap(MM_OBJ.AMULET_UNSTRUNG, MM_OBJ.AMULET);
        pack.splice(pack.indexOf(MM_OBJ.BALL_OF_WOOL), 1);
    }));
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        const to = Tile.from(dest);
        const approach = to.equals(MM_TILE.templeTrapStand);
        if (approach) state.approaches.push(state.energy);
        wait(3);
        const stopped = approach && state.approaches.length <= blocked;
        for (let i = 0; stopped && i < bites; i++) pack.splice(pack.indexOf(LOBSTER), 1);
        state.tile = stopped ? HALFWAY : to;
        return !stopped;
    });
    spyOn(WalkOut, 'teleportOut').mockImplementation(async () => {
        state.casts++;
        wait(3);
        state.tile = VARROCK;
        return true;
    });
    return state;
}

const quiet = (): void => {};

describe("the way round the trapdoor's guards", () => {
    test('is begun at once with run energy left', async () => {
        const state = server({ from: MM_TILE.templeTrapStage, energy: 60 });
        expect(await smithLeg(quiet)).toBe(true);
        expect(state.approaches).toEqual([60]);
        expect(state.landedAt * 0.6).toBeLessThan(12);
    });

    test('waits at the stage for the run energy it takes', async () => {
        const state = server({ from: MM_TILE.templeTrapStage, energy: 4 });
        expect(await smithLeg(quiet)).toBe(true);
        expect(state.approaches).toEqual([25]);
        expect(state.did).toEqual([...DOWN, ...SMITHED]);
    });

    test('is begun with less when a hit lands on the wait', async () => {
        const state = server({ from: MM_TILE.templeTrapStage, energy: 4, hitAt: 12 });
        expect(await smithLeg(quiet)).toBe(true);
        expect(state.approaches).toEqual([6]);
    });

    test('is tried again from the stage after the guards stopped it', async () => {
        const state = server({ from: MM_TILE.templeTrapStage, blocked: 1, bites: 2 });
        expect(await smithLeg(quiet)).toBe(true);
        expect(state.approaches).toHaveLength(2);
        expect(state.did).toEqual([...DOWN, ...SMITHED]);
    });

    test.each([
        { what: 'the second try', visit: { blocked: 5 }, tries: 2 },
        { what: 'a try that cost three pieces of food', visit: { blocked: 5, bites: 3 }, tries: 1 },
        { what: 'a try that left the food under the floor', visit: { blocked: 5, bites: 2, food: 5 }, tries: 1 }
    ])('is given up after $what, and the account teleports off', async ({ visit, tries }) => {
        const state = server({ from: MM_TILE.templeTrapStage, ...visit });
        expect(await smithLeg(quiet)).toBe(false);
        expect(state.approaches).toHaveLength(tries);
        expect(state.clicks).toBe(0);
        expect(state.casts).toBe(1);
        expect(onAtoll(state.tile)).toBe(false);
    });
});

describe("the temple's trapdoor", () => {
    test('is opened and climbed down once, and the bar waits for the landing to let the account go', async () => {
        const state = server();
        expect(await smithLeg(quiet)).toBe(true);
        expect(state.did).toEqual([...DOWN, ...SMITHED]);
        expect(state.clicks).toBe(2);
        expect(state.casts).toBe(1);
    });

    test.each([{ what: 'Open', dropped: [0] }, { what: 'Climb-down', dropped: [1] }, { what: 'Open and one Climb-down', dropped: [0, 2] }])('is clicked again within seconds of a dropped $what', async ({ dropped }) => {
        const state = server({ dropped });
        expect(await smithLeg(quiet)).toBe(true);
        expect(state.did).toEqual([...DOWN, ...SMITHED]);
        expect(state.landedAt * 0.6).toBeLessThan(12);
    });

    test('is opened again when it shut before the climb', async () => {
        const state = server({ dropped: [0], openUntil: 5 });
        expect(await smithLeg(quiet)).toBe(true);
        expect(state.did).toEqual([...DOWN, ...SMITHED]);
    });

    test('takes the account down though the landing comes after the second click', async () => {
        const state = server({ climb: 9 });
        expect(await smithLeg(quiet)).toBe(true);
        expect(state.did).toEqual([...DOWN, ...SMITHED]);
        expect(state.clicks).toBe(3);
    });

    test('is given up after three tries, and the account teleports off', async () => {
        const state = server({ dropped: Array.from({ length: 20 }, (_, i) => i) });
        expect(await smithLeg(quiet)).toBe(false);
        expect(state.clicks).toBe(3);
        expect(state.casts).toBe(1);
        expect(onAtoll(state.tile)).toBe(false);
    });

    test('gets no second click with the food under the floor', async () => {
        const state = server({ dropped: [0], food: 3 });
        expect(await smithLeg(quiet)).toBe(false);
        expect(state.clicks).toBe(1);
        expect(state.casts).toBe(1);
    });

    test('is clicked with the upkeep still running beside the guards', async () => {
        const state = server({ hp: 0.5 });
        expect(await smithLeg(quiet)).toBe(true);
        expect(state.did).toEqual(['Eat', ...DOWN, ...SMITHED]);
    });
});

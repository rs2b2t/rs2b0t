import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { reader, type InvItemSnapshot, type LocSnapshot, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { MM_STAGE, MM_TILE, inAtoll, inAway, inCrackCave, inHangarOld } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import { leaveIslands, teleportSpot } from '#/bot/api/ai/quests/defs/monkeymadness/atoll.js';
import { decideMonkeyMadness } from '#/bot/api/ai/quests/defs/monkeymadness/index.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { WalkOut } from '#/bot/api/ai/quests/exec/walkout.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';

const ARENA = new Tile(2702, 9173, 1);
const CAVES = new Tile(2696, 9210, 0);
const CRACK_CAVE = new Tile(2415, 9908, 0);
const VILLAGE = new Tile(2712, 2784, 0);
const VARROCK = new Tile(3213, 3424, 0);
const BACKPACK_MONKEY = 4033;
const SHUT = 4735;
const OPEN = 4739;
const CRACK = 4734;
const LOCS = [{ id: SHUT, tile: new Tile(2696, 9213, 1), op: 'Open' }, { id: CRACK, tile: new Tile(2715, 9185, 0), op: 'Enter' }];

afterEach(() => mock.restore());

/** The way out of the arena as mm_demon.rs2 has it; a landing holds the player, and a click in that time is dropped. */
function server(start: Tile, refused: (at: Tile) => boolean = () => false, pack: readonly number[] = []) {
    const state = { tick: 0, tile: start, heldUntil: 0, open: false, asked: false, casts: [] as string[], did: [] as (number | string)[] };
    let due: { at: number; run: () => void }[] = [];
    const wait = (ticks: number): void => {
        for (let i = 0; i < ticks; i++) {
            state.tick++;
            const now = due.filter(event => event.at <= state.tick);
            due = due.filter(event => event.at > state.tick);
            for (const event of now) event.run();
        }
    };
    const after = (ticks: number, run: () => void): void => { due.push({ at: state.tick + ticks, run }); };
    const land = (tile: Tile, hold: number): void => {
        state.tile = tile;
        state.heldUntil = state.tick + hold;
    };
    const click = (what: number): boolean => {
        if (state.tick < state.heldUntil) return true;
        state.did.push(what);
        if (what === SHUT) after(1, () => { state.open = true; });
        if (what === OPEN) after(4, () => land(CAVES, 5));
        if (what === CRACK) after(4, () => land(CRACK_CAVE, 5));
        return true;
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
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'inventory').mockReturnValue(pack.map((id, slot): InvItemSnapshot => ({ slot, id, name: 'Monkey', count: 1, ops: [], comId: 1 })));
    spyOn(reader, 'equipment').mockReturnValue([]);
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x, lz: z }));
    spyOn(reader, 'locs').mockImplementation(() => LOCS.filter(loc => loc.tile.level === state.tile.level && loc.tile.distanceTo(state.tile) < 50).map(
        ({ id, tile, op }): LocSnapshot => {
            const now = id === SHUT && state.open ? OPEN : id;
            return { id: now, typecode: now, name: 'Trapdoor', ops: [op], tile, distance: tile.distanceTo(state.tile) };
        }));
    spyOn(reader, 'npcs').mockImplementation(() => inCrackCave(state.tile) ? [{
        index: 3, id: 1468, anim: -1, name: 'Bonzara', level: 0, size: 1, tile: MM_TILE.bonzara, distance: 2, ops: ['Talk-to'], inCombat: false, health: 0,
        totalHealth: 0, faceEntity: -1
    } satisfies NpcSnapshot] : []);
    spyOn(Input, 'interactLoc').mockImplementation((_x, _z, id) => click(id));
    spyOn(Reach, 'entityOp').mockImplementation(async () => { state.asked = true; return 'done'; });
    spyOn(ChatDialog, 'isOpen').mockImplementation(() => state.asked);
    spyOn(ChatDialog, 'options').mockImplementation(() => state.asked ? ['Yes', 'No'] : []);
    spyOn(ChatDialog, 'chooseOption').mockImplementation(async option => {
        state.did.push(`${option}`);
        state.asked = false;
        if (option === 'Yes') after(5, () => land(VILLAGE, 3));
        return true;
    });
    spyOn(Traversal, 'walkResilient').mockImplementation(async dest => {
        wait(5);
        if (state.tile.distanceTo(dest) >= 60) return false;
        state.tile = Tile.from(dest);
        return true;
    });
    spyOn(WalkOut, 'teleportOut').mockImplementation(async () => {
        const dropped = state.tick < state.heldUntil;
        state.casts.push(dropped ? 'dropped' : `${state.tile}`);
        const lands = !dropped && !refused(state.tile);
        wait(lands ? 3 : 14);
        if (lands) state.tile = VARROCK;
        return lands;
    });
    return state;
}

const quiet = (): void => {};

describe("the cave behind the arena's crack", () => {
    test.each([{ at: CRACK_CAVE }, { at: MM_TILE.bonzara }, { at: new Tile(2413, 9912, 0) }, { at: new Tile(2418, 9909, 0) }])('is no part of the hangar at $at', ({ at }) => {
        expect(inCrackCave(at)).toBe(true);
        expect(inHangarOld(at)).toBe(false);
        expect(inAway(at)).toBe(true);
    });

    test.each([{ at: MM_TILE.daeroOldHangar }, { at: MM_TILE.controlPanel }, { at: MM_TILE.bunkerOld }])('leaves the hangar its own floor at $at', ({ at }) => {
        expect(inHangarOld(at)).toBe(true);
        expect(inCrackCave(at)).toBe(false);
    });
});

describe('the way home', () => {
    test.each([
        { from: ARENA, spot: "the demon's arena", monkey: "the demon's arena" },
        { from: CAVES, spot: "the demon's arena", monkey: "the demon's arena" },
        { from: CRACK_CAVE, spot: "the crack's cave", monkey: "the crack's cave" },
        { from: VILLAGE, spot: 'the village', monkey: null },
        { from: MM_TILE.atollLumdo, spot: null, monkey: null },
        { from: MM_TILE.daeroOldHangar, spot: null, monkey: null },
        { from: VARROCK, spot: null, monkey: null }
    ])('starts with a teleport from $spot at $from', ({ from, spot, monkey }) => {
        expect(teleportSpot(from, false)).toBe(spot);
        expect(teleportSpot(from, true)).toBe(monkey);
    });

    test.each([{ from: ARENA }, { from: CAVES }, { from: CRACK_CAVE }])('is one teleport from $from, with no trapdoor and no crack', async ({ from }) => {
        const state = server(from);
        expect(await leaveIslands(quiet)).toBe(true);
        expect(state.casts).toEqual([`${from}`]);
        expect(state.did).toEqual([]);
    });

    test('goes by the trapdoor, the crack and Bonzara when no teleport lands there, and tries one again from each new place', async () => {
        const state = server(ARENA, at => !inAtoll(at));
        expect(await leaveIslands(quiet)).toBe(true);
        expect(state.did).toEqual([SHUT, OPEN, CRACK, 'Yes']);
        expect(state.casts).toEqual([`${ARENA}`, `${CRACK_CAVE}`, `${VILLAGE}`]);
    });

    test('sends no teleport with the zoo monkey in the pack', async () => {
        const state = server(CRACK_CAVE, undefined, [BACKPACK_MONKEY]);
        await leaveIslands(quiet);
        expect(state.did).toEqual(['Yes']);
        expect(state.casts).toEqual([]);
    });

    test.each([{ stage: MM_STAGE.REPORT }, { stage: MM_STAGE.REWARD }, { stage: MM_STAGE.TRAINING }])('comes before the reward at stage $stage', ({ stage }) => {
        for (const tile of [ARENA, CAVES, CRACK_CAVE]) {
            const snap: QuestSnapshot = {
                journal: 'inProgress', inv: new Map(), worn: new Set(), noProgress: 0, bankCoins: 0, invIds: new Map([[379, 8]]), freeSlots: 10, tile,
                progress: { stage, flags: new Set() }
            };
            expect(decideMonkeyMadness(snap)).toMatchObject({ kind: 'custom', name: 'Monkey Madness: home from the arena' });
        }
    });
});

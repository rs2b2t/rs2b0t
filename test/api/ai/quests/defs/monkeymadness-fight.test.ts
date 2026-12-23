import { afterEach, expect, mock, spyOn, test } from 'bun:test';

import { actions, reader, type InvItemSnapshot, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { arenaLeg, demonLeg } from '#/bot/api/ai/quests/defs/monkeymadness/demon.js';
import { WalkOut } from '#/bot/api/ai/quests/exec/walkout.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { ITEMS_BY_ID } from '#/bot/data/itemIndex.js';
import { itemName } from '#/bot/data/itemName.js';
import { Input } from '#/bot/input/Input.js';

const SIGIL = 4035;
const BOW = 861;
const RUNE_ARROW = 892;
const PLATEBODY = 1127;
const KITESHIELD = 1201;
const SCIMITAR = 1333;
const STAFF_OF_FIRE = 1387;
const LOBSTER = 379;
const FLASKS = [2434, 139, 141, 143, 229];
const EXIT = { 563: 2, 556: 6, 554: 2 };
const KIT = { [SIGIL]: 1, [BOW]: 1, [RUNE_ARROW]: 110, ...EXIT, 2434: 2, [LOBSTER]: 8 };
const VARROCK = { x: 3185, z: 3440, level: 0 };
const ARENA = { x: 2702, z: 9173, level: 1 };
const OTHER_CORNER = { x: 2740, z: 9205, level: 1 };
const SELF = 7;
const ME = 32768 + SELF;
const NOBODY = -1;
const LEVELS: Record<string, number> = { ranged: 75, magic: 75, attack: 40, prayer: 43 };

interface Stack { id: number; count: number }
interface Demon { index: number; hp: number; hit: boolean; x: number; z: number; face: number; owned: boolean }

afterEach(() => mock.restore());

const stacks = (id: number): boolean => id === RUNE_ARROW || (id >= 554 && id <= 566);
const slotOf = (id: number): string => ITEMS_BY_ID.get(id)?.slot ?? 'front';

/** The arena's server at Ranged 75: what the account does is in `acts`, in order, and `onTick` is what befalls it. */
function server(pack: Record<number, number>, worn: readonly number[] = [], start = VARROCK) {
    const state = {
        tick: 100, tile: { ...start }, pack: [] as Stack[], worn: new Map<string, Stack>(), points: 43, hp: 71, maxHp: 71, praying: false, mode: 2,
        demons: [] as Demon[], target: -1, nextShot: 0, blow: 3, busyUntil: 0, hungryAt: 0, sigilAt: 0, taken: false, killed: false, interrupted: false,
        acts: [] as string[], said: [] as string[], onTick: () => {}
    };
    const give = (id: number, count: number): void => {
        const stack = stacks(id) ? state.pack.find(item => item.id === id) : undefined;
        if (stack) stack.count += count;
        else if (stacks(id)) state.pack.push({ id, count });
        else for (let i = 0; i < count; i++) state.pack.push({ id, count: 1 });
    };
    for (const [id, count] of Object.entries(pack)) give(Number(id), count);
    for (const id of worn) state.worn.set(slotOf(id), { id, count: 1 });
    let due: (() => void)[] = [];
    const act = (what: string, run: () => void): boolean => {
        if (state.tick < state.busyUntil) return true;
        state.acts.push(what);
        due.push(run);
        return true;
    };
    const spend = (id: number): Stack => state.pack.splice(state.pack.findIndex(item => item.id === id), 1)[0];
    const wear = (id: number): void => {
        const item = spend(id);
        const old = state.worn.get(slotOf(id));
        if (old?.id === id) {
            old.count += item.count;
            return;
        }
        if (old) give(old.id, old.count);
        state.worn.set(slotOf(id), item);
        if (id === SIGIL) state.sigilAt = state.tick + 10;
    };
    const held = (id: number): void => {
        if (id === LOBSTER) {
            if (state.tick < state.hungryAt) return;
            act('eat', () => { spend(id); state.hp = Math.min(state.hp + 12, state.maxHp); state.target = -1; });
            state.hungryAt = state.tick + 3;
        } else if (FLASKS.includes(id)) {
            act('drink', () => { spend(id); give(FLASKS[FLASKS.indexOf(id) + 1], 1); state.points = Math.min(state.points + 17, 43); state.target = -1; });
            state.busyUntil = state.tick + 3;
        } else act(id === SIGIL ? 'sigil' : `on ${itemName(id)}`, () => wear(id));
    };
    const land = (tile: typeof VARROCK): void => {
        state.tile = { ...tile };
        state.demons = [];
        state.target = -1;
    };
    const pass = (): void => {
        state.tick++;
        const now = due;
        due = [];
        for (const run of now) run();
        if (state.praying && state.tick % 5 === 0) state.points--;
        if (state.sigilAt === state.tick) {
            GameMessages.record('The 10th squad sigil begins to shake violently!');
            if (!state.taken) land(ARENA);
        }
        if (state.sigilAt && state.tick === state.sigilAt + 12 && !state.taken) spawn(1);
        const target = state.demons.find(demon => demon.index === state.target);
        const quiver = state.worn.get('quiver');
        if (target && target.hp > 0 && quiver && state.tick >= state.nextShot) {
            if (!target.owned) {
                GameMessages.record('That is not your enemy!');
                state.target = -1;
            } else {
                strike(target);
                if (--quiver.count === 0) state.worn.delete('quiver');
                state.nextShot = state.tick + (state.mode === 1 ? 3 : 4);
            }
        }
        if (state.demons.some(demon => demon.owned && demon.hp > 0) && state.tick % 4 === 0 && !state.praying) state.hp -= 31;
        state.onTick();
    };
    const strike = (target: Demon): void => {
        target.hp = Math.max(target.hp - state.blow, 0);
        target.hit = true;
        if (target.hp > 0) return;
        state.killed = true;
        due.push(() => due.push(() => { state.demons = state.demons.filter(demon => demon !== target); }));
    };
    const spawn = (index: number, over: Partial<Demon> = {}): void => {
        state.demons.push({ index, hp: 170, hit: false, x: state.tile.x - 6, z: state.tile.z, face: ME, owned: true, ...over });
    };
    const snapshot = ({ id, count }: Stack, slot: number, ops: string[]): InvItemSnapshot => ({ slot, id, name: itemName(id), count, ops, comId: 1 });
    const op = (id: number): string => id === LOBSTER ? 'Eat' : FLASKS.includes(id) ? 'Drink' : id === SIGIL || id === PLATEBODY ? 'Wear' : 'Wield';
    const away = (demon: Demon): number => Math.max(Math.abs(demon.x - state.tile.x), Math.abs(demon.z - state.tile.z));

    spyOn(performance, 'now').mockImplementation(() => state.tick * 600);
    spyOn(Execution, 'delayTicks').mockImplementation(async ticks => { for (let i = 0; i < ticks; i++) pass(); });
    spyOn(Execution, 'delayUntil').mockImplementation(async (done, ms = 6000) => {
        for (let left = Math.ceil(ms / 600); left > 0 && !done(); left--) pass();
        return done();
    });
    spyOn(Execution, 'noteProgress').mockImplementation(() => {});
    spyOn(EventSignal, 'pending').mockImplementation(() => state.interrupted);
    spyOn(reader, 'worldTile').mockImplementation(() => state.tile);
    spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 });
    spyOn(reader, 'chatContinueComId').mockReturnValue(-1);
    spyOn(reader, 'bankComId').mockReturnValue(-1);
    spyOn(reader, 'inventorySize').mockReturnValue(28);
    spyOn(reader, 'selfSlot').mockReturnValue(SELF);
    spyOn(reader, 'varp').mockImplementation(varp => varp === 95 ? Number(state.praying) : varp === 43 ? state.mode : 1);
    spyOn(reader, 'inventory').mockImplementation(() => state.pack.map((item, slot) => snapshot(item, slot, [op(item.id)])));
    spyOn(reader, 'equipment').mockImplementation(() => [...state.worn.values()].map((item, slot) => snapshot(item, slot, ['Remove'])));
    spyOn(reader, 'npcs').mockImplementation(() => state.demons.filter(demon => away(demon) <= 15).map((demon): NpcSnapshot => ({
        index: demon.index, id: 1472, anim: -1, name: 'Jungle Demon', level: 195, size: 3, tile: { x: demon.x, z: demon.z, level: 1 }, distance: away(demon),
        ops: [null, 'Attack'], inCombat: false, health: demon.hit ? demon.hp : 0, totalHealth: demon.hit ? 170 : 0, faceEntity: demon.face
    })));
    spyOn(reader, 'toLocal').mockImplementation((x, z) => ({ lx: x, lz: z }));
    spyOn(Skills, 'level').mockImplementation(name => name === 'hitpoints' ? state.maxHp : LEVELS[name] ?? 1);
    spyOn(Skills, 'effective').mockImplementation(name => name === 'prayer' ? state.points : name === 'hitpoints' ? state.hp : Skills.level(name));
    spyOn(Quests, 'status').mockImplementation(() => state.killed ? 'complete' : 'unknown');
    spyOn(Input, 'heldOp').mockImplementation(id => { held(id); return true; });
    spyOn(Input, 'invButton').mockImplementation(id => act(`off ${itemName(id)}`, () => { state.worn.delete(slotOf(id)); give(id, 1); }));
    spyOn(Input, 'interactNpc').mockImplementation(index => act(`attack ${index}`, () => { state.target = index; }));
    spyOn(actions, 'ifButton').mockImplementation(() => act(`prayer ${state.praying ? 'off' : 'on'}`, () => { state.praying = !state.praying; }));
    spyOn(actions, 'walkTo').mockImplementation((x, z) => act('walk', () => { state.tile = { x, z, level: state.tile.level }; state.target = -1; }));
    spyOn(Game, 'setCombatMode').mockImplementation(mode => act(`style ${mode}`, () => { state.mode = mode; }));
    spyOn(Game, 'setAutoRetaliate').mockImplementation(on => act(`retaliate ${on ? 'on' : 'off'}`, () => {}));
    spyOn(Game, 'castOnNpc').mockImplementation(async (spell, npc) => {
        if (state.tick < state.nextShot) return false;
        return act(`${spell} ${npc.index}`, () => {
            for (const [rune, each] of [[560, 1], [556, 4]]) state.pack.find(item => item.id === rune)!.count -= each;
            state.nextShot = state.tick + 5;
            const target = state.demons.find(demon => demon.index === npc.index);
            if (target) strike(target);
        });
    });
    spyOn(WalkOut, 'teleportOut').mockImplementation(async () => act('teleport', () => land(VARROCK)));
    return { state, spawn, land };
}

type Server = ReturnType<typeof server>;

const log = ({ state }: Server) => (line: string): void => { state.said.push(line); };
const count = (acts: readonly string[], what: string): number => acts.filter(act => act === what).length;
/** The demons attacked, in turn. */
const attacked = (acts: readonly string[]): string[] => acts.filter(act => act.startsWith('attack')).filter((act, i, all) => act !== all[i - 1]);

test('the demon is shot from the first tick, under a prayer that never falls, and the account is out as soon as it is dead', async () => {
    const world = server(KIT, [PLATEBODY, KITESHIELD, SCIMITAR]);
    const { state } = world;
    let spawned = 0;
    let shotAt = 0;
    state.onTick = () => {
        if (!spawned && state.demons.length > 0) spawned = state.tick;
        if (!shotAt && state.demons.some(demon => demon.hit)) shotAt = state.tick;
    };
    expect(await demonLeg(log(world))).toBe(true);
    const at = state.acts.indexOf('sigil');
    expect(state.acts.slice(0, at)).toEqual([
        'off Rune platebody', 'off Rune kiteshield', 'on Rune arrow', 'on Magic shortbow', 'retaliate on', 'style 1', 'prayer on'
    ]);
    expect(shotAt - spawned).toBeLessThanOrEqual(3);
    expect(state.hp).toBe(71);
    expect(state.tile).toEqual(VARROCK);
    const after = state.acts.slice(state.acts.indexOf('teleport'));
    expect(after.slice(0, 2)).toEqual(['teleport', 'prayer off']);
    expect([...state.worn.values()].map(item => item.id)).toEqual(expect.arrayContaining([PLATEBODY, KITESHIELD, SCIMITAR]));
});

test('a drink stops the bow, and the attack goes out again behind it', async () => {
    const world = server(KIT);
    const { state } = world;
    state.points = 40;
    expect(await demonLeg(log(world))).toBe(true);
    const drinks = count(state.acts, 'drink');
    expect(drinks).toBeGreaterThan(0);
    expect(count(state.acts, 'attack 1')).toBe(1 + drinks);
});

test('hitpoints under the entry line are eaten back before the sigil', async () => {
    const world = server(KIT);
    const { state } = world;
    state.hp = 45;
    expect(await demonLeg(log(world))).toBe(true);
    expect(count(state.acts.slice(0, state.acts.indexOf('sigil')), 'eat')).toBe(2);
});

test('a hit that a bite mends does not end the fight', async () => {
    const world = server(KIT);
    const { state } = world;
    let struck = false;
    state.onTick = () => {
        if (struck || !state.demons.some(demon => demon.hit)) return;
        struck = true;
        state.hp -= 15;
    };
    expect(await demonLeg(log(world))).toBe(true);
    expect(count(state.acts, 'eat')).toBe(1);
});

test('an account of 50 hitpoints wins the fight too, and leaves it at a hit no bite mends', async () => {
    const world = server(KIT);
    Object.assign(world.state, { hp: 50, maxHp: 50 });
    expect(await demonLeg(log(world))).toBe(true);
    mock.restore();

    const again = server(KIT);
    const { state } = again;
    Object.assign(state, { hp: 50, maxHp: 50 });
    state.onTick = () => { if (state.demons.some(demon => demon.hit)) state.hp = Math.min(state.hp, 25); };
    expect(await demonLeg(log(again))).toBe(false);
    expect(state.acts).toContain('teleport');
});

test('a spell is cast again for each blow, with no attack of its own in between', async () => {
    const world = server({ [SIGIL]: 1, [STAFF_OF_FIRE]: 1, ...EXIT, 556: 1500, 560: 360, 2434: 5, [LOBSTER]: 8 });
    const { state } = world;
    state.blow = 5;
    expect(await demonLeg(log(world))).toBe(true);
    expect(state.acts).toContain('retaliate off');
    expect(count(state.acts, 'Fire Blast 1')).toBe(34);
    expect(state.acts).not.toContain('attack 1');
});

test('with another player in the arena the visit is no failure, and minutes pass before the next', async () => {
    const world = server(KIT);
    const { state } = world;
    state.taken = true;
    expect(await demonLeg(log(world))).toBe('later');
    expect(state.tick).toBeGreaterThan(400);
    expect(state.praying).toBe(false);
    expect(state.acts).not.toContain('teleport');
});

test('moved to another corner in the middle of it, the account shoots the demon that comes there', async () => {
    const world = server(KIT);
    const { state } = world;
    let movedAt = 0;
    state.onTick = () => {
        if (!movedAt && state.demons.some(demon => demon.hp < 100)) {
            movedAt = state.tick;
            world.land(OTHER_CORNER);
        }
        if (movedAt && state.tick === movedAt + 10) world.spawn(2);
    };
    expect(await demonLeg(log(world))).toBe(true);
    expect(attacked(state.acts)).toEqual(['attack 1', 'attack 2']);
    expect(state.hp).toBe(71);
});

test("another player's demon is left alone once the game says so", async () => {
    const world = server(KIT);
    const { state } = world;
    state.onTick = () => {
        if (state.demons.length === 1 && state.demons[0].index === 1) {
            state.demons[0].face = NOBODY;
            world.spawn(9, { x: state.tile.x + 4, face: NOBODY, owned: false });
        }
    };
    expect(await demonLeg(log(world))).toBe(true);
    expect(attacked(state.acts)).toEqual(['attack 9', 'attack 1']);
});

test('a demon that comes down beside the account is stepped away from first', async () => {
    const world = server(KIT);
    const { state } = world;
    let moved = false;
    state.onTick = () => {
        if (moved || state.demons.length === 0) return;
        moved = true;
        state.demons[0].x = state.tile.x - 2;
    };
    expect(await demonLeg(log(world))).toBe(true);
    expect(state.acts.indexOf('walk')).toBeLessThan(state.acts.indexOf('attack 1'));
});

test('the fight that cannot be won is left by teleport, a failure of its own', async () => {
    const world = server(KIT);
    const { state } = world;
    state.blow = 0;
    expect(await demonLeg(log(world))).toBe(false);
    expect(state.acts).toContain('teleport');
    expect(state.tile).toEqual(VARROCK);
    expect(state.said.some(line => line.includes('leaving the arena: the last shot is gone and the demon at 170/170'))).toBe(true);
});

test('a prayer the server will not put back up ends it before the third wave', async () => {
    const world = server(KIT);
    const { state } = world;
    let struck = false;
    state.onTick = () => {
        if (state.demons.some(demon => demon.hit)) struck = true;
        if (struck) state.praying = false;
    };
    expect(await demonLeg(log(world))).toBe(false);
    expect(state.hp).toBeGreaterThan(0);
    expect(state.acts).toContain('teleport');
});

test('a fight a restart left in the arena is picked up there with what is still worn', async () => {
    const world = server({ ...EXIT, 2434: 1 }, [], ARENA);
    const { state } = world;
    state.worn.set('righthand', { id: BOW, count: 1 });
    state.worn.set('quiver', { id: RUNE_ARROW, count: 70 });
    world.spawn(1, { hp: 120 });
    expect(await arenaLeg(log(world))).toBe(true);
    expect(state.acts[0]).toBe('prayer on');
    expect(state.acts).toContain('attack 1');
    expect(state.tile).toEqual(VARROCK);
});

test('a stop in the arena keeps the prayer up and touches nothing', async () => {
    const world = server(KIT);
    const { state } = world;
    state.onTick = () => { if (state.demons.some(demon => demon.hit)) state.interrupted = true; };
    expect(await demonLeg(log(world))).toBe('later');
    expect(state.praying).toBe(true);
    expect(state.acts).not.toContain('teleport');
});

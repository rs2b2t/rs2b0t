import { afterEach, describe, expect, test } from 'bun:test';

import { pickAttacker, undisturbed } from '#/bot/api/ai/quests/defs/mortton/attackers.js';
import { SM_ID, SM_NPC, SM_STAGE } from '#/bot/api/ai/quests/defs/mortton/areas.js';
import { decide, mortton } from '#/bot/api/ai/quests/defs/mortton/index.js';
import { crumbleCasts, SHADE_CASTS, SHADE_FOOD, shadeKit, shadeOdds } from '#/bot/api/ai/quests/defs/mortton/shadeFight.js';
import { fightShade } from '#/bot/api/ai/quests/defs/mortton/shades.js';
import { FOOD_TARGET, kit } from '#/bot/api/ai/quests/defs/mortton/supplies.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { GroundItems } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Npcs, type Npc } from '#/bot/api/npcs/Npcs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { stubProps } from '../../../../lib/stubSingletons.js';

const MORTTON = { x: 3490, z: 3290, level: 0 };
const VARROCK = { x: 3253, z: 3420, level: 0 };
const CHAOS = 562;
const AIR = 556;
const EARTH = 557;
const RUNES: [number, number][] = [[CHAOS, SHADE_CASTS], [AIR, 2 * SHADE_CASTS], [EARTH, 2 * SHADE_CASTS]];

const restores: (() => void)[] = [];
afterEach(() => {
    while (restores.length > 0) restores.pop()!();
});

function levels(all: number, magic: number, hitpoints = all): void {
    const level = (name: string): number => (name === 'magic' ? magic : name === 'hitpoints' ? hitpoints : all);
    restores.push(stubProps(Skills, { level, effective: level } as Partial<typeof Skills>));
}

function snap(options: {
    stage?: number; tile?: QuestSnapshot['tile']; inv?: [string, number][]; invIds?: [number, number][];
    bank?: [string, number][]; bankIds?: [number, number][]; free?: number; bankCoins?: number;
} = {}): QuestSnapshot {
    const stage = options.stage ?? SM_STAGE.NOT_STARTED;
    return {
        journal: stage === SM_STAGE.NOT_STARTED ? 'notStarted' : 'inProgress',
        inv: new Map(options.inv ?? [['trout', 6]]),
        invIds: new Map([[SM_ID.COINS, 30_000], [SM_ID.TINDERBOX, 1], [SM_ID.ASHES, 2], [SM_ID.LOGS, 1], ...(options.invIds ?? [])]),
        worn: new Set(),
        wornIds: new Set(),
        noProgress: 0,
        bankCoins: options.bankCoins ?? 0,
        stage,
        progress: { stage, flags: new Set() },
        bank: new Map(options.bank ?? []),
        bankIds: new Map(options.bankIds ?? []),
        bankKnown: true,
        tile: options.tile ?? VARROCK,
        freeSlots: options.free ?? 17
    };
}

const trout = (n: number): number[] => new Array<number>(n).fill(7);
const odds = (all: number, bites: number[], casts = 0, magic = 1): boolean =>
    shadeOdds({ attack: all, strength: all, defence: all, magic, maxHp: all, wornIds: [], bites, casts }).ok;

describe('the price of the shades', () => {
    test('a strong account is let through on the usual pack', () => {
        expect(odds(70, trout(FOOD_TARGET))).toBe(true);
    });

    test('a strong account with little or no food left is not held back for it', () => {
        expect(odds(90, [])).toBe(true);
        expect(odds(90, [12])).toBe(true);
    });

    test('a weak one is not, by hand, and is with the runes to cast', () => {
        expect(odds(40, trout(FOOD_TARGET))).toBe(false);
        expect(odds(40, trout(FOOD_TARGET), SHADE_CASTS, 40)).toBe(true);
    });

    test('casts are counted by the scarcest rune, a staff pays its own, and the level is needed', () => {
        const stock = new Map([[CHAOS, 10], [AIR, 100], [EARTH, 6]]);
        const count = (id: number): number => stock.get(id) ?? 0;
        expect(crumbleCasts(39, count, [])).toBe(3);
        expect(crumbleCasts(39, count, ['staff of earth'])).toBe(10);
        expect(crumbleCasts(38, count, [])).toBe(0);
    });
});

describe('what a weak account fetches before the hunt', () => {
    test('nothing is asked while the levels cannot be read', () => {
        expect(shadeKit(snap(), SM_STAGE.NOT_STARTED)).toBeNull();
    });

    test('a strong account goes on as before', () => {
        levels(70, 70);
        expect(shadeKit(snap(), SM_STAGE.NOT_STARTED)).toBeNull();
    });

    test('banked runes come first', () => {
        levels(40, 40);
        const step = shadeKit(snap({ bankIds: [[CHAOS, 500], [AIR, 500], [EARTH, 20]] }), SM_STAGE.NOT_STARTED);
        expect(step).toEqual({ kind: 'withdraw', items: [
            { name: 'Chaos rune', id: CHAOS, qty: SHADE_CASTS },
            { name: 'Air rune', id: AIR, qty: 2 * SHADE_CASTS },
            { name: 'Earth rune', id: EARTH, qty: 20 }
        ] });
    });

    test('an empty bank buys them from Aubury on the way out, and not from the swamp', () => {
        levels(40, 40);
        const step = shadeKit(snap(), SM_STAGE.NOT_STARTED);
        expect(step?.kind === 'buy' && [step.item, step.shop.npc]).toEqual(['Chaos rune', 'Aubury']);
        expect(shadeKit(snap({ stage: SM_STAGE.KILL_SHADES, tile: MORTTON }), SM_STAGE.KILL_SHADES)?.kind).toBe('custom');
    });

    test('with the runes in the pack the quest goes on', () => {
        levels(40, 40);
        expect(shadeKit(snap({ invIds: RUNES }), SM_STAGE.NOT_STARTED)).toBeNull();
    });

    test('an account under the level draws more food, within the room the remains and herbs leave', () => {
        levels(40, 1);
        const fetch = (free: number) => shadeKit(snap({ bank: [['lobster', 50]], free }), SM_STAGE.NOT_STARTED);
        expect(fetch(20)).toEqual({ kind: 'withdraw', items: [{ name: 'Lobster', qty: SHADE_FOOD - 6 }] });
        expect(fetch(13)).toEqual({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 3 }] });
    });

    test('one that can fetch nothing leaves the town, then waits', () => {
        levels(30, 1);
        const inTown = shadeKit(snap({ stage: SM_STAGE.KILLED_2, tile: MORTTON }), SM_STAGE.KILLED_2);
        expect(inTown?.kind === 'custom' && inTown.name).toBe("leave Mort'ton before waiting");
        expect(shadeKit(snap({ stage: SM_STAGE.KILLED_2 }), SM_STAGE.KILLED_2)?.kind).toBe('wait');
    });

    test('five sets of remains end the question', () => {
        levels(30, 1);
        expect(shadeKit(snap({ invIds: [[SM_ID.REMAINS, 5]] }), SM_STAGE.KILLED_5)).toBeNull();
        expect(shadeKit(snap(), SM_STAGE.REBUILD_TEMPLE)).toBeNull();
    });

    test('decide asks it before the ashes are burnt', () => {
        levels(30, 1);
        const step = decide(snap({ invIds: [[SM_ID.ASHES, 0]] }));
        expect(step.kind === 'wait' && step.reason).toContain('the Loar Shades would win');
    });
});

describe('any food the quests eat', () => {
    test('carried food of another kind is not fetched over', () => {
        expect(kit(snap({ inv: [['swordfish', 2]], bank: [['trout', 50]] }), SM_STAGE.NOT_STARTED)).toBeNull();
    });

    test('a bank without the chosen food fills up with what it has, the best first', () => {
        const chosen = QuestFood.name;
        restores.push(() => { QuestFood.name = chosen; });
        QuestFood.name = 'Trout';
        expect(kit(snap({ inv: [], bank: [['trout', 1], ['tuna', 50], ['lobster', 2]] }), SM_STAGE.NOT_STARTED)).toEqual({
            kind: 'withdraw', items: [{ name: 'Trout', qty: 1 }, { name: 'Lobster', qty: 2 }, { name: 'Tuna', qty: 3 }]
        });
    });

    test('and the host eats what was drawn', () => {
        for (const food of ['Trout', 'Tuna', 'Lobster', 'Shark']) expect(mortton.sustain?.foods).toContain(food);
    });
});

const npc = (o: { id?: number; name?: string; me?: boolean; distance?: number; ops?: string[] } = {}): Npc => ({
    id: o.id ?? 1, name: o.name ?? 'Afflicted', index: 7,
    targetsMe: () => o.me ?? true, distance: () => o.distance ?? 1, actions: () => o.ops ?? ['Attack'], tile: () => MORTTON
}) as unknown as Npc;

describe('a blow during a talk or a book', () => {
    test('the nearest npc on the player is fought, never a bystander, a villager or one behind a wall', () => {
        const near = npc();
        expect(pickAttacker([npc({ distance: 2 }), near], () => true)).toBe(near);
        expect(pickAttacker([npc({ me: false }), npc({ distance: 5 }), npc({ ops: ['Talk-to'] })], () => true)).toBeNull();
        expect(pickAttacker([npc({ name: SM_NPC.RAZMIRE_AFFLICTED })], () => true)).toBeNull();
        expect(pickAttacker([near], () => false)).toBeNull();
    });

    test('a read that is cut short is tried again once the attacker is gone', async () => {
        const calls: string[] = [];
        let tries = 0;
        const read = async (): Promise<boolean> => { calls.push('read'); return ++tries === 2; };
        const clear = async (): Promise<boolean> => { calls.push('clear'); return true; };
        expect(await undisturbed(read, () => {}, { clear, attacked: () => true })).toBe(true);
        expect(calls).toEqual(['clear', 'read', 'clear', 'read']);
    });

    test('a read that fails with nobody about, or a fight not won, gives the step back', async () => {
        let reads = 0;
        const read = async (): Promise<boolean> => { reads++; return false; };
        expect(await undisturbed(read, () => {}, { clear: async () => true, attacked: () => false })).toBe(false);
        expect(reads).toBe(1);
        expect(await undisturbed(read, () => {}, { clear: async () => false, attacked: () => true })).toBe(false);
        expect(reads).toBe(1);
    });
});

/** A shade of 38 hitpoints on a clock: each cast takes `perCast` and a cast's runes, each swing 4. */
function arena(level: number, casts: number, perCast = 6): { casts: number[]; swings: number; retaliate: boolean[] } {
    const seen = { casts: [] as number[], swings: 0, retaliate: [] as boolean[] };
    let tick = 0;
    let hp = 38;
    let left = casts;
    const shade = { ...npc({ id: 1241, name: SM_NPC.SHADE }), interact: async () => { seen.swings++; hp -= 4; return true; } } as unknown as Npc;
    levels(level, 40);
    restores.push(
        stubProps(Npcs, { all: () => (hp > 0 ? [shade] : []) } as Partial<typeof Npcs>),
        stubProps(Equipment, { items: () => [] } as Partial<typeof Equipment>),
        stubProps(Inventory, {
            items: () => [], countById: (id: number) => (id === CHAOS ? left : id === AIR || id === EARTH ? 2 * left : 0)
        } as Partial<typeof Inventory>),
        stubProps(GroundItems, { query: () => ({ where() { return this; }, within() { return this; }, nearest: () => null }) } as unknown as Partial<typeof GroundItems>),
        stubProps(Execution, { delayTicks: async (n: number) => { tick += n; } } as Partial<typeof Execution>),
        stubProps(Game, {
            tick: () => tick, inCombat: () => false, setAutoRetaliate: (on: boolean) => { seen.retaliate.push(on); return true; },
            castOnNpc: async (spell: string) => {
                expect(spell).toBe('Crumble Undead');
                seen.casts.push(tick);
                left--;
                hp -= perCast;
                return true;
            }
        } as Partial<typeof Game>)
    );
    return seen;
}

describe('the fight itself', () => {
    test('a weak account casts every fifth tick and does not strike back', async () => {
        const seen = arena(40, 50);
        const shade = Npcs.all()[0]!;
        expect(await fightShade(shade, () => {})).toBe(true);
        expect(seen.casts).toEqual([0, 5, 10, 15, 20, 25, 30]);
        expect(seen.swings).toBe(0);
        expect(seen.retaliate).toEqual([false]);
    });

    test('it goes on by hand when the runes run out', async () => {
        const seen = arena(40, 2);
        expect(await fightShade(Npcs.all()[0]!, () => {})).toBe(true);
        expect(seen.casts.length).toBe(2);
        expect(seen.swings).toBeGreaterThan(0);
        expect(seen.retaliate).toEqual([false, true]);
    });

    test('a strong account swings with runes in the pack', async () => {
        const seen = arena(90, 50);
        expect(await fightShade(Npcs.all()[0]!, () => {})).toBe(true);
        expect(seen.casts).toEqual([]);
        expect(seen.retaliate).toEqual([true]);
    });
});

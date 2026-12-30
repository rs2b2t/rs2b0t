import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import { bossKit, noPrayerShort } from '#/bot/api/ai/quests/defs/horror/bossKit.js';
import { FOOD_SLOTS, healFood } from '#/bot/api/ai/quests/defs/horror/food.js';
import {
    ATTACK_TICKS, besideBody, blowChance, BLOW_MAX, EAT_AT, elementSpell, healNeeded, landChance, MOTHER_CYCLE, motherDamage,
    MotherTurn, nearestBeside, NOOK, NOOK_MOUTH, phaseAt, SPAWN_TICKS, VOLLEY_ROLL, type MotherAct, type MotherLook
} from '#/bot/api/ai/quests/defs/horror/noPrayer.js';
import {
    BLOW_ANIM, fightJuniorFromNook, fightMotherBeside, killJunior, killMother, VOLLEY_ANIM
} from '#/bot/api/ai/quests/defs/horror/noPrayerFight.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { InvItem } from '#/bot/api/inventory/Inventory.js';
import { Autocast } from '#/bot/api/magic/Autocast.js';
import { Npc } from '#/bot/api/model/Npc.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Reach } from '#/bot/api/walking/Reach.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import { DirectNavigator } from '#/bot/event/webwalk/DirectNavigator.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import { item } from '../startup-bank.fixture.js';

afterEach(() => mock.restore());

const LOBSTER = 379;
const SHARK = 385;
const at = (tick: number, over: Partial<MotherLook> = {}): MotherLook => ({
    tick, hp: 40, maxHp: 40, bites: 10, bite: 12, castable: true, beside: true, sheltered: false, ...over
});

describe('one tick beside the mother', () => {
    /** A turn that has just calmed her: Attack clicked on tick 10. */
    const calmed = (): MotherTurn => {
        const turn = new MotherTurn();
        turn.did('attack', at(10));
        return turn;
    };

    test('walks to her side before the first Attack or spell', () => {
        expect(new MotherTurn().next(at(10, { beside: false }))).toBe('approach');
    });

    test('casts, and clicks Attack on the tick after', () => {
        const turn = calmed();
        expect(turn.next(at(11))).toBe('cast');
        turn.did('cast', at(11));
        expect(turn.next(at(12))).toBe('attack');
        turn.did('attack', at(12));
        expect(turn.next(at(13))).toBe('hold');
    });

    test('casts right after a blow, not when the next is due as the spell lands', () => {
        const turn = calmed();
        turn.struck(11, false);
        expect(turn.next(at(13))).not.toBe('cast');
        expect(turn.next(at(12))).toBe('cast');
        expect(turn.next(at(14))).toBe('cast');
    });

    test('a volley and a change of colour are answered before a bite', () => {
        const turn = calmed();
        turn.struck(20, true);
        expect(turn.next(at(20, { hp: 10 }))).toBe('attack');
        turn.did('attack', at(20));
        turn.changed(30, false);
        expect(turn.next(at(30, { hp: 10 }))).toBe('attack');
        turn.did('attack', at(31));
        turn.changed(60, true);
        expect(turn.next(at(60, { hp: 10, sheltered: true, beside: false }))).toBe('eat');
    });

    test('rests in the nook at the eat line, eats every third tick and comes back full', () => {
        const turn = calmed();
        expect(turn.next(at(11, { hp: EAT_AT }))).toBe('rest');
        const nook = { beside: false, sheltered: true };
        expect(turn.next(at(13, { ...nook, hp: EAT_AT }))).toBe('eat');
        turn.did('eat', at(13));
        expect(turn.next(at(14, { ...nook, hp: 28 }))).toBe('wait');
        expect(turn.next(at(16, { ...nook, hp: 28 }))).toBe('eat');
        turn.did('eat', at(16));
        expect(turn.next(at(17, { ...nook, hp: 40 }))).toBe('approach');
    });

    test('eats a shark that does not fit the bar at the eat line, where nothing else would end the rest', () => {
        const turn = calmed();
        expect(turn.next(at(20, { hp: 24, bite: 20, beside: false, sheltered: true }))).toBe('eat');
    });

    test('rests through a colour no spell hurts, and leaves when the food is gone', () => {
        expect(calmed().next(at(11, { castable: false }))).toBe('rest');
        expect(calmed().next(at(11, { hp: EAT_AT, bites: 0 }))).toBe('leave');
    });
});

/** A small repeatable generator (mulberry32). */
function dice(seed: number): (n: number) => number {
    let a = seed;
    return n => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) % n;
    };
}

/** One fight as the engine plays it: the click of the tick before is read, she acts, the account acts. Her volleys never miss here. */
function playMother(roll: (n: number) => number, magic: number, defence: number, full: number, bites: number, bite: number) {
    const chance = (p: number): boolean => roll(1_000_000) < p * 1_000_000;
    const turn = new MotherTurn();
    const pack = bites;
    let hp = full, her = 120, throws = true, beside = false, sheltered = false;
    let nextHit = SPAWN_TICKS + 2, delay = 0, landAt = -1, landFor = 0, colour = -1, off = 3;
    let casting = false, attacking = false, going = false, resting = false;
    let act: MotherAct = 'wait';
    for (let t = SPAWN_TICKS; t < 3000; t++) {
        if (phaseAt(t) !== colour) {
            colour = phaseAt(t);
            throws = roll(2) === 0;
            turn.changed(t, sheltered);
        }
        if (t >= nextHit && (throws || beside)) {
            nextHit = t + ATTACK_TICKS;
            if (throws) hp -= roll(VOLLEY_ROLL + 1) + roll(VOLLEY_ROLL + 1);
            else if (chance(blowChance(defence))) hp -= roll(BLOW_MAX + 1);
            turn.struck(t, throws);
        }
        if (t === landAt) her -= landFor;
        if (hp <= 0) return { end: 'dead', ticks: t, eaten: pack - bites };
        if (her <= 0) return { end: 'won', ticks: t, eaten: pack - bites };
        if (act !== 'wait' && act !== 'cast') casting = false;
        if (act !== 'wait') attacking = act === 'attack';
        if (act === 'attack') going = false;
        if (act === 'approach') going = true;
        if (act === 'cast') casting = true;
        if (act === 'eat') {
            hp = Math.min(hp + bite, full);
            bites--;
            delay += 3;
        }
        if (act === 'hold' || act === 'rest') going = false;
        if (act === 'rest') {
            resting = true;
            beside = false;
            sheltered = true;
            off = 1;
        }
        if (casting && t >= delay) {
            casting = false;
            throws = true;
            delay = t + 5;
            if (chance(landChance(magic))) {
                landAt = t + 2;
                landFor = motherDamage(magic, MOTHER_CYCLE[colour]!);
            }
        }
        if (attacking && !beside) {
            // The click is read from afar first (`apnpc2`), and then the way is walked.
            throws = true;
            sheltered = false;
            beside = --off <= 0 && roll(4) > 0;
        }
        if (attacking && beside) {
            throws = false;
            if (t >= delay) delay = t + 4;
        }
        if (going) {
            sheltered = false;
            beside = --off <= 0 && roll(4) > 0;
            going = !beside;
        }
        const now: MotherLook = { tick: t, hp, maxHp: full, bites, bite, castable: motherDamage(magic, MOTHER_CYCLE[colour]!) > 0, beside, sheltered };
        act = turn.next(now);
        if (act === 'leave') return { end: 'left', ticks: t, eaten: pack - bites };
        turn.did(act, now);
    }
    return { end: resting ? 'stuck in the nook' : 'stuck', ticks: 3000, eaten: pack - bites };
}

describe('the fight beside her, played out', () => {
    test.each([
        [35, 40, 40, 12, 0.9], [35, 40, 40, 20, 0.9], [49, 44, 43, 12, 0.95], [59, 60, 60, 14, 0.95]
    ])('Magic %i, Defence %i, Hitpoints %i with food healing %i wins at least %d of its fights', (magic, defence, hp, bite, least) => {
        const roll = dice(magic * bite);
        const pack = Math.min(Math.ceil(healNeeded(magic, defence, hp) / bite), FOOD_SLOTS);
        const ends: Record<string, number> = {};
        for (let i = 0; i < 1500; i++) {
            const { end } = playMother(roll, magic, defence, hp, pack, bite);
            ends[end] = (ends[end] ?? 0) + 1;
        }
        if (process.env.SHOW_FIGHTS) console.log({ magic, defence, hp, bite, pack, ends });
        expect((ends.won ?? 0) / 1500).toBeGreaterThan(least);
        expect((ends.dead ?? 0) / 1500).toBeLessThan(0.02);
        expect(Object.keys(ends).filter(end => end.startsWith('stuck'))).toEqual([]);
    });
});

describe('where to stand', () => {
    test('beside is not under her and not at a corner', () => {
        const sw = { x: 10, z: 10 };
        for (const [x, z] of [[9, 10], [13, 12], [11, 13], [12, 9]]) expect(besideBody({ x: x!, z: z! }, sw, 3)).toBe(true);
        for (const [x, z] of [[9, 9], [13, 13], [11, 11], [8, 10]]) expect(besideBody({ x: x!, z: z! }, sw, 3)).toBe(false);
    });

    test('takes the nearest open tile at her side', () => {
        const open = (_: unknown, to: { x: number; z: number }): boolean => to.x !== 9;
        expect(nearestBeside({ x: 5, z: 11 }, { x: 10, z: 10 }, 3, () => true)).toEqual({ x: 9, z: 11 });
        expect(nearestBeside({ x: 5, z: 11 }, { x: 10, z: 10 }, 3, open)).toBeNull();
    });
});

describe('the spells', () => {
    test('takes the strongest of an element there are runes for', () => {
        const held = (runes: Record<string, number>) => (rune: string): number => runes[rune.toLowerCase()] ?? 0;
        expect(elementSpell('Fire', 35)).toBe('Fire Bolt');
        expect(elementSpell('Fire', 34)).toBe('Fire Strike');
        expect(elementSpell('Wind', 60, held({ 'chaos rune': 5 }), ['Staff of air'])).toBe('Wind Bolt');
        expect(elementSpell('Fire', 60, held({ 'chaos rune': 5 }), ['Staff of air'])).toBeNull();
    });
});

function snap(over: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        journal: 'inProgress', inv: new Map(), invIds: new Map(), worn: new Set(), wornIds: new Set([1381, 579]), noProgress: 0,
        bankCoins: 0, bank: new Map(), bankIds: new Map([[LOBSTER, 100]]), bankKnown: true, freeSlots: 20,
        magic: 49, defence: 44, hitpoints: 43, prayerLevel: 1, prayer: 0, ...over
    };
}

describe('the kit without Protect from Missiles', () => {
    test('waits under the levels and names both ways', () => {
        for (const under of [{ hitpoints: 39 }, { defence: 39 }, { magic: 34 }, { hitpoints: undefined }]) {
            expect(bossKit(snap(under), true, false)).toMatchObject({ kind: 'wait', reason: expect.stringContaining('Prayer 40, or without it Hitpoints 40') });
        }
        expect(noPrayerShort({ hitpoints: 40, defence: 40, magic: 35 })).toBeNull();
    });

    test('asks for food by what it heals, and for no altar and no potions', () => {
        const step = bossKit(snap(), true, false);
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ id: LOBSTER }] });
        const lobsters = step?.kind === 'withdraw' ? step.items[0]!.qty : 0;
        expect(lobsters * 12).toBeGreaterThanOrEqual(healNeeded(49, 44, 43));
        expect(bossKit(snap({ invIds: new Map([[LOBSTER, lobsters]]) }), true, false)).toBeNull();
        expect(bossKit(snap({ invIds: new Map([[LOBSTER, lobsters]]), prayer: undefined }), false, true)).toBeNull();
    });

    test('asks no more than the pack has room for, and sets out again after two pieces on the way', () => {
        const heal = healNeeded(35, 40, 40);
        expect(heal).toBeGreaterThan(FOOD_SLOTS * 12);
        expect(healFood(snap(), false, heal)).toMatchObject({ kind: 'withdraw', items: [{ id: LOBSTER, qty: FOOD_SLOTS }] });
        expect(healFood(snap({ invIds: new Map([[LOBSTER, FOOD_SLOTS - 2]]) }), false, heal)).toBeNull();
        expect(healFood(snap({ invIds: new Map([[LOBSTER, FOOD_SLOTS - 3]]) }), false, heal)?.kind).toBe('withdraw');
    });

    test('makes room for better food only when that heals more', () => {
        const trout = 333;
        const pack = snap({ invIds: new Map([[trout, 10]]), bankIds: new Map([[SHARK, 20]]) });
        expect(healFood(pack, false, 100)).toMatchObject({ kind: 'deposit', caps: [{ id: trout, qty: 0 }] });
        expect(healFood({ ...pack, bankIds: new Map() }, false, 100)?.kind).toBe('wait');
    });

    test('goes on inside with half the food, and out for more under it', () => {
        const half = Math.ceil(healNeeded(49, 44, 43) / 2 / 12);
        expect(bossKit(snap({ invIds: new Map([[LOBSTER, half]]) }), false, true)).toBeNull();
        expect(bossKit(snap({ invIds: new Map([[LOBSTER, half - 1]]) }), false, true))
            .toMatchObject({ kind: 'custom', name: 'leave the lighthouse to prepare for the cavern fight' });
        expect(bossKit(snap({ invIds: new Map([[LOBSTER, half]]) }), false, false)?.kind).toBe('withdraw');
    });

    test('a bank without the food asks for it to be prepared', () => {
        expect(bossKit(snap({ bankIds: new Map() }), true, false)).toMatchObject({ kind: 'wait', prepareFood: { item: 'Lobster' } });
    });

    test('Prayer 40 to 42 keeps the prayer for the mother and no longer waits for 43', () => {
        expect(bossKit(snap({ prayerLevel: 41, prayer: 10, hitpoints: 20 }), true, false))
            .toMatchObject({ kind: 'custom', name: 'restore full prayer at an altar' });
    });
});

function cavern(prayer = 1) {
    const state = { hp: 43, tick: 10, form: 0, anim: -1, serial: 0, chat: false, at: { x: 2518, z: 4634, level: 0 }, retaliate: true };
    const ops: string[] = [];
    // The mother's centre: her body is 2514 to 2516 by 4636 to 4638.
    const body = { x: 2515, z: 4637, level: 0 };
    spyOn(Game, 'openSideTab').mockResolvedValue(true);
    spyOn(Game, 'setAutoRetaliate').mockImplementation(on => { state.retaliate = on; return true; });
    spyOn(Game, 'autoRetaliateOn').mockImplementation(() => state.retaliate);
    spyOn(Game, 'tick').mockImplementation(() => state.tick);
    spyOn(Game, 'tile').mockImplementation(() => state.at);
    spyOn(reader, 'serverTile').mockImplementation(() => state.at);
    spyOn(Autocast, 'armed').mockReturnValue(false);
    spyOn(ChatDialog, 'canContinue').mockImplementation(() => state.chat);
    spyOn(Execution, 'delayTicks').mockImplementation(async n => { state.tick += n; });
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async done => done());
    spyOn(Skills, 'level').mockImplementation(skill => skill === 'prayer' ? prayer : skill === 'hitpoints' ? 43 : 49);
    spyOn(Skills, 'effective').mockImplementation(skill => skill === 'hitpoints' ? state.hp : 49);
    spyOn(Reachability, 'lineOfSight').mockReturnValue(true);
    spyOn(Reachability, 'canStep').mockReturnValue(true);
    spyOn(Traversal, 'walkResilient').mockImplementation(async tile => { ops.push(`walk ${tile.x},${tile.z}`); state.at = { x: tile.x, z: tile.z, level: 0 }; return true; });
    spyOn(DirectNavigator, 'walk').mockImplementation(tile => { ops.push(`step ${tile.x},${tile.z}`); state.at = { x: tile.x, z: tile.z, level: 0 }; return true; });
    spyOn(reader, 'inventory').mockReturnValue([
        item(LOBSTER, 'Lobster', 0), item(SHARK, 'Shark', 1),
        ...[[562, 'Chaos rune'], [556, 'Air rune'], [555, 'Water rune'], [557, 'Earth rune'], [554, 'Fire rune']]
            .map(([id, name], i) => ({ ...item(id as number, name as string, i + 2), count: 100 }))
    ]);
    spyOn(reader, 'equipment').mockReturnValue([item(1381, 'Staff of air', 3)]);
    spyOn(InvItem.prototype, 'interact').mockImplementation(function(this: InvItem, op) {
        ops.push(`${op} ${this.name}`);
        state.hp = Math.min(state.hp + 20, 43);
        return true;
    });
    spyOn(Npc.prototype, 'interact').mockImplementation(op => { ops.push(op); return true; });
    spyOn(reader, 'npcs').mockImplementation(() => state.form ? [{
        id: state.form, index: 1, name: 'Dagannoth', anim: state.anim, animSerial: state.serial, level: 0, size: state.form === 1347 ? 2 : 3,
        tile: body, networkTile: body, distance: 1, ops: ['Attack'], inCombat: true, health: 1, totalHealth: 120, faceEntity: -1
    }] : []);
    const pray = spyOn(Prayer, 'set').mockResolvedValue(true);
    spyOn(Reach, 'locOp').mockImplementation(async ({ name }) => { ops.push(`leave by the ${name}`); return 'retry'; });
    return { state, ops, pray };
}

describe('the junior from the nook', () => {
    test('casts from the nook without a prayer and steps away from the page that brings the mother', async () => {
        const { state, ops, pray } = cavern();
        state.form = 1347;
        spyOn(Game, 'castOnNpc').mockImplementation(async spell => {
            ops.push(spell);
            if (ops.length === 3) { state.form = 0; state.chat = true; }
            return true;
        });
        expect(await fightJuniorFromNook(() => {})).toBe(true);
        expect(ops).toEqual([`walk ${NOOK.x},${NOOK.z}`, 'Wind Bolt', 'Wind Bolt', `step ${NOOK_MOUTH.x},${NOOK_MOUTH.z}`]);
        expect(pray).not.toHaveBeenCalled();
        expect(state.retaliate).toBe(true);
    });

    test('leaves the cavern without runes', async () => {
        const { state, ops } = cavern();
        state.form = 1347;
        spyOn(reader, 'inventory').mockReturnValue([item(LOBSTER, 'Lobster', 0)]);
        await fightJuniorFromNook(() => {});
        expect(ops.at(-1)).toBe('leave by the Iron ladder');
    });
});

describe('the mother from beside her', () => {
    test('walks up, casts the spell of her colour and clicks Attack on the next tick', async () => {
        const { state, ops, pray } = cavern();
        state.form = 1353;
        const at: number[] = [];
        spyOn(Game, 'castOnNpc').mockImplementation(async spell => { ops.push(spell); at.push(state.tick); return true; });
        spyOn(Npc.prototype, 'interact').mockImplementation(op => {
            ops.push(op);
            at.push(state.tick);
            if (at.length === 3) state.at = { x: 2515, z: 10001, level: 1 };
            return true;
        });
        state.at = { x: 2513, z: 4637, level: 0 };
        expect(await fightMotherBeside(() => {})).toBe(true);
        // Her colour is new at the first look, so the first click calms her.
        expect(ops.filter(op => !op.startsWith('step'))).toEqual(['Attack', 'Fire Bolt', 'Attack']);
        expect(at[2]! - at[1]!).toBe(1);
        expect(pray).not.toHaveBeenCalled();
    });

    test('reads her volley from the sequence the server started, a repeat of the same one too', async () => {
        const { state, ops } = cavern();
        state.form = 1355;
        state.at = { x: NOOK_MOUTH.x, z: NOOK_MOUTH.z, level: 0 };
        state.anim = VOLLEY_ANIM;
        const lines: string[] = [];
        let volleys = 0;
        spyOn(Execution, 'delayTicks').mockImplementation(async n => {
            state.tick += n;
            if (state.tick % 4 === 0 && volleys < 3) { state.serial++; volleys++; }
            if (state.tick === 40) state.anim = BLOW_ANIM;
            if (state.tick === 60) state.at = { x: 2515, z: 10001, level: 1 };
        });
        expect(await fightMotherBeside(line => lines.push(line))).toBe(true);
        expect(lines.at(-1)).toContain('0 blows and 3 volleys');
        expect(ops).toContain('Attack');
    });
});

describe('who fights which way', () => {
    test.each([[1, 'nook', 'beside'], [41, 'nook', 'prayed'], [43, 'prayed', 'prayed']])('Prayer %i: junior %s, mother %s', async (prayer, forJunior, forMother) => {
        const { state, ops, pray } = cavern(prayer);
        state.form = 1347;
        spyOn(Game, 'castOnNpc').mockResolvedValue(false);
        spyOn(Prayer, 'active').mockReturnValue(false);
        spyOn(Prayer, 'points').mockReturnValue(40);
        const by = (): string => pray.mock.calls.some(([, on]) => on) ? 'prayed' : 'not';
        spyOn(Execution, 'delayTicks').mockImplementation(async n => { state.tick += n; if (state.tick > 60) state.form = 0; });
        await killJunior(() => {});
        expect(by()).toBe(forJunior === 'prayed' ? 'prayed' : 'not');
        expect(ops.includes(`walk ${NOOK.x},${NOOK.z}`)).toBe(forJunior === 'nook');
        pray.mockClear();
        ops.length = 0;
        state.tick = 10;
        state.form = 1351;
        await killMother(() => {});
        // Walking up to her is the beside way's own first act.
        expect(ops.some(op => op.startsWith('step'))).toBe(forMother === 'beside');
        expect(by()).toBe(forMother === 'prayed' ? 'prayed' : 'not');
    });
});

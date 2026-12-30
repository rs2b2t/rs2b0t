import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { actions } from '#/bot/adapter/ClientAdapter.js';
import {
    HM_STAGE, HM_TILE, LEVERS, crossesLane, crossesTrack, laneGo, leverBit, leversToPull, placeOf, route, trackGo
} from '#/bot/api/ai/quests/defs/hauntedmine/areas.js';
import { parseHauntedJournal } from '#/bot/api/ai/quests/defs/hauntedmine/journal.js';
import { dashEnergy, dashReady } from '#/bot/api/ai/quests/defs/hauntedmine/puzzle.js';
import { TREUS, exitFor, leaveReason, newTally, priceTreus, tallyCast, walkOutNeed } from '#/bot/api/ai/quests/defs/hauntedmine/rules.js';
import { bossPrice, prayerBar } from '#/bot/api/ai/quests/defs/hauntedmine/supplies.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { fighterVs, wornBonuses } from '#/bot/api/ai/quests/fight/melee.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';

afterEach(() => mock.restore());

const t = (x: number, z: number) => ({ x, z, level: 0 });

/** Lines of hauntedmine_journal.rs2, colours kept as the client gets them. */
const OPENING = '@dbl@I can start this quest by speaking to the @dre@Saradominist|@dre@Zealot @dbl@outside the @dre@mines of Morytania.|';
const ENTRANCE = '@dbl@I need to find @dre@some way@dbl@, other than the sealed main entrance,|@dre@to get into the mines.';
const TUNNEL = '@str@I managed to get into the mines via a thin tunnel high|@str@mountains.|';
const LIFT = '@dbl@I have found a @dre@lift @dbl@that looks promising, but the @dre@mechanism|@dbl@requires a @dre@key @dbl@to be started.|';
const LIFT_USED = '@str@I managed to start the lift which allowed me to get to the lower|@str@levels.|';
const DARK = '@dbl@The mines are @dre@too dark @dbl@to @dre@navigate@dbl@ at this @dre@level@dbl@.|';
const LIGHT = '@str@I had to use a glowing fungus from the upper levels to light|@str@the way.|';
const KEY = '@dbl@I should now find where to use this @dre@key@dbl@.|';
const DOOR = '@dbl@need to find some way to @dre@make use of them@dbl@.|';

describe('haunted mine journal', () => {
    test('each page reads its stage, newest line first', () => {
        expect(parseHauntedJournal(OPENING)?.stage).toBe(HM_STAGE.NOT_STARTED);
        expect(parseHauntedJournal(ENTRANCE)?.stage).toBe(HM_STAGE.STARTED);
        expect(parseHauntedJournal(TUNNEL)?.stage).toBe(HM_STAGE.TUNNEL);
        expect(parseHauntedJournal(TUNNEL + LIFT)?.stage).toBe(HM_STAGE.LIFT_FOUND);
        expect(parseHauntedJournal(TUNNEL + LIFT_USED)?.stage).toBe(HM_STAGE.LIFT_USED);
        expect(parseHauntedJournal(TUNNEL + LIFT_USED + DARK)?.stage).toBe(HM_STAGE.DARK_STAIRS);
        expect(parseHauntedJournal(TUNNEL + LIFT_USED + LIGHT)?.stage).toBe(HM_STAGE.LIGHT_STAIRS);
        expect(parseHauntedJournal(TUNNEL + LIFT_USED + LIGHT + KEY)?.stage).toBe(HM_STAGE.BOSS_DEFEATED);
        expect(parseHauntedJournal(TUNNEL + LIFT_USED + LIGHT + DOOR)?.stage).toBe(HM_STAGE.REWARD_DOOR);
        expect(parseHauntedJournal('||@red@QUEST COMPLETE!||')?.stage).toBe(HM_STAGE.COMPLETE);
    });
});

describe('haunted mine places', () => {
    test('the ridge pockets and the mine are told from the open ground', () => {
        expect(placeOf(t(3442, 3234))).toBe('beyond');
        expect(placeOf(t(3428, 3225))).toBe('yard');
        expect(placeOf(t(2788, 4450))).toBe('mine');
        expect(placeOf(t(3444, 3257))).toBe('outside');
    });

    test('the way down to his door runs through the tunnel, the ladders and the lift', () => {
        const path = route('outside', 'bossEast').map(e => `${e.from}>${e.to}`);
        expect(path[0]).toBe('outside>beyond');
        expect(path).toContain('lowLift>flooded');
        expect(path.at(-1)).toBe('flooded>bossEast');
    });

    test('the double door is closed to a route without the key', () => {
        expect(route('bossWest', 'crystals', e => e.needs === undefined)).toEqual([]);
        expect(route('bossWest', 'crystals')).toHaveLength(1);
    });
});

describe('haunted mine carts', () => {
    test('the lane splits the third level and only the cart coming down lets a crossing go', () => {
        expect(crossesLane(t(2738, 4527), t(2740, 4532))).toBe(true);
        expect(crossesLane(t(2740, 4532), t(2733, 4534))).toBe(false);
        expect(laneGo(true, 4530, 'south')).toBe(true);
        expect(laneGo(true, 4530, 'north')).toBe(false);
        expect(laneGo(false, 4530, 'south')).toBe(false);
    });

    test('the track crossing waits for the cart to clear the near end', () => {
        expect(crossesTrack(t(2728, 4510), t(2725, 4487))).toBe(true);
        expect(trackGo(true, false, false, 0, 'still')).toBe(true);
        expect(trackGo(true, false, true, 4505, 'north')).toBe(false);
        expect(trackGo(true, false, true, 4505, 'south')).toBe(true);
    });
});

describe('haunted mine points', () => {
    test('a lever reads clear, set or unknown from its model', () => {
        const b = LEVERS.find(l => l.letter === 'B')!;
        const c = LEVERS.find(l => l.letter === 'C')!;
        expect(leverBit(b, 4914)).toBe(false);
        expect(leverBit(b, 4912)).toBe(true);
        expect(leverBit(c, 4915)).toBe(false);
        expect(leverBit(c, 4913)).toBe(true);
        expect(leverBit(b, null)).toBeNull();
    });

    test('the cart reaches its end with B and A set and C, D and J clear', () => {
        const right = new Map([[1, true], [2, true], [3, false], [4, false], [5, true], [6, true], [7, false], [8, true]]);
        expect(leversToPull(right)).toEqual([]);
        const wrong = new Map([[1, false], [2, true], [3, true], [4, false], [7, false]]);
        expect(leversToPull(wrong).map(l => l.letter)).toEqual(['B', 'C']);
    });
});

describe('the dash to the lift', () => {
    test.each([[0, 16], [30, 22], [42, 24], [64, 29], [90, 29], [-4, 16]])('at %i kg takes %i percent', (kg, energy) => {
        expect(dashEnergy(37, kg)).toBe(energy);
    });

    test('is waited for on the corner before the ghost, and only then run', async () => {
        let energy = 17;
        let running = true;
        const runAt: number[] = [];
        spyOn(Game, 'tile').mockReturnValue(HM_TILE.LIFT_DASH);
        spyOn(Game, 'weight').mockReturnValue(42);
        spyOn(Game, 'energy').mockImplementation(() => energy);
        spyOn(Game, 'runEnabled').mockImplementation(() => running);
        spyOn(actions, 'setRun').mockImplementation(on => {
            running = on;
            if (on) runAt.push(energy);
            return true;
        });
        spyOn(Execution, 'delayUntil').mockImplementation(async until => {
            for (let i = 0; i < 40 && !until(); i++) energy++;
            return until();
        });
        await dashReady(() => {});
        expect(runAt).toEqual([24]);
    });
});

describe('treus dayth rules', () => {
    // Why: at a point every five ticks these 340 ticks asked for 72, and the account was sent home for potions it does not use.
    test('Prayer 40 pays the renewed prayer from the bar alone', () => {
        const wielded = ['staff of air'];
        const price = priceTreus({
            fighter: fighterVs({ attack: 40, strength: 1, defence: 40, magic: 55 }, wornBonuses([1381]), TREUS),
            hp: 55, maxHp: 55, bites: Array(16).fill(20), wielded,
            stock: new Map([['fire rune', 400], ['chaos rune', 60], ['mind rune', 60]]),
            prayer: { points: 40, level: 40, doses: 0 }
        });
        expect(price).toEqual({ ok: true, why: '', pray: true });
    });
    describe('the prayer bar before the walk in', () => {
        // Sharks, Fire Bolt's runes, two Varrock Teleports, a Staff of air.
        const snap = (prayer: number | undefined, extra: [number, number][] = [], food = 16): QuestSnapshot => ({
            journal: 'inProgress', inv: new Map(), worn: new Set(['staff of air']), wornIds: new Set([1381]), noProgress: 0, bankCoins: 0, bankKnown: true,
            invIds: new Map<number, number>([[385, food], [554, 600], [562, 200], [558, 200], [563, 4], [556, 50], ...extra]), bankIds: new Map(),
            attack: 40, defence: 40, hitpoints: 55, magic: 55, prayerLevel: 40, prayer
        });

        test('is filled at an altar when the points held lose to him and a full bar wins', () => {
            expect(bossPrice(snap(3)).ok).toBe(true);
            expect(bossPrice(snap(3), 3).ok).toBe(false);
            expect(prayerBar(snap(3))).toMatchObject({ kind: 'custom', name: 'fill the prayer bar for Treus Dayth at an altar' });
        });

        test('is left alone when it is full, enough, unread, or topped up by a potion', () => {
            expect(prayerBar(snap(40))).toBeNull();
            expect(prayerBar(snap(38))).toBeNull();
            expect(prayerBar(snap(undefined))).toBeNull();
            expect(prayerBar(snap(3, [[2434, 1]]))).toBeNull();
        });

        test('is left alone when a full bar loses too: that is the gate\'s to say', () => {
            expect(bossPrice(snap(3, [], 4)).ok).toBe(false);
            expect(prayerBar(snap(3, [], 4))).toBeNull();
        });
    });

    test('the exit is the one the pack pays, a staff paying its air', () => {
        const pack = new Map([[563, 2], [554, 2], [556, 6]]);
        expect(exitFor(pack, [], 40)?.name).toBe('Varrock Teleport');
        expect(exitFor(pack, [], 20)).toBeNull();
        expect(exitFor(new Map([[563, 1], [557, 1]]), ['staff of air'], 40)?.name).toBe('Lumbridge Teleport');
    });

    test('the walk out wants half its blows and one over', () => {
        expect(walkOutNeed(30, 15)).toBe(4 * 15 + 15);
    });

    test('casts that never land send the account out', () => {
        const tally = newTally();
        for (let i = 0; i < 4; i++) tallyCast(tally, 0, 0);
        expect(leaveReason({ tally, hp: 80, bites: Array(10).fill(20), peak: 15, idleMs: 0 })).toContain('nothing landed');
    });

    test('a fight landing its casts with food in hand goes on', () => {
        const tally = newTally();
        tallyCast(tally, 30, 40);
        expect(leaveReason({ tally, hp: 80, bites: Array(10).fill(20), peak: 15, idleMs: 0 })).toBeNull();
    });
});

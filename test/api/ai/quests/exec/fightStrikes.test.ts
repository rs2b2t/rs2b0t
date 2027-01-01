import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { runFightStep } from '#/bot/api/ai/quests/exec/fight.js';
import type { FightStep } from '#/bot/api/ai/quests/engine/types.js';
import { holdProtection, QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Autocast } from '#/bot/api/magic/Autocast.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Reachability } from '#/bot/event/webwalk/geometry/Reachability.js';
import Tile from '#/bot/geometry/Tile.js';
import { Input } from '#/bot/input/Input.js';

const MORDRED = 247;
const HITPOINTS = 38;
const HERE = new Tile(2769, 3403, 2);
const STEP: FightStep = { kind: 'fight', npc: 'Sir Mordred', npcId: MORDRED, anchor: HERE, strikes: true, budgetMs: 120_000 };
/** What one cast takes off him here. */
const DAMAGE = 4;

type Packet = 'press' | 'cast' | 'bite' | 'attack';

let tick: number;
let sent: Packet[];
/** A cast the server has read and not yet carried out. */
let waiting: boolean;
let readyAt: number;
let fired: number[];
let runes: number;
let food: number;
let hp: number;
let foeHp: number;
let up: boolean;
let drainAt: number;
let points: number;
let swings: number;
let levelUp: boolean;
let lines: string[];

/** One server tick: the packets in the order they were sent, his blow, then the account's own turn. */
function serve(): void {
    tick++;
    for (const packet of sent.splice(0)) {
        levelUp = false;
        waiting = packet === 'cast';
        if (packet === 'press') { up = !up; drainAt = tick + 5; }
        if (packet === 'bite') { food--; hp += 12; readyAt += 3; }
        if (packet === 'attack') { swings++; foeHp = Math.max(0, foeHp - DAMAGE); }
    }
    if (tick % 4 === 0 && !up) hp -= 4;
    if (waiting && tick >= readyAt && !levelUp) {
        fired.push(tick);
        waiting = false;
        runes--;
        readyAt = tick + 5;
        foeHp = Math.max(0, foeHp - DAMAGE);
    }
    if (up && tick >= drainAt) { points--; drainAt = tick + 5; }
}

beforeEach(() => {
    tick = 0;
    sent = [];
    waiting = false;
    readyAt = 0;
    fired = [];
    runes = 50;
    food = 8;
    hp = 20;
    foeHp = HITPOINTS;
    up = false;
    drainAt = Infinity;
    points = 43;
    swings = 0;
    levelUp = false;
    lines = [];
    spyOn(performance, 'now').mockImplementation(() => tick * 600);
    spyOn(reader, 'npcs').mockImplementation(() => [{
        index: 7, id: MORDRED, name: 'Sir Mordred', anim: -1, level: 39, size: 1, tile: HERE.translate(0, 1), networkTile: HERE.translate(0, 1), distance: 1,
        ops: ['Attack'], inCombat: true, health: foeHp, totalHealth: HITPOINTS, faceEntity: -1
    }] as never);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: -1, side: -1, chat: levelUp ? 6247 : -1 }));
    spyOn(reader, 'chatModalTexts').mockReturnValue(['Congratulations, you just advanced a magic level.', 'Your Magic level is now 14.']);
    spyOn(reader, 'selfAnim').mockReturnValue(-1);
    spyOn(reader, 'selfFaceEntity').mockReturnValue(-1);
    spyOn(Reachability, 'probeable').mockReturnValue(false);
    spyOn(EventSignal, 'pending').mockReturnValue(false);
    spyOn(Autocast, 'armed').mockReturnValue(false);
    spyOn(Equipment, 'items').mockReturnValue([]);
    spyOn(Game, 'tile').mockReturnValue(HERE);
    spyOn(Game, 'tick').mockImplementation(() => tick);
    spyOn(Game, 'autoRetaliateOn').mockReturnValue(false);
    spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
    spyOn(Game, 'castOnNpc').mockImplementation(async () => { sent.push('cast'); return true; });
    spyOn(Input, 'interactNpc').mockImplementation(() => { sent.push('attack'); return true; });
    spyOn(actions, 'ifButton').mockImplementation(() => { sent.push('press'); return true; });
    spyOn(Skills, 'level').mockImplementation(skill => skill === 'hitpoints' ? 20 : 13);
    spyOn(Skills, 'effective').mockImplementation(skill => skill === 'hitpoints' ? hp : 13);
    spyOn(Prayer, 'active').mockImplementation(() => up);
    spyOn(Prayer, 'set').mockImplementation(async (_, on) => { if (on !== up) sent.push('press'); return true; });
    spyOn(Inventory, 'count').mockImplementation(name => name === 'Mind rune' ? runes : 999);
    spyOn(Inventory, 'items').mockImplementation(() => Array.from({ length: food }, (_, slot) => new InvItem({ id: 379, name: 'Lobster', count: 1, slot, comId: 3214, ops: ['Eat'] })));
    spyOn(InvItem.prototype, 'interact').mockImplementation(() => { sent.push('bite'); return true; });
    spyOn(Sustain, 'run').mockResolvedValue(undefined);
    spyOn(Execution, 'delayTicks').mockImplementation(async (ticks = 1) => { for (let i = 0; i < ticks; i++) serve(); });
    spyOn(Execution, 'delayUntilTicks').mockImplementation(async condition => condition());
});

afterEach(() => {
    holdProtection(null);
    mock.restore();
});

const fight = (over: Partial<FightStep> = {}): Promise<boolean> => runFightStep({ ...STEP, ...over }, line => { lines.push(line); });

describe('Strikes thrown within the foe\'s reach', () => {
    test('go off every five ticks until it is down, with food for its blows', async () => {
        expect(await fight()).toBe(true);
        expect(swings).toBe(0);
        expect(fired.length).toBe(Math.ceil(HITPOINTS / DAMAGE));
        expect(food).toBeLessThan(8);
        expect(hp).toBeGreaterThan(0);
        const gaps = fired.slice(1).map((at, i) => at - fired[i]!);
        expect(gaps.every(gap => gap === 5 || (gap > 5 && gap <= 9))).toBe(true);
        expect(gaps.filter(gap => gap > 5).length).toBeLessThanOrEqual(8 - food);
    });

    test('under Protect from Melee cost neither food nor a point, and the presses hold no cast back', async () => {
        expect(await fight({ pray: 'melee' })).toBe(true);
        expect({ food, hp, points }).toEqual({ food: 8, hp: 20, points: 43 });
        expect(fired.slice(1).every((at, i) => at - fired[i]! === 5)).toBe(true);
        expect(QuestPrayerState.held).toBeNull();
    });

    test('are sent again at once when a level-up holds them back', async () => {
        const waits: number[] = [];
        spyOn(Execution, 'delayTicks').mockImplementation(async () => {
            if (fired.length === 2 && waits.length === 0) { levelUp = true; waits.push(tick); }
            serve();
        });
        await fight({ pray: 'melee' });
        expect(waits).toHaveLength(1);
        expect(fired[2]! - fired[1]!).toBeLessThanOrEqual(6);
    });

    test('give way to blows once the runes are gone', async () => {
        runes = 2;
        expect(await fight()).toBe(true);
        expect(fired.length).toBe(2);
        expect(swings).toBeGreaterThan(0);
    });

    test('are not begun without a rune to throw', async () => {
        runes = 0;
        expect(await fight()).toBe(false);
        expect(fired).toEqual([]);
        expect(swings).toBe(0);
        expect(lines.at(-1)).toContain('no Strike to throw at Sir Mordred');
    });
});

import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader, type NpcSnapshot } from '#/bot/adapter/ClientAdapter.js';
import { PrayerFlick } from '#/bot/api/prayer/PrayerFlick.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Input } from '#/bot/input/Input.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import { Scheduler } from '#/bot/runtime/Scheduler.js';

const MELEE = 'Protect from Melee';
const MELEE_COM = 5623;
const MELEE_VARP = 97;
const MAGIC = 'Protect from Magic';
const MAGIC_COM = 5621;
const MAGIC_VARP = 95;
const SELF_SLOT = 5;
/** A rate-4 melee npc in the combat table. */
const WARLORD = 477;
const startTick = BotHost.tickCount;

let sent: string[] = [];
let up = false;
let arriving = 0;
let blows: { damage: number; until: number }[] = [];
let foes: NpcSnapshot[] = [];
let facing = -1;
let chat = -1;
let script: unknown;
let ticker: (() => void) | null = null;

const foe = (index: number, over: Partial<NpcSnapshot> = {}): NpcSnapshot => ({
    index, id: WARLORD, name: 'Khazard warlord', level: 112, size: 1, anim: -1, distance: 1, inCombat: true, health: 100, totalHealth: 170,
    faceEntity: 32768 + SELF_SLOT, tile: { x: 1, z: 1, level: 0 }, networkTile: { x: 1, z: 1, level: 0 }, ops: [null, 'Attack', null, null, null], ...over
} as NpcSnapshot);

/** One server tick: the press sent on the last look lands, the foe swings if told to, the client looks. */
function tick(swing: 'none' | 'swing' = 'none'): void {
    BotHost.tickCount++;
    if (arriving % 2 === 1) up = !up;
    arriving = 0;
    if (swing === 'swing') blows = [{ damage: up ? 0 : 9, until: BotHost.tickCount * 30 + 70 }];
    ticker?.();
}

beforeEach(() => {
    sent = [];
    up = false;
    arriving = 0;
    blows = [];
    foes = [foe(7)];
    facing = 7;
    chat = -1;
    script = { aborted: false };
    ticker = null;
    BotHost.tickCount = 100;
    Object.defineProperty(Scheduler, 'active', { configurable: true, get: () => script });
    spyOn(BotHost, 'addTickListener').mockImplementation(cb => { ticker = cb; return () => { ticker = null; }; });
    spyOn(reader, 'npcs').mockImplementation(() => foes);
    spyOn(reader, 'selfSlot').mockReturnValue(SELF_SLOT);
    spyOn(reader, 'selfFaceEntity').mockImplementation(() => facing);
    spyOn(reader, 'selfBlows').mockImplementation(() => blows);
    spyOn(reader, 'modals').mockImplementation(() => ({ main: -1, side: -1, chat }));
    spyOn(reader, 'varp').mockImplementation(id => ((id === MELEE_VARP || id === MAGIC_VARP) && up ? 1 : 0));
    spyOn(Skills, 'effective').mockReturnValue(20);
    spyOn(Skills, 'level').mockReturnValue(43);
    spyOn(actions, 'ifButton').mockImplementation(com => { sent.push(`button ${com}`); arriving++; return true; });
    spyOn(Input, 'interactNpc').mockImplementation((index, op) => { sent.push(`npc ${index} op ${op}`); return true; });
});

afterEach(() => {
    PrayerFlick.stop();
    for (let i = 0; i < 4; i++) tick();
    mock.restore();
    BotHost.tickCount = startTick;
    Object.defineProperty(Scheduler, 'active', { configurable: true, writable: true, value: null });
});

describe('PrayerFlick', () => {
    test('raises the prayer at once and sends the attack again right behind the press', () => {
        PrayerFlick.start(MELEE);
        expect(sent).toEqual([`button ${MELEE_COM}`, 'npc 7 op 2']);
        expect(PrayerFlick.running(MELEE)).toBe(true);
    });

    test('goes down on the second blow, up again two ticks before the next, and takes no damage', () => {
        PrayerFlick.start(MELEE);
        const ups: boolean[] = [];
        for (let t = 1; t <= 21; t++) {
            tick(t % 4 === 1 && t > 1 ? 'swing' : 'none');
            ups.push(up);
        }
        expect(blows[0].damage).toBe(0);
        expect(ups.slice(9)).toEqual([false, false, true, true, false, false, true, true, false, false, true, true]);
    });

    test('against a caster ten tiles off it stays up, pressed down and up in one tick with the attack behind it', () => {
        foes = [foe(7, { distance: 10 })];
        PrayerFlick.start(MAGIC);
        const pressed = `button ${MAGIC_COM}`;
        expect(sent).toEqual([pressed, 'npc 7 op 2']);
        sent = [];
        for (let t = 1; t <= 12; t++) {
            tick(t % 4 === 1 && t > 1 ? 'swing' : 'none');
            expect(up).toBe(true);
        }
        expect(sent).toEqual(Array(4).fill([pressed, pressed, 'npc 7 op 2']).flat());
    });

    test('with no target it raises the prayer once and holds it, so a walk out is never interrupted', () => {
        facing = -1;
        PrayerFlick.start(MELEE);
        for (let t = 1; t <= 21; t++) tick(t % 4 === 1 ? 'swing' : 'none');
        expect(sent).toEqual([`button ${MELEE_COM}`]);
        expect(up).toBe(true);
    });

    test('leaves an open dialogue alone while nothing is on the account', () => {
        foes = [];
        chat = 4882;
        PrayerFlick.start(MELEE);
        expect(sent).toEqual([]);
        foes = [foe(7)];
        tick();
        expect(sent[0]).toBe(`button ${MELEE_COM}`);
    });

    // Why: Sir Mordred gives in at an empty bar, still facing the account, and Morgan's plea opens in the next tick.
    test('leaves the dialogue a beaten foe opens alone, and so does the press that ends the run', () => {
        PrayerFlick.start(MELEE);
        for (let t = 1; t <= 6; t++) tick(t === 5 ? 'swing' : 'none');
        foes = [foe(7, { health: 0 })];
        tick();
        sent = [];
        chat = 4882;
        for (let t = 0; t < 4; t++) tick();
        PrayerFlick.stop();
        for (let t = 0; t < 4; t++) tick();
        expect(sent).toEqual([]);
        chat = -1;
        for (let t = 0; t < 4; t++) tick();
        expect(up).toBe(false);
        expect(ticker).toBeNull();
    });

    test('an npc on another player or out of reach is not on the account', () => {
        foes = [foe(7), foe(8, { faceEntity: 32768 + 9 }), foe(9, { distance: 9 })];
        PrayerFlick.start(MELEE);
        for (let t = 1; t <= 9; t++) tick(t % 4 === 1 ? 'swing' : 'none');
        tick();
        expect(up).toBe(false);
    });

    test('stop puts the prayer down without attacking again, one still on its way included', () => {
        PrayerFlick.start(MELEE);
        sent = [];
        PrayerFlick.stop();
        expect(PrayerFlick.running()).toBe(false);
        tick();
        expect(up).toBe(true);
        tick();
        expect(up).toBe(false);
        tick();
        expect(ticker).toBeNull();
        expect(sent).toEqual([`button ${MELEE_COM}`]);
    });

    test('a stopped script ends the presses and drops the prayer', () => {
        PrayerFlick.start(MELEE);
        tick();
        expect(up).toBe(true);
        script = { aborted: true };
        chat = 4882;
        for (let i = 0; i < 4; i++) tick();
        expect(up).toBe(false);
        expect(ticker).toBeNull();
    });

    test('does not start without the level or the points', () => {
        spyOn(Skills, 'effective').mockReturnValue(0);
        PrayerFlick.start(MELEE);
        expect(PrayerFlick.running()).toBe(false);
        expect(sent).toEqual([]);
    });
});

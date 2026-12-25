import { afterEach, describe, expect, test } from 'bun:test';
import { CombatStyleController, defenceFreeMode, modePaysDefence, resolveCombatStyle, type CombatModeLabel } from '#/bot/api/combat/CombatStyle.js';
import { DefenceLock, lampSkillUnderLock } from '#/bot/api/combat/defenceLock.js';
import { defenceStyleFix } from '#/bot/scripts/AIOQuester/defenceFreeStyle.js';

const labels = (...names: string[]): CombatModeLabel[] => names.map((name, mode) => ({ mode, label: `(${name})` }));
const SCIMITAR = labels('Accurate', 'Aggressive', 'Controlled', 'Defensive');
const SWORD = labels('Accurate', 'Aggressive', 'Aggressive', 'Defensive');
const STAFF = labels('Accurate', 'Aggressive', 'Defensive');
const SPEAR = labels('Controlled', 'Controlled', 'Controlled', 'Defensive');
const POLEARM = labels('Controlled', 'Aggressive', 'Defensive');
const BOW: CombatModeLabel[] = [];

afterEach(() => { DefenceLock.on = false; });

describe('resolveCombatStyle with noDefence', () => {
    test('never falls back to Defensive or Controlled', () => {
        expect(resolveCombatStyle('defence', SCIMITAR, undefined, { noDefence: true })).toEqual({ requested: 'defence', effective: 'strength', mode: 1 });
        expect(resolveCombatStyle('controlled', SCIMITAR, undefined, { noDefence: true })?.mode).toBe(1);
        expect(resolveCombatStyle('strength', POLEARM, undefined, { noDefence: true })?.mode).toBe(1);
        expect(resolveCombatStyle('attack', POLEARM, undefined, { noDefence: true })?.mode).toBe(1);
    });

    test('refuses a spear, which has no Defence-free style', () => {
        expect(resolveCombatStyle('strength', SPEAR, undefined, { noDefence: true })).toBeNull();
        expect(resolveCombatStyle('strength', SPEAR)?.effective).toBe('defence');
    });

    test('resolves minimum among Attack and Strength only', () => {
        expect(resolveCombatStyle('minimum', SCIMITAR, { attack: 30, strength: 20, defence: 1 }, { noDefence: true })?.effective).toBe('strength');
        expect(resolveCombatStyle('minimum', SCIMITAR, { attack: 10, strength: 20, defence: 1 }, { noDefence: true })?.effective).toBe('attack');
        expect(resolveCombatStyle('minimum', SCIMITAR, { attack: 10, strength: 20, defence: 1 })?.effective).toBe('defence');
    });

    test('the controller follows DefenceLock', () => {
        const controller = new CombatStyleController({ offeredModes: () => STAFF, currentMode: () => 2, selectMode: () => true });
        expect(controller.mode('defence')).toBe(2);
        DefenceLock.on = true;
        expect(controller.mode('defence')).toBe(1);
    });
});

describe('modePaysDefence', () => {
    test('reads the labelled melee buttons', () => {
        expect(modePaysDefence(2, SCIMITAR)).toBe(true);
        expect(modePaysDefence(2, SWORD)).toBe(false);
        expect(modePaysDefence(2, STAFF)).toBe(true);
        expect(modePaysDefence(0, POLEARM)).toBe(true);
        expect(modePaysDefence(1, POLEARM)).toBe(false);
    });

    test('treats an unlabelled tab as ranged, where Longrange is mode 2', () => {
        expect(modePaysDefence(0, BOW)).toBe(false);
        expect(modePaysDefence(1, BOW)).toBe(false);
        expect(modePaysDefence(2, BOW)).toBe(true);
    });

    test('is unknown while the tab is unread', () => {
        expect(modePaysDefence(0, null)).toBeNull();
    });
});

describe('defenceFreeMode', () => {
    test('prefers Aggressive, then Accurate, then Rapid on a bow', () => {
        expect(defenceFreeMode(STAFF)).toBe(1);
        expect(defenceFreeMode(labels('Accurate', 'Defensive'))).toBe(0);
        expect(defenceFreeMode(BOW)).toBe(1);
        expect(defenceFreeMode(SPEAR)).toBeNull();
    });
});

describe('defenceStyleFix', () => {
    test('moves a swapped-in staff off the mode a sword left behind', () => {
        expect(defenceStyleFix(2, SWORD)).toEqual({ kind: 'ok' });
        expect(defenceStyleFix(2, STAFF)).toEqual({ kind: 'switch', mode: 1 });
        expect(defenceStyleFix(2, BOW)).toEqual({ kind: 'switch', mode: 1 });
        expect(defenceStyleFix(0, SPEAR)).toEqual({ kind: 'none' });
        expect(defenceStyleFix(3, null)).toEqual({ kind: 'ok' });
    });
});

describe('lampSkillUnderLock', () => {
    test('rubs for Strength instead of Defence only while the lock is on', () => {
        expect(lampSkillUnderLock('defence')).toBe('defence');
        DefenceLock.on = true;
        expect(lampSkillUnderLock('defence')).toBe('strength');
        expect(lampSkillUnderLock('Defense')).toBe('strength');
        expect(lampSkillUnderLock('prayer')).toBe('prayer');
    });
});

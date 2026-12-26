import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { CoverCaster } from '#/bot/api/ai/quests/coverFight.js';
import { fight } from '#/bot/api/ai/quests/defs/trollstronghold/combat.js';
import { beatsGuards, couldBeatGuards, trollStyles } from '#/bot/api/ai/quests/defs/trollstronghold/fights.js';
import { decide, ITEM, stealCellKey, TROLL_STAGE, trollstronghold } from '#/bot/api/ai/quests/defs/trollstronghold/index.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import { COVERS } from '#/bot/api/ai/quests/fight/covers.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { QuestLoadout } from '#/bot/api/ai/quests/gear.js';
import { QuestPrayerState } from '#/bot/api/ai/quests/prayer.js';
import { GameMessages } from '#/bot/api/chatbox/gameMessages.js';
import { Equipment } from '#/bot/api/equipment/Equipment.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { GroundItems } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Autocast } from '#/bot/api/magic/Autocast.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Sustain } from '#/bot/api/sustain/Sustain.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { customName, nameCounts } from '../../../../lib/questSteps.js';

const RUNE_SCIMITAR = 1333;
const ADAMANT_SCIMITAR = 1331;
const MITHRIL_SCIMITAR = 1329;
const ARMOUR = ['Rune full helm', 'Rune platebody', 'Rune platelegs', 'Rune kiteshield'];
const ARMOUR_IDS = [1163, 1127, 1079, 1201];
const FALADOR = { x: 2946, z: 3369, level: 0 };
const ARENA = { x: 2912, z: 3613, level: 0 };
const PRISON = { x: 2833, z: 10078, level: 0 };
const LOBSTERS = Array<string>(8).fill('Lobster');
const quiet = () => {};

function account(level: number, magic: number, prayer: number, extra: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        journal: 'inProgress', stage: TROLL_STAGE.STARTED, progress: { stage: TROLL_STAGE.STARTED, flags: new Set() },
        inv: nameCounts([...LOBSTERS, 'Coins']), worn: new Set(['climbing boots', 'rune scimitar']), wornIds: new Set([RUNE_SCIMITAR]),
        noProgress: 0, bank: nameCounts([]), bankIds: new Map(), bankKnown: true, bankCoins: 100_000, freeSlots: 18, tile: FALADOR,
        attack: level, strength: level, defence: level, hitpoints: level + 3, magic, prayerLevel: prayer, prayer, ...extra
    };
}

/** The same account in rune, with this in its pack. */
const armoured = (level: number, magic: number, prayer: number, pack: Record<string, number> = { lobster: 8 }, extra: Partial<QuestSnapshot> = {}): QuestSnapshot => account(level, magic, prayer, {
    worn: new Set(['climbing boots', 'rune scimitar', ...ARMOUR.map(name => name.toLowerCase())]), wornIds: new Set([RUNE_SCIMITAR, ...ARMOUR_IDS]),
    inv: new Map(Object.entries(pack)), freeSlots: 28 - (pack.lobster ?? 0), ...extra
});

/** At a later point of the quest. */
const at = (stage: number, tile = ARENA): Partial<QuestSnapshot> => ({ stage, progress: { stage, flags: new Set() }, tile });

const retaliates = (snap: QuestSnapshot): boolean => trollstronghold.autoRetaliate instanceof Function && trollstronghold.autoRetaliate(snap);

beforeEach(() => {
    QuestFood.name = 'Lobster';
    QuestLoadout.current = null;
});
afterEach(() => mock.restore());

describe('how the account takes the trolls', () => {
    const BY_HAND = { dad: 'melee', general: 'melee' } as const;
    const SHOT = { dad: 'cast', general: 'cast' } as const;

    test('both by hand under the prayer, and as before while a level is unread', () => {
        expect(trollStyles(account(40, 50, 43))).toEqual(BY_HAND);
        expect(trollStyles({ ...account(1, 50, 1), attack: undefined })).toEqual(BY_HAND);
    });

    test('by hand under the prayer from the level that hurts Dad faster than he heals', () => {
        const praying = (level: number, scimitar: number): QuestSnapshot => account(level, 15, 43, { wornIds: new Set([scimitar]) });
        expect(trollStyles(praying(33, ADAMANT_SCIMITAR))).toEqual(BY_HAND);
        expect(trollStyles(praying(29, MITHRIL_SCIMITAR))).toEqual(SHOT);
    });

    test('both with Strikes from Magic 15 where Dad takes more than eight lobsters', () => {
        expect(trollStyles(account(1, 15, 1))).toEqual(SHOT);
        expect(trollStyles(account(40, 15, 1), ARMOUR)).toEqual(SHOT);
    });

    test.each([
        { what: 'on the lobsters every quest carries', level: 50, magic: 50 },
        { what: 'on more of them where its Strikes do not outpace his healing', level: 40, magic: 14 },
        { what: 'with the lowest Strike for the general', level: 50, magic: 1 }
    ])('Dad by hand and the general with Strikes: $what', ({ level, magic }) => {
        expect(trollStyles(account(level, magic, 1), ARMOUR)).toEqual({ dad: 'melee', general: 'cast' });
    });

    test('the general by hand without the prayer once sixteen lobsters win him', () => {
        expect(trollStyles(account(80, 50, 1), ARMOUR).general).toBe('cast');
        expect(trollStyles(account(82, 50, 1), ARMOUR)).toEqual(BY_HAND);
    });

    test('a cell guard is judged against the armour the account is about to put on', () => {
        expect(couldBeatGuards(account(40, 1, 1), [])).toBe(false);
        expect(couldBeatGuards(account(40, 1, 1), ARMOUR)).toBe(true);
    });
});

describe('the kit for them', () => {
    beforeEach(() => { spyOn(Skills, 'level').mockReturnValue(30); });

    test('runes for both fights, and no weapon asked for', () => {
        const step = decide(account(20, 20, 1, { worn: new Set(['climbing boots']), wornIds: new Set() }));
        expect(step).toMatchObject({ kind: 'buy', item: 'Mind rune' });
        const packed = ['Mind rune', 'Air rune', 'Fire rune'];
        const full = account(20, 20, 1, { inv: new Map([...nameCounts([...LOBSTERS]), ...packed.map(rune => [rune.toLowerCase(), 2000] as const)]) });
        expect(customName(decide(full))).toContain('Dad');
        expect(retaliates(full)).toBe(false);
    });

    test('one trip packs the food for Dad, the runes for the general and the bites between them', () => {
        const larder = { bank: new Map([['lobster', 40], ['mind rune', 500], ['air rune', 900], ['earth rune', 900]]) };
        expect(decide(armoured(50, 9, 1, { lobster: 8 }, larder))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 4 }] });
        expect(decide(armoured(50, 9, 1, { lobster: 12 }, larder))).toMatchObject({
            kind: 'withdraw', items: [{ name: 'Mind rune', qty: 250 }, { name: 'Earth rune', qty: 500 }, { name: 'Air rune', qty: 250 }]
        });
        const packed = armoured(50, 9, 1, { lobster: 12, 'mind rune': 250, 'earth rune': 500, 'air rune': 250 }, { ...larder, freeSlots: 13 });
        expect(customName(decide(packed))).toContain('Dad');
        expect(retaliates(packed)).toBe(true);
    });

    test('the food for Dad leaves the runes their slots', () => {
        const packing = (freeSlots: number) => decide(armoured(45, 13, 1, { lobster: 8 }, { bank: new Map([['lobster', 40]]), freeSlots }));
        expect(packing(10)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 7 }] });
        expect(packing(9).kind).toBe('wait');
    });

    test('a pack of two foods is drawn for once', () => {
        const larder = { bank: new Map([['swordfish', 40], ['mind rune', 500], ['air rune', 900], ['earth rune', 900]]) };
        const step = decide(armoured(45, 9, 1, { lobster: 8 }, larder));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Swordfish' }] });
        const drawn = step.kind === 'withdraw' ? step.items[0]!.qty : 0;
        expect(decide(armoured(45, 9, 1, { lobster: 8, swordfish: drawn }, { ...larder, freeSlots: 20 - drawn }))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Mind rune' }, {}, {}] });
    });

    test('armour stays in the bank of an account that shoots', () => {
        const step = decide(account(20, 20, 1, { bank: nameCounts(['Rune scimitar', 'Rune platebody', 'Mind rune']), worn: new Set(['climbing boots']) }));
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Mind rune' }] });
    });

    test('a level that wins neither way names the Magic that would', () => {
        const step = decide(account(20, 5, 1));
        expect(step.kind === 'wait' && step.reason).toContain('from Magic 15');
    });

    test('up the mountain it goes on while a Strike is left, and back to the shop with none', () => {
        const spent = account(20, 20, 1, { tile: ARENA, inv: new Map([...nameCounts(LOBSTERS), ['mind rune', 3], ['air rune', 20], ['fire rune', 20]]) });
        expect(customName(decide(spent))).toContain('Dad');
        expect(decide({ ...spent, inv: nameCounts(LOBSTERS) })).toMatchObject({ kind: 'buy' });
    });

    test('a pocket out of reach stops an account that a woken guard would beat', () => {
        spyOn(Skills, 'level').mockReturnValue(29);
        const step = decide(account(20, 20, 1));
        expect(step.kind === 'wait' && step.reason).toContain('Thieving 30');
        expect(decide(account(40, 1, 43)).kind).not.toBe('wait');
    });

    test('an account that shoots both takes its armour along for guards it has to kill', () => {
        const bare = account(40, 15, 1, { worn: new Set(['climbing boots', 'rune scimitar']), bank: nameCounts([...ARMOUR, 'Mind rune']) });
        expect(decide(bare)).toMatchObject({ kind: 'withdraw', items: [{ name: 'Mind rune' }] });
        spyOn(Skills, 'level').mockReturnValue(29);
        const step = decide(bare);
        expect(step.kind === 'withdraw' && step.items.map(({ name }) => name).sort()).toEqual([...ARMOUR].sort());
    });

    test('a banked shield does not take turns with a two-handed sword', () => {
        const step = decide(account(40, 1, 43, { worn: new Set(['climbing boots', 'rune 2h sword']), bank: nameCounts(['Rune kiteshield']) }));
        expect(step.kind).not.toBe('withdraw');
    });
});

describe('the armour on the way', () => {
    const PACK = { lobster: 6, 'mind rune': 400, 'water rune': 400, 'air rune': 400 };
    /** An account at 50 with its armour off for the spells. */
    const undressed = (extra: Partial<QuestSnapshot>, pack: Record<string, number> = {}): QuestSnapshot => account(50, 5, 1, {
        inv: new Map(Object.entries({ ...PACK, ...Object.fromEntries(ARMOUR.map(name => [name.toLowerCase(), 1])), ...pack })), freeSlots: 11, ...extra
    });

    beforeEach(() => { spyOn(Skills, 'level').mockReturnValue(30); });

    test('stays off while the general is ahead, and the account does not hit back', () => {
        const snap = undressed(at(TROLL_STAGE.DEFEATED_DAD));
        expect(customName(decide(snap))).toContain('Troll General');
        expect(retaliates(snap)).toBe(false);
    });

    test.each([
        { what: 'for Dad', extra: at(TROLL_STAGE.STARTED), keys: 0 },
        { what: 'with the key in the pack', extra: at(TROLL_STAGE.DEFEATED_DAD), keys: 1 },
        { what: 'in the prison', extra: at(TROLL_STAGE.ENTERED_PRISON, PRISON), keys: 0 }
    ])('is put on $what', ({ extra, keys }) => {
        const snap = undressed(extra, keys ? { 'prison key': keys } : {});
        expect(customName(decide(snap))).toBe(`wear ${['Rune platebody', 'Rune platelegs', 'Rune full helm', 'Rune kiteshield'].join(', ')}`);
        expect(retaliates(snap)).toBe(true);
    });

    test.each([
        { what: 'goes back on before the throwers', tile: ARENA, put: ['Rune platebody', 'Rune platelegs', 'Rune full helm', 'Rune kiteshield'] },
        { what: 'stays off in the stronghold, where the general is shot next', tile: PRISON, put: [] }
    ])('$what, and the weapon stays in the pack', async ({ tile, put }) => {
        const order: string[] = [];
        spyOn(Game, 'tile').mockReturnValue(new Tile(tile.x, tile.z, tile.level));
        spyOn(EventSignal, 'pending').mockReturnValue(false);
        spyOn(Inventory, 'contains').mockReturnValue(false);
        spyOn(GroundItems, 'query').mockReturnValue({ name: () => ({ within: () => ({ nearest: () => null }) }) } as never);
        spyOn(Equipment, 'contains').mockReturnValue(false);
        spyOn(Equipment, 'equip').mockImplementation(async name => { order.push(String(name)); return true; });
        spyOn(Traversal, 'walkResilient').mockImplementation(async () => { order.push('walk'); return false; });
        const step = decide(undressed(at(TROLL_STAGE.DEFEATED_DAD, tile), { 'adamant longsword': 1 }));
        if (step.kind !== 'custom') throw new Error(`expected the general, got ${step.kind}`);
        expect(await step.run(quiet)).toBe(false);
        expect(order).toEqual([...put, 'walk']);
    });

    test('the piece in the pack is put on though the bank holds a better one', () => {
        const snap = account(50, 5, 1, { ...at(TROLL_STAGE.ENTERED_PRISON, PRISON), inv: new Map([['lobster', 6], ['adamant platebody', 1]]), bank: nameCounts(['Rune platebody']) });
        expect(customName(decide(snap))).toBe('wear Adamant platebody');
    });

    test('an account out of Strikes goes back for more before the general', () => {
        const spent = armoured(50, 5, 1, { lobster: 6 }, { ...at(TROLL_STAGE.DEFEATED_DAD), bank: new Map([['lobster', 40], ['mind rune', 400], ['water rune', 400], ['air rune', 400]]) });
        expect(decide(spent)).toMatchObject({ kind: 'withdraw' });
    });
});

test('a woken guard is fought by the account that beats him', () => {
    expect(beatsGuards(account(40, 1, 43))).toBe(true);
    expect(beatsGuards(account(40, 1, 1))).toBe(false);
});

describe('the shared fight loop', () => {
    let tick: number;
    const dad = { id: 1125, index: 7, name: 'Dad', interact: async () => true } as never;

    beforeEach(() => {
        tick = 1;
        spyOn(EventSignal, 'pending').mockReturnValue(false);
        spyOn(Autocast, 'armed').mockReturnValue(false);
        spyOn(Game, 'autoRetaliateOn').mockReturnValue(false);
        spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
        spyOn(Game, 'tick').mockImplementation(() => tick);
        spyOn(Sustain, 'run').mockResolvedValue(undefined);
        spyOn(Inventory, 'count').mockReturnValue(500);
        spyOn(Skills, 'effective').mockReturnValue(20);
        spyOn(Execution, 'delayTicks').mockImplementation(async (ticks = 1) => { tick += ticks; });
    });

    test('shoots from cover with no prayer up until the fight is won', async () => {
        const held: unknown[] = [];
        spyOn(CoverCaster.prototype, 'act').mockImplementation(async function (this: CoverCaster) {
            this.casts++;
            tick += 5;
            held.push(QuestPrayerState.held);
            return true;
        });
        let looks = 0;
        const lines: string[] = [];
        expect(await fight({ what: 'Dad', target: () => dad, won: () => ++looks > 3, guard: 100, cover: COVERS.dad }, m => { lines.push(m); })).toBe(true);
        expect(held).toEqual(['none', 'none', 'none']);
        expect(QuestPrayerState.held).toBeNull();
        expect(lines.at(-1)).toContain('3 casts from cover');
    });

    test('a refused spell asks the quest for a foe of its own', async () => {
        spyOn(CoverCaster.prototype, 'act').mockImplementation(async () => {
            tick++;
            GameMessages.record('Someone else is fighting that.');
            return true;
        });
        const missing = mock(async () => false);
        expect(await fight({ what: 'Dad', target: () => dad, won: () => false, guard: 100, cover: COVERS.dad, onMissing: missing }, quiet)).toBe(false);
        expect(missing).toHaveBeenCalledTimes(1);
    });
});

describe('picking the pocket of a guard that beats the account', () => {
    test('walks out of his reach when he wakes and comes back for the pocket', async () => {
        let awake = true;
        let picks = 0;
        const at: string[] = [];
        let here = new Tile(2833, 10078, 0);
        spyOn(EventSignal, 'pending').mockReturnValue(false);
        spyOn(Game, 'tile').mockImplementation(() => here);
        spyOn(Game, 'setAutoRetaliate').mockReturnValue(true);
        spyOn(Sustain, 'run').mockResolvedValue(undefined);
        spyOn(Skills, 'effective').mockReturnValue(30);
        spyOn(Inventory, 'contains').mockImplementation(() => picks > 0);
        spyOn(Inventory, 'count').mockImplementation(() => picks);
        spyOn(GroundItems, 'query').mockReturnValue({ name: () => ({ within: () => ({ nearest: () => null }) }) } as never);
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
        spyOn(Execution, 'delayUntil').mockImplementation(async done => done());
        spyOn(Traversal, 'walkResilient').mockImplementation(async tile => {
            here = new Tile(tile.x, tile.z, tile.level);
            at.push(`${here}`);
            if (here.z > 10090) awake = false;
            return true;
        });
        const twig = { index: 3, interact: async (op: string) => { if (op === 'Pickpocket') picks++; else throw new Error(`${op} on a guard that wins`); return true; } };
        spyOn(Npcs, 'query').mockImplementation(() => {
            let op = '';
            const query = {
                name: () => query, where: () => query, within: () => query,
                action: (wanted: string) => { op = wanted; return query; },
                nearest: () => (op === 'Pickpocket' ? !awake : awake) ? twig : null
            };
            return query as never;
        });
        expect(await stealCellKey('Twig', ITEM.CELL_KEY_1, new Tile(2833, 10078, 0), quiet, false)).toBe(true);
        expect(at).toHaveLength(2);
        expect(picks).toBe(1);
    });
});

import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { decide, liveFortressStep, liveMordredBriefed, liveResetMordredBrief } from '#/bot/api/ai/quests/defs/merlinscrystal.js';
import type { QuestSnapshot } from '#/bot/api/ai/quests/engine/types.js';
import * as openFight from '#/bot/api/ai/quests/exec/openFight.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { EventSignal } from '#/bot/api/execution/EventSignal.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Locs } from '#/bot/api/locs/Locs.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';
import Tile from '#/bot/geometry/Tile.js';
import { customName } from '../../../../lib/questSteps.js';

const RUNE_SCIMITAR = 1333;
const LOBSTER = 379;
const BAT_BONES = 530;
const TOWER = new Tile(2769, 3403, 2);
const BANK = new Tile(2725, 3491, 0);
const RUNES: [string, number][] = [['mind rune', 200], ['air rune', 600], ['fire rune', 600]];

function account(level: number, magic: number, over: Partial<QuestSnapshot> = {}, lobsters = 0): QuestSnapshot {
    const inv = new Map<string, number>([...over.inv ?? [], ...lobsters ? [['lobster', lobsters] as const] : []]);
    return {
        journal: 'inProgress', stage: 3, worn: new Set(), wornIds: new Set([RUNE_SCIMITAR]), noProgress: 0, bankCoins: 100_000,
        bankKnown: true, bank: new Map(), bankIds: new Map(), freeSlots: 28 - lobsters - (over.inv?.size ?? 0), tile: BANK,
        attack: level, strength: level, defence: level, hitpoints: level, prayerLevel: 1, prayer: 1, magic,
        ...over, inv, invIds: new Map(lobsters ? [[LOBSTER, lobsters]] : [])
    };
}

let food: string | null;
beforeEach(() => { food = QuestFood.name; QuestFood.name = 'Lobster'; });
afterEach(() => { QuestFood.name = food; mock.restore(); liveResetMordredBrief(); });

describe('packing for Sir Mordred', () => {
    test('an armed account that wins as it stands goes to him without a stop', () => {
        const ready = account(60, 1, { bankKnown: false }, 8);
        expect(customName(decide({ ...ready, stage: 1 }))).toBe('opening (knights + fortress)');
        expect(customName(decide(ready))).toBe('fortress (Mordred + Morgan)');
        expect(decide(account(60, 1, { wornIds: new Set(), bank: new Map([['rune scimitar', 1]]), bankIds: new Map([[RUNE_SCIMITAR, 1]]) }, 8)))
            .toMatchObject({ kind: 'withdraw', items: [{ name: 'Rune scimitar' }] });
    });

    test('one too weak for him by hand packs runes and then food for Strikes', () => {
        const bank = new Map<string, number>([...RUNES, ['lobster', 100]]);
        expect(decide(account(15, 13, { bank }))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Mind rune' }, {}, {}] });
        const runed = account(15, 13, { bank, inv: new Map(RUNES) });
        const step = decide(runed);
        expect(step).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster' }] });
        const lobsters = step.kind === 'withdraw' ? Number(step.items[0]!.qty) : 0;
        expect(lobsters).toBeLessThan(15);
        expect(customName(decide(account(15, 13, { bank, inv: new Map(RUNES) }, lobsters)))).toBe('fortress (Mordred + Morgan)');
    });

    test('one that wins neither way is told the Magic that would', () => {
        expect(decide(account(12, 1))).toMatchObject({ kind: 'wait', reason: expect.stringContaining('Strikes win from Magic 9') });
    });

    test('a pack that no longer wins is eaten to the end, and then filled again', () => {
        const spent = { tile: TOWER, inv: new Map([['mind rune', 1]]) };
        expect(customName(decide(account(15, 13, spent, 2)))).toBe('fortress (Mordred + Morgan)');
        expect(customName(decide(account(15, 13, spent)))).toBe('leave the fortress to pack for Mordred');
    });
});

describe('the bones of a giant bat', () => {
    const after = { stage: 4, inv: new Map([['excalibur', 1]]) };

    test('are fought for with what is left in the pack', async () => {
        const fights: unknown[] = [];
        spyOn(Traversal, 'walkResilient').mockImplementation(async ({ x, z }) => { fights.push(`walk ${x},${z}`); return true; });
        spyOn(Game, 'setCombatStyle').mockReturnValue(true);
        spyOn(openFight, 'dropOf').mockReturnValue(null);
        spyOn(openFight, 'runOpenFight').mockImplementation(async (fight, style) => { fights.push(`${style} ${fight.melee.foe.name}`); return true; });
        spyOn(openFight, 'takeDrop').mockImplementation(async id => { fights.push(id); return true; });
        for (const snap of [account(40, 1, after), account(10, 13, { stage: 4, inv: new Map([...after.inv, ...RUNES]) }, 8)]) {
            const step = decide(snap);
            expect(customName(step)).toBe('kill a Giant bat for bones');
            if (step.kind === 'custom') expect(await step.run(() => {})).toBe(true);
        }
        expect(fights).toEqual(['walk 2755,3402', 'melee Giant bat', BAT_BONES, 'walk 2755,3402', 'cast Giant bat', BAT_BONES]);
    });

    test('are packed for when it is not enough', () => {
        expect(decide(account(12, 1, { ...after, bank: new Map([['lobster', 100]]) }))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster' }] });
    });
});

describe('the fortress', () => {
    const LEVEL_UP = 'Congratulations, you just advanced an attack level.';
    const MORGAN = ['Tell me how to untrap Merlin and I might.', 'No! Now I kill him.'];
    let tile: Tile;
    let pages: (string | string[])[];
    let doorOpens: boolean;
    let events: string[];

    const things: Record<string, () => void> = {
        'Climb-up': () => { tile = new Tile(tile.x, tile.z, tile.level + 1); },
        'Climb-down': () => { tile = new Tile(tile.x, tile.z, tile.level - 1); },
        'Hide-in': () => { tile = new Tile(2801, 3443, 0); },
        'Open': () => {}
    };
    const query = (op = ''): object => ({
        name: () => query(op), within: () => query(op), action: (name: string) => query(name),
        nearest: () => ({ interact: async () => { events.push(op); things[op]!(); return true; } })
    });

    beforeEach(() => {
        liveResetMordredBrief();
        tile = new Tile(2778, 3401, 0);
        pages = [];
        doorOpens = true;
        events = [];
        const walk = async (to: { x: number; z: number; level: number }): Promise<boolean> => {
            if (to.x === 2758 && !doorOpens) return false;
            tile = new Tile(to.x, to.z, to.level);
            return true;
        };
        spyOn(Game, 'tile').mockImplementation(() => tile);
        spyOn(Game, 'setCombatStyle').mockReturnValue(true);
        spyOn(EventSignal, 'pending').mockReturnValue(false);
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        spyOn(Traversal, 'walkTo').mockImplementation(walk as never);
        spyOn(Traversal, 'walkResilient').mockImplementation(walk as never);
        spyOn(Locs, 'query').mockImplementation(() => query() as never);
        spyOn(ChatDialog, 'isOpen').mockImplementation(() => pages.length > 0);
        spyOn(ChatDialog, 'canContinue').mockImplementation(() => typeof pages[0] === 'string');
        spyOn(ChatDialog, 'options').mockImplementation(() => Array.isArray(pages[0]) ? pages[0] : []);
        spyOn(ChatDialog, 'continue').mockImplementation(async () => { pages.shift(); return true; });
        spyOn(ChatDialog, 'chooseOption').mockImplementation(async option => { events.push(`${option}`); pages.shift(); return true; });
        spyOn(openFight, 'runOpenFight').mockImplementation(async ({ melee }, style, { retreat }) => {
            events.push(`${style} ${melee.foe.name} on floor ${tile.level}, out to ${retreat?.x},${retreat?.z}`);
            return true;
        });
    });

    const FIGHT = 'melee Sir Mordred on floor 2, out to 2769,3397';

    test('is climbed, fought and left by the front door in one step', async () => {
        pages = [];
        spyOn(openFight, 'runOpenFight').mockImplementation(async () => {
            events.push('fight');
            pages = [LEVEL_UP, 'STOP! Please... spare my son.', MORGAN, ['OK I will go do all that.']];
            return true;
        });
        await liveFortressStep(() => {});
        expect(events).toEqual(['Climb-up', 'Climb-up', 'fight', MORGAN[0]!, 'OK I will go do all that.', 'Climb-down', 'Climb-down']);
        expect(liveMordredBriefed()).toBe(true);
        expect(tile).toMatchObject({ x: 2758, z: 3401, level: 0 });
    });

    test('a level-up box alone is not taken for Morgan', async () => {
        pages = [LEVEL_UP];
        await liveFortressStep(() => {});
        expect(events).toEqual(['Climb-up', 'Climb-up', FIGHT]);
        expect(liveMordredBriefed()).toBe(false);
        expect(tile.level).toBe(2);
    });

    test('the crate is ridden home only once the door stays shut', async () => {
        pages = [MORGAN];
        doorOpens = false;
        await liveFortressStep(() => {});
        expect(events).toEqual([MORGAN[0]!, 'Open', 'Open', 'Open', 'Hide-in']);
        expect(tile).toMatchObject({ x: 2801, z: 3443 });
    });
});

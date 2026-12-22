import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { PP_STAGE, decide, parsePriestPerilJournal } from '#/bot/api/ai/quests/defs/priestperil.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import * as fightExec from '#/bot/api/ai/quests/exec/fight.js';
import * as primitives from '#/bot/api/ai/quests/exec/primitives.js';
import * as steps from '#/bot/api/ai/quests/exec/steps.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { GroundItem } from '#/bot/api/grounditems/GroundItems.js';
import { Inventory, InvItem } from '#/bot/api/inventory/Inventory.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { reader } from '#/bot/adapter/ClientAdapter.js';
import Tile from '#/bot/geometry/Tile.js';
import { customName, itemCounts, nameCounts, talkTarget } from '../../../../lib/questSteps.js';

const RUNE_SCIMITAR = 1333;
const GOLDEN_KEY = 2944;
const EAST_BANK = new Tile(3253, 3420, 0);
const TEMPLE = new Tile(3412, 3487, 0);
const quiet = () => {};

/** An account of this level at this stage, sword in hand, with a bank of lobsters. */
function account(level: number, stage: number, change: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        journal: 'inProgress', progress: { stage, flags: new Set() }, inv: new Map(), worn: new Set(['rune scimitar']), wornIds: new Set([RUNE_SCIMITAR]),
        bank: new Map([['lobster', 60]]), bankKnown: true, bankCoins: 0, freeSlots: 28, noProgress: 0, magic: 1, prayer: 1, prayerLevel: 1,
        attack: level, strength: level, defence: level, hitpoints: level + 3, tile: EAST_BANK, ...change
    };
}

const run = (step: QuestStep): Promise<boolean> => step.kind === 'custom' ? step.run(quiet) : Promise.resolve(false);

let food: string | null;
beforeEach(() => {
    food = QuestFood.name;
    QuestFood.name = 'Lobster';
});
afterEach(() => {
    QuestFood.name = food;
    mock.restore();
});

describe('the stage in the journal', () => {
    test.each([
        { stage: PP_STAGE.STARTED, line: '@dre@Drezel@dbl@ lives in a @dre@temple@dbl@ to the @dre@east@dbl@ of Varrock Palace. I should head there and @dre@investigate@dbl@' },
        { stage: PP_STAGE.KILL_DOG, line: '@dbl@He told me that there was an annoying @dre@dog@dbl@ below the temple, and has asked me to @dre@kill it@dbl@ for him' },
        { stage: PP_STAGE.DOG_KILLED, line: '@dbl@I should tell @dre@King Roald@dbl@ everything\'s fine with @dre@Drezel@dbl@ now' },
        { stage: PP_STAGE.RETURN, line: '@dbl@I must return to the @dre@temple@dbl@ and find out what happened to the real @dre@Drezel' },
        { stage: PP_STAGE.FIND_KEY, line: '@dbl@I need to find the @dre@key@dbl@ to his cell and free him!' },
        { stage: PP_STAGE.FREED, line: '@dbl@but I still have to do something about that @dre@vampire' },
        { stage: PP_STAGE.WATER_POURED, line: '@dbl@I should speak to @dre@Drezel@dbl@ again' },
        { stage: PP_STAGE.MAUSOLEUM, line: '@dbl@I should head downstairs to the @dre@monument@dbl@ like @dre@Drezel@dbl@ asked me to' },
        { stage: PP_STAGE.ESSENCE, line: '@dbl@I need to bring Drezel @dre@fifty rune essences@dbl@ to undo the damage' }
    ])('$stage', ({ stage, line }) => {
        const struck = stage > PP_STAGE.KILL_DOG ? ['@str@temple, and asked me to kill it, which I did easily.'] : [];
        expect(parsePriestPerilJournal(['@str@I spoke to King Roald who asked me to investigate why his', ...struck, line])).toEqual({ stage, flags: new Set() });
    });

    test('a page of some other quest reads as nothing', () => {
        expect(parsePriestPerilJournal(['@str@I spoke to King Roald who asked me to investigate why his'])).toBeUndefined();
    });
});

describe('the way to the key', () => {
    test('each stage goes straight to its own leg', () => {
        const leg = (stage: number): string | null => customName(decide(account(40, stage)));
        expect(leg(PP_STAGE.STARTED)).toBe('knock at the temple');
        expect(leg(PP_STAGE.KILL_DOG)).toBe('kill the Temple guardian');
        expect(talkTarget(decide(account(40, PP_STAGE.DOG_KILLED)))).toBe('King Roald');
        expect(leg(PP_STAGE.RETURN)).toBe('hear Drezel through his cell door');
        expect(leg(PP_STAGE.FIND_KEY)).toBe('take the golden key from a monk');
        expect(leg(PP_STAGE.FREED)).toBe('locate phase');
        expect(leg(PP_STAGE.MAUSOLEUM)).toBe('essence delivery');
    });

    test('food for the dog and the monk is drawn in one go before the temple, and none for a strong account or one that prays', () => {
        const draw = (level: number, stage: number) => {
            const step = decide(account(level, stage));
            return step.kind === 'withdraw' ? step.items[0]!.qty : 0;
        };
        expect(decide(account(20, PP_STAGE.STARTED))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster' }], bank: EAST_BANK });
        expect(draw(20, PP_STAGE.STARTED)).toBeGreaterThan(draw(20, PP_STAGE.FIND_KEY));
        expect(draw(20, PP_STAGE.FIND_KEY)).toBeGreaterThan(0);
        expect(draw(40, PP_STAGE.STARTED)).toBe(0);
        expect(customName(decide(account(20, PP_STAGE.KILL_DOG, { prayer: 43, prayerLevel: 43, inv: nameCounts(Array<string>(3).fill('Lobster')) })))).toBe('kill the Temple guardian');
    });

    test('an account that cannot win both on one pack takes them on two', () => {
        expect(decide(account(12, PP_STAGE.STARTED))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 8 }] });
        expect(decide(account(12, PP_STAGE.FIND_KEY))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 27 }] });
        expect(decide(account(12, PP_STAGE.FIND_KEY, { magic: 13 }))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 15 }] });
    });

    test('one the dog would beat waits, and says why', () => {
        const step = decide(account(3, PP_STAGE.KILL_DOG));
        expect(step.kind === 'wait' && step.reason).toMatch(/Temple guardian.*Protect from Melee, Prayer 43/);
    });

    test('the best sword in the bank is put on first', () => {
        const bare = account(40, PP_STAGE.KILL_DOG, { worn: new Set(), wornIds: new Set(), bank: new Map([['rune scimitar', 1]]), bankIds: new Map([[RUNE_SCIMITAR, 1]]) });
        expect(decide(bare)).toMatchObject({ kind: 'withdraw', items: [{ id: RUNE_SCIMITAR }] });
    });

    test('essence is banked until Drezel asks for it, and a key in hand is used', () => {
        expect(customName(decide(account(40, PP_STAGE.KILL_DOG, { inv: nameCounts(['Rune essence']) })))).toBe('bank the essence');
        expect(customName(decide(account(40, PP_STAGE.ESSENCE, { inv: nameCounts(['Rune essence']) })))).toBe('essence delivery');
        expect(customName(decide(account(3, PP_STAGE.FIND_KEY, { inv: nameCounts(['Golden key']) })))).toBe('monument key swap');
    });
});

describe('the legs', () => {
    const way: string[] = [];
    let held: string[];
    let key: Tile | null;

    beforeEach(() => {
        way.length = 0;
        held = [];
        key = null;
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async check => check());
        spyOn(Game, 'tile').mockImplementation(() => TEMPLE);
        spyOn(Quests, 'status').mockReturnValue('inProgress');
        spyOn(primitives, 'walkWithHops').mockImplementation(async tile => { way.push(`to ${tile.x},${tile.z}`); return true; });
        spyOn(fightExec, 'runFightStep').mockImplementation(async step => {
            way.push(`fought ${step.npcId}, praying ${step.pray}, back to ${step.retreat?.x},${step.retreat?.z}`);
            key = new Tile(3411, 3489, 0);
            return true;
        });
        spyOn(Inventory, 'items').mockImplementation(() => [...itemCounts(held)].map(([name, count], slot) => new InvItem({ id: GOLDEN_KEY, name, slot, count, ops: [], comId: 3214 })));
        spyOn(reader, 'groundItems').mockImplementation(() => key ? [{ id: GOLDEN_KEY, name: 'Golden key', count: 1, tile: key, distance: 3, ops: ['Take'] }] : []);
        spyOn(GroundItem.prototype, 'interact').mockImplementation(async () => { way.push('took'); held.push('Golden key'); key = null; return true; });
    });

    test('the dog is fought by the ladder, behind a flicked prayer', async () => {
        expect(await run(decide(account(40, PP_STAGE.KILL_DOG)))).toBe(true);
        expect(way).toEqual(['to 3405,9902', 'fought 1047, praying melee, back to 3406,3488']);
    });

    test('the monk is fought in the temple hall and his key picked up', async () => {
        expect(await run(decide(account(40, PP_STAGE.FIND_KEY)))).toBe(true);
        expect(way).toEqual(['to 3412,3487', 'fought 1046, praying melee, back to 3406,3488', 'took']);
    });

    test('a key already on the floor is taken without a fight', async () => {
        key = new Tile(3410, 3486, 0);
        expect(await run(decide(account(40, PP_STAGE.FIND_KEY)))).toBe(true);
        expect(way).toEqual(['to 3412,3487', 'took']);
    });

    test('the essence goes in a pack emptied of all but coins', async () => {
        held = ['Coins', ...Array<string>(8).fill('Lobster'), 'Bucket'];
        spyOn(steps, 'executeStep').mockImplementation(async step => {
            if (step.kind === 'deposit') held = held.filter(name => step.keep.includes(name.toLowerCase()));
            if (step.kind === 'withdraw') way.push(`drew ${step.items[0]!.qty}`);
            if (step.kind === 'withdraw') held.push('Rune essence');
            return true;
        });
        await run(decide(account(40, PP_STAGE.ESSENCE)));
        expect(way).toEqual(['drew 26']);
    });
});

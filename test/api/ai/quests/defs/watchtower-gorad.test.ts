import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { WT_ITEM, WT_TILE } from '#/bot/api/ai/quests/defs/watchtower/areas.js';
import { decide } from '#/bot/api/ai/quests/defs/watchtower/index.js';
import { GORAD_FIGHT, killGorad } from '#/bot/api/ai/quests/defs/watchtower/tribes.js';
import type { QuestSnapshot, QuestStep } from '#/bot/api/ai/quests/engine/types.js';
import * as openFight from '#/bot/api/ai/quests/exec/openFight.js';
import { wearing } from '#/bot/api/ai/quests/fight/plan.js';
import { QuestFood } from '#/bot/api/ai/quests/food.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Game } from '#/bot/api/game/Game.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { customName, nameCounts } from '../../../../lib/questSteps.js';

const LOBSTER = 379;
const RUNE_SCIMITAR = 1333;
const RUNE = ['Rune scimitar', 'Rune chainbody', 'Rune platelegs', 'Rune full helm', 'Rune kiteshield'];
const quiet = () => {};

/** An account at the Yanille bank whom Grew has asked for the tooth. */
function account(level: number, prayer = 1, extra: Partial<QuestSnapshot> = {}): QuestSnapshot {
    return {
        journal: 'inProgress', stage: 2, progress: { stage: 2, flags: new Set(['helped-og', 'helped-toban', 'spoken-grew']) },
        inv: new Map(), invIds: new Map(), worn: new Set(), noProgress: 0,
        bank: nameCounts(Array<string>(20).fill('Lobster')), bankIds: new Map(), bankKnown: true, bankCoins: 100_000,
        freeSlots: 28, tile: WT_TILE.YANILLE_BANK, attack: level, strength: level, defence: level, hitpoints: level + 3, magic: 14,
        prayerLevel: prayer, prayer, ...extra
    };
}

let food: string | null;
beforeEach(() => {
    food = QuestFood.name;
    QuestFood.name = 'Lobster';
});
afterEach(() => {
    QuestFood.name = food;
    mock.restore();
});

/** The style the camp step hands to the fight. */
async function styleOf(step: QuestStep): Promise<unknown> {
    const styles: unknown[] = [];
    spyOn(Inventory, 'countById').mockReturnValue(0);
    spyOn(Inventory, 'free').mockReturnValue(20);
    spyOn(Game, 'tile').mockReturnValue(WT_TILE.GORAD);
    spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    spyOn(openFight, 'runOpenFight').mockImplementation(async (fight, style) => {
        styles.push([fight, style]);
        return true;
    });
    expect(customName(step)).toContain('Gorad');
    if (step.kind === 'custom') await step.run(quiet);
    return styles;
}

describe('how the account goes for the tooth', () => {
    test('a new caster packs one set of Strikes and no food', async () => {
        expect(decide(account(20))).toMatchObject({ kind: 'buy', item: 'Mind rune' });
        const packed = account(20, 1, { inv: new Map([['mind rune', 60], ['air rune', 120], ['fire rune', 180]]) });
        expect(await styleOf(decide(packed))).toEqual([[GORAD_FIGHT, 'cast']]);
    });

    test('the relic parts stay in a pack that is cleared for the runes', () => {
        const step = decide(account(20, 1, {
            inv: nameCounts([WT_ITEM.RELIC_PART1.name, 'Bronze sword']), invIds: new Map([[WT_ITEM.RELIC_PART1.id, 1], [1277, 1]]), freeSlots: 2
        }));
        expect(step).toMatchObject({ kind: 'deposit', keep: expect.arrayContaining(['relic part 1', 'rope', 'lobster']) });
        expect(step.kind === 'deposit' && step.keep).not.toContain('bronze sword');
    });

    test('Protect from Melee wins it by hand with nothing packed', async () => {
        expect(await styleOf(decide(wearing(account(25, 43), ['Mithril scimitar'])))).toEqual([[GORAD_FIGHT, 'melee']]);
    });

    test('a strong account puts its own kit on and packs the food the fight takes', () => {
        const banked = new Map([...nameCounts(Array<string>(20).fill('Lobster')), ...nameCounts(RUNE)]);
        const draw = decide(account(50, 1, { bank: banked, bankIds: new Map([[RUNE_SCIMITAR, 1]]) }));
        expect(draw.kind === 'withdraw' && draw.items.map(({ name }) => name).sort()).toEqual([...RUNE].sort());
        expect(customName(decide(wearing(account(50), RUNE)))).toContain('Gorad');
        expect(decide(wearing(account(40), RUNE))).toMatchObject({ kind: 'withdraw', items: [{ name: 'Lobster', qty: 3 }] });
    });

    test('the food planned for him is not banked again as clutter', () => {
        const packed = account(40, 1, { inv: nameCounts(Array<string>(12).fill('Lobster')), invIds: new Map([[LOBSTER, 12]]), freeSlots: 16 });
        expect(customName(decide(wearing(packed, RUNE)))).toContain('Gorad');
        const later = { ...packed, progress: { stage: 2, flags: new Set(['helped-og', 'helped-toban', 'helped-grew']) } };
        expect(decide(wearing(later, RUNE))).toMatchObject({ kind: 'deposit' });
    });
});

describe('the fight for the tooth', () => {
    let teeth: number;

    beforeEach(() => {
        teeth = 0;
        spyOn(Inventory, 'countById').mockImplementation(id => id === WT_ITEM.OGRE_TOOTH.id ? teeth : 0);
        spyOn(Inventory, 'free').mockReturnValue(20);
        spyOn(Game, 'tile').mockReturnValue(WT_TILE.GORAD);
        spyOn(Execution, 'delayUntil').mockImplementation(async check => check());
    });

    test('is over when the tooth is in the pack', async () => {
        const fight = spyOn(openFight, 'runOpenFight').mockImplementation(async () => { teeth = 1; return true; });
        expect(await killGorad('cast', quiet)).toBe(true);
        expect(await killGorad('cast', quiet)).toBe(true);
        expect(fight).toHaveBeenCalledTimes(1);
    });

    test('starts over when he fell to someone else or left', async () => {
        spyOn(openFight, 'runOpenFight').mockResolvedValue(false);
        expect(await killGorad('melee', quiet)).toBe(false);
    });

    test('waits for a free slot, since the tooth never falls to the floor', async () => {
        spyOn(Inventory, 'free').mockReturnValue(0);
        const fight = spyOn(openFight, 'runOpenFight').mockResolvedValue(true);
        expect(await killGorad('melee', quiet)).toBe(false);
        expect(fight).not.toHaveBeenCalled();
    });
});

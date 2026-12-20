import { describe, expect, test } from 'bun:test';

import { MM_FLAG, MM_STAGE } from '#/bot/api/ai/quests/defs/monkeymadness/areas.js';
import { parseMonkeyMadnessJournal } from '#/bot/api/ai/quests/defs/monkeymadness/journal.js';

/** Zooknock's lists as `mm_journal.rs2` renders them, each item struck once given. */
function lists(given: { gold?: boolean; mould?: boolean; dentures?: boolean; talisman?: boolean; remains?: boolean; amuletDone?: boolean }): string {
    const item = (done: boolean | undefined, text: string): string => `|${done ? '@str@' : '@dre@'} - ${text}`;
    return '@dre@Chapter 1:|@str@Waydar and I landed our glider on Crash Island.||@dre@Chapter 2:'
        + '||@dbl@I am collecting items for @dre@Zooknock@dbl@ so that he may cast his|@dbl@spells.'
        + (given.amuletDone ? '||@str@For the monkey amulet I needed to give him:' : '||@dbl@For the monkey amulet I need to give him:')
        + item(given.gold, 'A gold bar.')
        + item(given.mould, 'A monkey amulet mould.')
        + item(given.dentures, 'Something to do with monkey speech.')
        + '||@dbl@For the talisman I need to give him:'
        + item(given.talisman, 'An authentic magical monkey talisman.')
        + item(given.remains, 'Some kind of monkey remains.');
}

describe('parseMonkeyMadnessJournal', () => {
    test('reads the not-started page', () => {
        const page = '@dbl@In @dre@The Grand Tree@dbl@, I exposed the treachery of @dre@King Narnode Shareen\'s@dbl@ then High Tree Guardian, '
            + '@dre@Glough@dbl@. To start this quest I must check how @dre@King Shareen@dbl@ is faring.';
        expect(parseMonkeyMadnessJournal([page])?.stage).toBe(MM_STAGE.NOT_STARTED);
    });

    test('reads Zooknock\'s struck items as flags', () => {
        const none = parseMonkeyMadnessJournal(lists({}).split('|'));
        expect(none?.stage).toBe(MM_STAGE.ITEMS);
        expect([...(none?.flags ?? [])]).toEqual([]);
        const some = parseMonkeyMadnessJournal(lists({ gold: true, dentures: true }).split('|'));
        expect(some?.flags.has(MM_FLAG.GOLD)).toBe(true);
        expect(some?.flags.has(MM_FLAG.DENTURES)).toBe(true);
        expect(some?.flags.has(MM_FLAG.MOULD)).toBe(false);
        const amulet = parseMonkeyMadnessJournal(lists({ gold: true, mould: true, dentures: true, amuletDone: true, remains: true }).split('|'));
        expect(amulet?.flags.has(MM_FLAG.AMULET_DONE)).toBe(true);
        expect(amulet?.flags.has(MM_FLAG.REMAINS)).toBe(true);
        expect(amulet?.flags.has(MM_FLAG.TALISMAN)).toBe(false);
    });

    test('reads chapter 3 by its newest line', () => {
        const ch3 = '@dre@Chapter 1:|@str@x||@dre@Chapter 2:|@str@y||@dre@Chapter 3:';
        expect(parseMonkeyMadnessJournal([ch3])?.stage).toBe(MM_STAGE.DISGUISE);
        expect(parseMonkeyMadnessJournal([`${ch3}||@dbl@I must seek audience with @dre@Awowogei@dbl@, proposing an alliance.`])?.stage)
            .toBe(MM_STAGE.AWOWOGEI);
        expect(parseMonkeyMadnessJournal([`${ch3}||@str@Garkor wants me to seek audience with Awowogei.`])?.stage).toBe(MM_STAGE.DISGUISE);
    });

    test('reads chapter 1 in order', () => {
        expect(parseMonkeyMadnessJournal(['@dre@Chapter 1:|@dbl@Narnode has given me some handwritten orders'])?.stage).toBe(MM_STAGE.ORDERS);
        expect(parseMonkeyMadnessJournal(['@dre@Chapter 1:|@str@narnode has given me some handwritten orders|@dbl@I cannot go on the mission until reinitialisation'])?.stage)
            .toBe(MM_STAGE.REINIT);
        expect(parseMonkeyMadnessJournal(['@dre@Chapter 1:'])?.stage).toBe(MM_STAGE.SHIPYARD);
    });

    test('reads the end', () => {
        expect(parseMonkeyMadnessJournal(['@dbl@I must now report to King Narnode'])?.stage).toBe(MM_STAGE.REPORT);
        expect(parseMonkeyMadnessJournal(['@str@I have reported to King Narnode.'])?.stage).toBe(MM_STAGE.REWARD);
    });
});

import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';

import { HERO_ID } from '#/bot/api/ai/quests/defs/heroquest/areas.js';
import * as doors from '#/bot/api/ai/quests/defs/heroquest/doors.js';
import { HERO_STAGE } from '#/bot/api/ai/quests/defs/heroquest/journal.js';
import {
    HeroHandoffState,
    LURE_RETRIES_BEFORE_REFETCH,
    MEETINGS_BEFORE_SECOND_KILL,
    decideHeroHandoff,
    resetHeroHandoffState,
    runHeroHandoff,
    shouldFetchKey,
    wantsSecondKill,
    type HeroHandoffInput
} from '#/bot/api/ai/quests/defs/heroquest/partner.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Trade } from '#/bot/api/trade/Trade.js';
import { Traversal } from '#/bot/api/walking/Traversal.js';

function input(over: Partial<HeroHandoffInput> = {}): HeroHandoffInput {
    return {
        gang: 'blackarm',
        stage: HERO_STAGE.STARTED,
        hasKey: false,
        candlesticks: 0,
        partnerConfigured: true,
        ready: true,
        ...over
    };
}

describe('decideHeroHandoff', () => {
    test('nothing is owed while no partner is configured', () => {
        expect(decideHeroHandoff(input({
            partnerConfigured: false,
            stage: HERO_STAGE.BLACKARM_PAPERS_GIVEN,
            hasKey: true
        }))).toBeNull();
    });

    // Why: `open_and_close_door` teleports the actor and re-shuts in three ticks, so the Black Arm bot
    // cannot hold the side door open, the tradeable spare key is the only way the rival gets in.
    test('the Black Arm bot gives the spare key the moment Grip issues it', () => {
        expect(decideHeroHandoff(input({
            stage: HERO_STAGE.BLACKARM_PAPERS_GIVEN,
            hasKey: true
        }))).toBe('give-key');
    });

    test('a counterpart that killed Grip is offered its candlestick instead of a spare key', () => {
        expect(decideHeroHandoff(input({ stage: HERO_STAGE.BLACKARM_LOOTED, hasKey: true, candlesticks: 2, partnerStage: HERO_STAGE.PHOENIX_KILLED_GRIP }))).toBe('give-candlestick');
    });

    test('a rival carrying the spare key does not get another offer', () => {
        expect(decideHeroHandoff(input({ stage: HERO_STAGE.BLACKARM_PAPERS_GIVEN, hasKey: true, partnerHasKey: true }))).toBeNull();
    });

    // Why: the keyring of a first kill can go to nobody, and only another kill drops a new one.
    test('a rival that has killed Grip still gets the key while no keyring is held', () => {
        const owed = { stage: HERO_STAGE.BLACKARM_PAPERS_GIVEN, hasKey: true, partnerStage: HERO_STAGE.PHOENIX_KILLED_GRIP };
        expect(decideHeroHandoff(input(owed))).toBe('give-key');
        expect(decideHeroHandoff(input({ ...owed, hasKeyring: true }))).toBeNull();
    });

    test('after the chest a key is only given while the candlesticks are lost', () => {
        expect(decideHeroHandoff(input({ stage: HERO_STAGE.BLACKARM_LOOTED, hasKey: true }))).toBe('give-key');
        expect(decideHeroHandoff(input({ stage: HERO_STAGE.BLACKARM_LOOTED, hasKey: true, candlesticks: 1 }))).toBeNull();
    });

    test('it does not give a key it has not been handed', () => {
        expect(decideHeroHandoff(input({ stage: HERO_STAGE.BLACKARM_PAPERS_GIVEN }))).toBeNull();
    });

    test('it does not give the key before Grip has taken the papers', () => {
        expect(decideHeroHandoff(input({ stage: HERO_STAGE.BLACKARM_MANSION, hasKey: true }))).toBeNull();
    });

    // Why: the chest hands over two, one of which is the rival's payment for the kill.
    test('two candlesticks owes the rival one', () => {
        expect(decideHeroHandoff(input({
            stage: HERO_STAGE.BLACKARM_LOOTED,
            candlesticks: 2
        }))).toBe('give-candlestick');
    });

    test('the last candlestick is Katrine’s, not the rival’s', () => {
        expect(decideHeroHandoff(input({
            stage: HERO_STAGE.BLACKARM_LOOTED,
            candlesticks: 1
        }))).toBeNull();
    });

    // Why: the key is only useful with a bow worn, and fetching one afterwards starts in Brimhaven,
    // where the nearest bank is Ardougne across a fare each way.
    test('a Phoenix bot without its bow fetches that first', () => {
        expect(decideHeroHandoff(input({
            gang: 'phoenix',
            stage: HERO_STAGE.PHOENIX_CHARLIE,
            ready: false
        }))).toBeNull();
    });

    test('the Phoenix bot asks for the key once Charlie has shown the door', () => {
        expect(decideHeroHandoff(input({
            gang: 'phoenix',
            stage: HERO_STAGE.PHOENIX_CHARLIE
        }))).toBe('take-key');
    });

    test('it stops asking once it holds one', () => {
        expect(decideHeroHandoff(input({
            gang: 'phoenix',
            stage: HERO_STAGE.PHOENIX_CHARLIE,
            hasKey: true
        }))).toBeNull();
    });

    test('after the kill the Phoenix bot waits on its candlestick', () => {
        expect(decideHeroHandoff(input({
            gang: 'phoenix',
            stage: HERO_STAGE.PHOENIX_KILLED_GRIP
        }))).toBe('take-candlestick');
    });

    test('and stops once it has one', () => {
        expect(decideHeroHandoff(input({
            gang: 'phoenix',
            stage: HERO_STAGE.PHOENIX_KILLED_GRIP,
            candlesticks: 1
        }))).toBeNull();
    });

    test('an armbanded bot on either side owes nothing', () => {
        expect(decideHeroHandoff(input({
            stage: HERO_STAGE.BLACKARM_ARMBAND,
            hasKey: true,
            candlesticks: 2
        }))).toBeNull();
        expect(decideHeroHandoff(input({
            gang: 'phoenix',
            stage: HERO_STAGE.PHOENIX_ARMBAND,
            candlesticks: 0
        }))).toBeNull();
    });
});

// Why: Grip re-issues the spare whenever the bot holds none, so a Black Arm bot that fetches after
// every trade swaps keys with its rival forever instead of luring him onto the arrow slit.
describe('shouldFetchKey', () => {
    test('the first key is always fetched', () => {
        expect(shouldFetchKey({ gaveKey: false, lureFailures: 0 })).toBe(true);
    });

    test('a bot that has already handed one over lures instead', () => {
        expect(shouldFetchKey({ gaveKey: true, lureFailures: 0 })).toBe(false);
        expect(shouldFetchKey({ gaveKey: true, lureFailures: LURE_RETRIES_BEFORE_REFETCH - 1 })).toBe(false);
    });

    // Why: a rival that died holding the key needs a second one, and only an empty-handed bot can ask.
    test('a run of fruitless lures re-opens the fetch', () => {
        expect(shouldFetchKey({ gaveKey: true, lureFailures: LURE_RETRIES_BEFORE_REFETCH })).toBe(true);
    });
});

describe('wantsSecondKill', () => {
    const met = (emptyMeetings: number, rivalBroughtKey = false) => ({ emptyMeetings, rivalBroughtKey });

    test('only a Phoenix bot with a key, after meetings that brought nothing', () => {
        expect(wantsSecondKill({ hasKey: true }, met(MEETINGS_BEFORE_SECOND_KILL - 1))).toBe(false);
        expect(wantsSecondKill({ hasKey: true }, met(MEETINGS_BEFORE_SECOND_KILL))).toBe(true);
        expect(wantsSecondKill({ hasKey: false }, met(MEETINGS_BEFORE_SECOND_KILL))).toBe(false);
    });

    test('not for a rival known to have looted the chest, unless that one brought a key', () => {
        const looted = { hasKey: true, partnerStage: HERO_STAGE.BLACKARM_LOOTED };
        expect(wantsSecondKill({ ...looted, partnerStage: HERO_STAGE.BLACKARM_PAPERS_GIVEN }, met(MEETINGS_BEFORE_SECOND_KILL))).toBe(true);
        expect(wantsSecondKill(looted, met(MEETINGS_BEFORE_SECOND_KILL))).toBe(false);
        expect(wantsSecondKill(looted, met(0, true))).toBe(true);
    });
});

// Why: a rival with no keyring comes to the candlestick meeting with a key, and neither offer answered the other.
describe('the candlestick meeting', () => {
    afterEach(() => {
        mock.restore();
        resetHeroHandoffState();
    });

    async function meet(brings: number | null): Promise<boolean> {
        let accepts = 0;
        const got = () => accepts === 2 && brings !== null;
        spyOn(doors, 'returnToStreet').mockResolvedValue(true);
        spyOn(Traversal, 'walkResilient').mockResolvedValue(true);
        spyOn(Trade, 'partner').mockReturnValue(null);
        spyOn(Trade, 'active').mockImplementation(() => brings !== null && accepts < 2);
        spyOn(Trade, 'onConfirmScreen').mockImplementation(() => accepts === 1);
        spyOn(Trade, 'theirOffer').mockReturnValue(brings === null ? [] : [{ id: brings, count: 1, name: null }]);
        spyOn(Trade, 'myOffer').mockReturnValue([]);
        spyOn(Trade, 'accept').mockImplementation(async () => { accepts++; return true; });
        spyOn(Inventory, 'countById').mockImplementation(id => Number(got() && id === brings));
        spyOn(Execution, 'delayTicks').mockResolvedValue(undefined);
        spyOn(Execution, 'delayUntilTicks').mockImplementation(async ready => ready());
        spyOn(Execution, 'delayUntil').mockImplementation(async ready => ready());
        spyOn(performance, 'now').mockImplementation((() => { let now = 0; return () => now += 10_000; })());
        return runHeroHandoff('take-candlestick', () => {});
    }

    test('takes the key a rival without a keyring brings, and shoots Grip again', async () => {
        expect(await meet(HERO_ID.MISC_KEY)).toBe(true);
        expect(wantsSecondKill({ hasKey: true })).toBe(true);
    });

    test('a candlestick ends it, and an empty meeting is counted', async () => {
        expect(await meet(HERO_ID.CANDLESTICK)).toBe(true);
        expect(HeroHandoffState).toMatchObject({ emptyMeetings: 0, rivalBroughtKey: false });
        mock.restore();
        expect(await meet(null)).toBe(false);
        expect(HeroHandoffState).toMatchObject({ emptyMeetings: 1, rivalBroughtKey: false });
    });
});

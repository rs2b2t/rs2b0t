import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import AIOQuester from '#/bot/scripts/AIOQuester/AIOQuester.js';
import { Quests } from '#/bot/api/ui/questlog/Quests.js';
import { Game } from '#/bot/api/game/Game.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { Inventory } from '#/bot/api/inventory/Inventory.js';
import { Trade } from '#/bot/api/trade/Trade.js';
import { QuestEngine } from '#/bot/api/ai/quests/engine/QuestEngine.js';
import { Execution } from '#/bot/api/execution/Execution.js';
import { ArravHandoffState } from '#/bot/api/ai/quests/defs/shieldofarrav/partner.js';
import { HeroHandoffState } from '#/bot/api/ai/quests/defs/heroquest/partner.js';
import { snapshotQuestConfig } from './questConfig.fixture.js';

let restore: () => void;
beforeEach(() => {
    const restoreQuestConfig = snapshotQuestConfig();
    const arravHandoff = { ...ArravHandoffState };
    const heroHandoff = { ...HeroHandoffState };
    restore = () => {
        restoreQuestConfig();
        Object.assign(ArravHandoffState, arravHandoff);
        Object.assign(HeroHandoffState, heroHandoff);
    };
});
afterEach(() => restore());

test('only the active selected quest advertises a counterpart', async () => {
    const progress = spyOn(QuestEngine.prototype, 'coordinationProgress').mockReturnValue(new Map([['blackarmgang', { stage: 9 }], ['hero', { stage: 1 }]]));
    const login = spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    const bot = new AIOQuester();
    bot.bindLog(() => {});
    try {
        await bot.onStart();
        bot.pickedIds().add('blackarmgang');
        bot.pickedIds().add('hero');
        bot.noteState([
            { id: 'blackarmgang', name: 'Shield of Arrav', status: 'READY', reasons: [] },
            { id: 'hero', name: 'Heroes Quest', status: 'BLOCKED', reasons: ['needs 53 Fishing'] }
        ], 'cook', 'cooking', 0, 0);
        expect(bot.partnershipSnapshot().quests.blackarmgang?.eligible).toBe(false);
        bot.noteState([], 'blackarmgang', 'working', 0, 0);
        expect(bot.partnershipSnapshot().quests.blackarmgang?.eligible).toBe(true);
        expect(bot.partnershipSnapshot().quests.hero?.eligible).toBe(false);
        bot.noteState([], 'hero', 'working', 0, 0);
        expect(bot.partnershipSnapshot().quests.hero?.eligible).toBe(true);
    } finally {
        await bot.onStop(); bot.disposeSubscriptions(); progress.mockRestore(); login.mockRestore();
    }
});

test('a pause and a resume reach the quest engine, whose progress clocks must not run meanwhile', async () => {
    const login = spyOn(Execution, 'delayUntil').mockResolvedValue(true);
    const pause = spyOn(QuestEngine.prototype, 'pause');
    const resume = spyOn(QuestEngine.prototype, 'resume');
    const bot = new AIOQuester();
    bot.bindLog(() => {});
    try {
        bot.onPause();
        bot.onResume();
        expect(pause).not.toHaveBeenCalled();
        await bot.onStart();
        bot.onPause();
        expect(pause).toHaveBeenCalledTimes(1);
        expect(resume).not.toHaveBeenCalled();
        bot.onResume();
        expect(resume).toHaveBeenCalledTimes(1);
    } finally {
        await bot.onStop(); bot.disposeSubscriptions(); pause.mockRestore(); resume.mockRestore(); login.mockRestore();
    }
});
test('availability follows live hitpoints and login instead of merely having a queued quest', () => {
    const bot = new AIOQuester();
    const ingame = spyOn(Game, 'ingame').mockReturnValue(true);
    const name = spyOn(Game, 'myName').mockReturnValue('Known player');
    const hp = spyOn(Skills, 'effective').mockReturnValue(10);
    const trade = spyOn(Trade, 'active').mockReturnValue(false);
    try {
        expect(bot.partnershipSnapshot().available).toBe(true);
        hp.mockReturnValue(0);
        expect(bot.partnershipSnapshot().available).toBe(false);
        hp.mockReturnValue(10);
        ingame.mockReturnValue(false);
        expect(bot.partnershipSnapshot().available).toBe(false);
    } finally {
        ingame.mockRestore(); name.mockRestore(); hp.mockRestore(); trade.mockRestore();
    }
});

test('unknown quest progress does not advertise a guessed gang to other bots', () => {
    const bot = new AIOQuester();
    bot.pickedIds().add('blackarmgang');
    bot.noteState([{ id: 'blackarmgang', name: 'Shield of Arrav', status: 'READY', reasons: [] }], 'blackarmgang', 'checking', 0, 0);
    expect(bot.partnershipSnapshot().quests.blackarmgang?.eligible).toBe(false);
});

test('partner snapshots count banked keys only after a successful bank read', () => {
    const bot = new AIOQuester();
    const engine = bot['engine'] = new QuestEngine(bot);
    const count = spyOn(Inventory, 'countById').mockReturnValue(0);
    try {
        engine['lastBankIdCounts'].set(1586, 1);
        expect(bot.partnershipSnapshot().quests.hero?.hasKey).toBe(false);
        engine['bankKnown'] = true;
        expect(bot.partnershipSnapshot().quests.hero?.hasKey).toBe(true);
        expect(bot.partnershipSnapshot().quests.blackarmgang?.hasKey).toBe(false);
        engine['lastBankIdCounts'].set(759, 1);
        expect(bot.partnershipSnapshot().quests.blackarmgang?.hasKey).toBe(true);
    } finally { count.mockRestore(); }
});

test('partner snapshots distinguish the exact Arrav and Hero key IDs', () => {
    const bot = new AIOQuester();
    const count = spyOn(Inventory, 'countById').mockImplementation(id => id === 759 ? 1 : 0);
    try {
        expect(bot.partnershipSnapshot().quests.blackarmgang?.hasKey).toBe(true);
        expect(bot.partnershipSnapshot().quests.hero?.hasKey).toBe(false);
        count.mockImplementation(id => id === 1586 ? 1 : 0);
        expect(bot.partnershipSnapshot().quests.blackarmgang?.hasKey).toBe(false);
        expect(bot.partnershipSnapshot().quests.hero?.hasKey).toBe(true);
    } finally { count.mockRestore(); }
});

test('the partner can see a split certificate stockpile and the Phoenix target', () => {
    const bot = new AIOQuester();
    const engine = bot['engine'] = new QuestEngine(bot);
    const count = spyOn(Inventory, 'countById').mockImplementation(id => id === 769 ? 1 : 0);
    try {
        engine['lastBankIdCounts'].set(769, 3);
        engine['bankKnown'] = true;
        expect(bot.partnershipSnapshot().quests.blackarmgang).toMatchObject({ certificates: 4, certTarget: 2 });
    } finally { count.mockRestore(); }
});

test('Heroes advertises a finished Arrav even when it is missing from the queue', () => {
    const bot = new AIOQuester();
    const status = spyOn(Quests, 'status').mockImplementation(name => name === 'Shield of Arrav' ? 'complete' : 'unknown');
    try {
        bot.noteState([], 'hero', 'working', 0, 0);
        expect(bot.partnershipSnapshot().quests.blackarmgang).toMatchObject({ stage: 30, eligible: false });
    } finally {
        status.mockRestore();
    }
});

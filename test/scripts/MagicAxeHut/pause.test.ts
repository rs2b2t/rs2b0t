import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { actions, reader } from '#/bot/adapter/ClientAdapter.js';
import { Npcs } from '#/bot/api/npcs/Npcs.js';
import { Prayer } from '#/bot/api/prayer/Prayer.js';
import { ChatDialog } from '#/bot/api/ui/dialogue/ChatDialog.js';
import { Skills } from '#/bot/api/skills/Skills.js';
import { BotHost } from '#/bot/runtime/BotHost.js';
import MagicAxeHut from '#/bot/scripts/MagicAxeHut/MagicAxeHut.js';
import { PrayerFlicker } from '#/bot/scripts/MagicAxeHut/PrayerFlicker.js';

const savedTick = BotHost.tickCount;

afterEach(() => {
    mock.restore();
    BotHost.tickCount = savedTick;
});

test('manual pause stops the prayer flicker attack and prayer packets with a live target', () => {
    const listeners: (() => void)[] = [];
    spyOn(BotHost, 'addTickListener').mockImplementation(callback => {
        listeners.push(callback);
        return () => {
            const index = listeners.indexOf(callback);
            if (index >= 0) listeners.splice(index, 1);
        };
    });
    spyOn(reader, 'modals').mockReturnValue({ main: -1, side: -1, chat: -1 } as never);
    spyOn(ChatDialog, 'isOpen').mockReturnValue(false);
    spyOn(ChatDialog, 'canContinue').mockReturnValue(false);
    spyOn(Skills, 'xp').mockReturnValue(0);
    spyOn(Prayer, 'active').mockReturnValue(false);
    let prayerClicks = 0;
    let attackClicks = 0;
    spyOn(actions, 'ifButton').mockImplementation(() => {
        prayerClicks++;
        return true;
    });
    spyOn(actions, 'flushOut').mockReturnValue(true);
    const target = {
        index: 42,
        interact: (op: string) => {
            if (op === 'Attack') attackClicks++;
            return true;
        }
    };
    spyOn(Npcs, 'all').mockReturnValue([target] as never);

    const bot = new MagicAxeHut();
    bot.flicker = new PrayerFlicker({
        mode: 'protect',
        prayers: ['Ultimate Strength', 'Incredible Reflexes', 'Protect from Melee'],
        keepOn: 'Protect from Melee'
    });
    bot.flicker.start();
    expect(listeners).toHaveLength(1);

    BotHost.tickCount = 100;
    bot.flicker.engage(target as never);
    const prayersAtPause = prayerClicks;
    const attacksAtPause = attackClicks;
    expect(prayersAtPause).toBeGreaterThan(0);
    expect(attacksAtPause).toBeGreaterThan(0);

    bot.onPause();
    for (let i = 0; i < 5; i++) {
        BotHost.tickCount++;
        for (const listener of listeners) listener();
    }
    expect(prayerClicks).toBe(prayersAtPause);
    expect(attackClicks).toBe(attacksAtPause);

    bot.onResume();
    bot.flicker.engage(target as never);
    BotHost.tickCount += 5;
    for (const listener of listeners) listener();
    expect(prayerClicks).toBeGreaterThan(prayersAtPause);
    expect(attackClicks).toBeGreaterThan(attacksAtPause);
    bot.flicker.stop();
});

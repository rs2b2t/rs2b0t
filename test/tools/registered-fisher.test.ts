import { expect, test } from 'bun:test';
import { isVisible } from '#/bot/panel/paramControls.js';
import { ScriptRegistry } from '#/bot/runtime/ScriptRegistry.js';
import '#/bot/scripts/index.js';

test('offers Fisher instead of a standalone Shilo script', () => {
    expect(['Fisher', 'JiveShilo'].filter(name => ScriptRegistry.get(name) !== undefined)).toEqual(['Fisher']);
});

test('exposes the compatible supply timer for Guild and Shilo camps', () => {
    const setting = ScriptRegistry.get('Fisher')?.settingsSchema?.guildFeatherMinutes;
    expect(setting?.type).toBe('number');
    expect(setting?.default).toBe(0);
    expect(setting?.showIf).toEqual({ key: 'location', anyOf: ['Fishing Guild', 'Shilo Village'] });
});

function visible(settings: Record<string, string>) {
    const schema = ScriptRegistry.get('Fisher')!.settingsSchema!;
    return Object.keys(schema).filter(key => isVisible(schema[key], k => settings[k] ?? String(schema[k].default)));
}

test('Fisher offers a single knife toggle for fly and harpoon methods', () => {
    expect(visible({})).not.toContain('tickManip');
    expect(visible({})).not.toContain('threeTickFly');
    for (const fishMethod of ['Harpoon — sharks', 'Harpoon — tuna/swordfish', 'Fly fishing — trout/salmon']) {
        expect(visible({ fishMethod })).toContain('threeTickFly');
    }
    const shark = visible({ fishMethod: 'Harpoon — sharks', location: 'Fishing Guild' });
    expect(shark).toContain('guildFeatherMinutes');
    expect(visible({ fishMethod: 'Harpoon — sharks', location: 'Catherby' })).not.toContain('guildFeatherMinutes');
    for (const key of ['baitQty', 'leashRadius', 'mulePartner', 'withdrawCoins', 'bankTeleport', 'forgetfulBank']) {
        expect(shark).not.toContain(key);
    }
    expect(visible({ fishMethod: 'Fly fishing — trout/salmon', location: 'Shilo Village' })).toContain('guildFeatherMinutes');
});

test('Fisher hides dependent settings even with stale saved values', () => {
    const settings = { cookMode: 'Bank raw then cook', cookFish: 'Custom', muleMode: 'Gatherer', advanced: 'true' };
    const keys = ['bankLocation', 'cookMode', 'cookFish', 'cookFishCustom', 'burntPolicy', 'bankRawBeforeCook', 'afterCookCycle', 'muleMode', 'mulePartner'];
    expect(visible(settings)).toEqual(expect.arrayContaining(keys));
    for (const key of keys) {
        expect(visible({ ...settings, bank: 'false' })).not.toContain(key);
        expect(visible({ ...settings, location: 'None' })).not.toContain(key);
    }
    expect(visible({ ...settings, cookMode: 'Off' })).not.toContain('cookFishCustom');
    expect(visible({ ...settings, muleMode: 'Off' })).not.toContain('mulePartner');
});

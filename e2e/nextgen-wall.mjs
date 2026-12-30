import process from 'node:process';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { chromium, _electron } from 'playwright-core';

const url = process.argv[2];
assert.match(url, /^http:\/\/localhost:\d+\/multibox.html/);
const desktop = process.argv.includes('--electron');
const profile = mkdtempSync(join(tmpdir(), 'nextgen-wall-'));
if (desktop) createRequire(import.meta.url)('../desktop/shared-storage.cjs').sharedStorage(join(profile, 'Shared Storage')).seed({});
const browser = desktop ? await _electron.launch({
    executablePath: createRequire(import.meta.url)('../desktop/node_modules/electron'),
    args: [resolve('desktop'), '--server=' + url + '#nextgen'],
    env: { ...process.env, B0T_PROFILE_DIR: profile, B0T_WALL_COUNT: '1' }
}) : await chromium.launch({ channel: 'chrome' });
try {
    const page = desktop ? await browser.firstWindow() : await (await browser.newContext({ viewport: { width: 1450, height: 900 } })).newPage();
    const errors = [];
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message.slice(0, 150)); });
    page.on('requestfailed', request => console.log('failed', new URL(request.url()).pathname.slice(0, 90), request.failure()?.errorText));
    page.on('response', res => { if (res.status() >= 400) console.log(res.status(), new URL(res.url()).pathname); });
    if (!desktop) await page.goto(url);
    await page.waitForFunction(() => !!window.multibox);
    await page.evaluate(() => window.multibox.add({ username: 'walltest', password: '' }));
    if (!desktop) await page.locator('#mbx-games button').last().click();
    await page.waitForFunction(() => document.querySelector('#mbx-nextgen:not([hidden])') || document.querySelector('#mbx-games span').textContent.match(/retry|already|failed|cannot|needs|unavailable|open in|did not/i), null, { timeout: 120000 });
    assert.equal(await page.locator('#mbx-games span').textContent(), '');
    const wall = page.frames().find(f => f.url().includes('18889/multibox'));
    await wall.waitForFunction(() => !!window.multibox);
    await wall.locator('#mbx-add').click();
    await wall.locator('#mbx-new-user').fill('walltest');
    await wall.locator('#mbx-new-pass').fill('initial-test-only');
    await wall.locator('#mbx-new-go').click();
    await wall.waitForSelector('iframe.mbx-frame', {state:'attached'});
    const ng = wall.childFrames()[0];
    const og = page.mainFrame().childFrames().find(f => f !== wall);
    for (const f of [ng, og]) {
        assert.equal(await f.evaluate(() => crossOriginIsolated), true);
        await f.waitForFunction(() => window.rs2b0t?.client.constructor.loopCycle > 10, null, { timeout: 90000, polling: 250 });
        assert.equal(await f.evaluate(() => window.rs2b0t.protocol.version), f === ng ? 291 : 289);
        assert.equal(await f.evaluate(() => window.rs2b0t.client.ingame), false);
        await f.evaluate(() => { window.tabTest = true; });
    }
    assert.equal(await wall.evaluate(() => window.multibox.add({ username:'test', password:'' })), null);
    assert.deepEqual(await wall.evaluate(() => window.multibox.slots().map(s => s.username)), ['walltest']);
    assert.equal(await ng.locator('#bot-panel input[placeholder=username], #bot-panel input[placeholder=password]').count(), 0);
    const settings = ng.getByRole('button', { name: 'Global settings', exact: true });
    await settings.click();
    assert.equal(await ng.locator('input[placeholder=username]').inputValue(), 'walltest');
    assert.equal(await ng.locator('input[placeholder=username]').isEditable(), true);
    await ng.locator('input[placeholder=password]').press('Escape');
    assert.equal(await ng.locator('[data-status="world"]').textContent(), 'NextGen');
    if (desktop) {
        assert.equal(await wall.evaluate(() => !!window.rs2b0tDesktopStorage && !!window.rs2b0tProfileKeys), true);
        await wall.evaluate(() => localStorage.setItem('rs2b0t:test:wall', 'nextgen'));
        assert.equal(await ng.evaluate(() => localStorage.getItem('rs2b0t:test:wall')), 'nextgen');
        assert.equal(await page.evaluate(() => localStorage.getItem('rs2b0t:test:wall')), null);
    }
    if (!desktop) {
        const duplicate = await page.context().newPage();
        await duplicate.goto(url + '#nextgen');
        await duplicate.getByText('NextGen is open in another WALL window.').waitFor();
        assert.equal(duplicate.frames().length, 1);
        await duplicate.close();
    }
    await wall.locator('#mbx-manage').click();
    assert.match(await wall.locator('.mbx-roster-dialog').innerText(), /walltest/);
    await wall.locator('#mbx-roster-done').click();
    await wall.locator('#mbx-reports').click();
    await wall.waitForSelector('#mbx-report-dialog[open]');
    await page.keyboard.press('Escape');
    await ng.getByRole('button', { name: 'Reload script' }).click();
    await ng.waitForFunction(() => {
        const status = document.querySelector('.rs2b0t-script-update')?.textContent;
        return status && !status.startsWith('Checking');
    });
    assert.match(await ng.locator('.rs2b0t-script-update').textContent(), /up to date|Updated scripts/);
    await wall.locator('#mbx-games button').first().click();
    await page.waitForSelector('#mbx-nextgen', { state:'hidden' });
    await page.locator('#mbx-games button').last().click();
    await page.waitForSelector('#mbx-nextgen');
    for (const f of [ng, og]) assert.equal(await f.evaluate(() => window.tabTest), true);
    const marker = 'test-only';
    await settings.click();
    await ng.locator('input[placeholder=password]').fill(marker);
    await ng.getByRole('button', { name: 'Save', exact: true }).click();
    await ng.getByText('Saved to the NextGen vault.').waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('rs2b0t:multibox:profiles')), null);
    await ng.evaluate(() => sessionStorage.clear());
    await page.reload();
    const reopened = page.frameLocator('#mbx-nextgen');
    const reopenedBot = reopened.frameLocator('.mbx-frame');
    await reopenedBot.getByRole('button', { name: 'Global settings', exact: true }).click();
    const field = reopenedBot.locator('input[placeholder=password]');
    await field.waitFor();
    const bot = page.frames().find(f => f.url().includes('18889/bot.html'));
    await bot.waitForFunction(expected => document.querySelector('input[placeholder=password]')?.value === expected, marker);
    assert.equal(await reopened.locator('#mbx-add').isVisible(), false);
    assert.equal(await bot.evaluate(() => window.rs2b0t.isAutoLogin()), false);
    assert.equal(await bot.evaluate(() => window.rs2b0t.client.ingame), false);
    console.log('Both game clients survived switching');
    assert.deepEqual(errors, []);
} finally {
    await browser.close();
    rmSync(profile, { recursive: true, force: true });
}

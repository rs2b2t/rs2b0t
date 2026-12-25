/**
 * CannonRanger live proof.
 *
 * Seeds Ardougne West with the cannon set, cannonballs, magic shortbow, rune
 * arrows, sets Dwarf Cannon/Biohazard complete, then starts the script
 * from the bank and proves it places the cannon, consumes balls and gains
 * ranged XP at the Combat Training Camp.
 *
 *   HEADED=1 ENGINE_DIR=/home/shonc/rs2bot/Server/engine MINUTES=10 bun e2e/cannon-ranger-live.ts
 */
import assert from 'node:assert/strict';
import { cheatQuiet, deployIsolatedClient, launchBrowser, logout, positionalArgs, setSettings } from './lib/harness.js';
import { clearChatDialogs, mainlandAccount, maxmeAndClearDialogs, relog, seedItemsToBank, startScript, teleTo } from './tutorial/harness.js';

const args = positionalArgs(process.argv.slice(2), 'http://localhost:8888');
const base = args[0];
const user = args[1] ?? `can${Date.now().toString(36).slice(-5)}`;
const RUN_MS = Number(process.env.MINUTES ?? 10) * 60_000;

const ARDOUGNE_WEST = { x: 2616, z: 3332, level: 0 };

interface Api {
    __rs2b0t: {
        Equipment: { items(): Array<{ name: string | null; count: number }> };
        Skills: { xp(name: string): number };
        Game: { tile(): { x: number; z: number; level: number } | null };
        Inventory: { count(name: string): number };
        reader: {
            locs(): Array<{ id: number; name: string | null; tile: { x: number; z: number; level: number } }>;
            npcs(): Array<{ name: string | null; id: number }>;
        };
    };
    rs2b0t: {
        runner: { state: string; ctx: { log: { msg: string }[] } | null };
    };
}

async function snap(page: import('playwright-core').Page) {
    return page.evaluate(() => {
        const g = globalThis as never as Api;
        const cannon = g.__rs2b0t.reader.locs().some(loc => loc.id === 6);
        return {
            state: g.rs2b0t.runner.state,
            tile: g.__rs2b0t.Game.tile(),
            logs: (g.rs2b0t.runner.ctx?.log ?? []).map(entry => entry.msg),
            ranged: g.__rs2b0t.Skills.xp('ranged'),
            balls: g.__rs2b0t.Inventory.count('Cannonball'),
            ammo: g.__rs2b0t.Inventory.count('Rune arrow'),
            cannon,
            equipped: g.__rs2b0t.Equipment.items().map(item => item.name)
        };
    });
}

const client = deployIsolatedClient(`can${Date.now().toString(36).slice(-6)}`);
const browser = await launchBrowser();
const page = await browser.newPage();
try {
    page.on('pageerror', error => console.log(`pageerror: ${error}`));
    await mainlandAccount(page, base, user, client.page);
    await maxmeAndClearDialogs(page);
    await seedItemsToBank(page, [
        { debugName: 'coins', displayName: 'Coins', qty: 1_000_000 },
        { debugName: 'twpart1', displayName: 'Cannon base', qty: 1 },
        { debugName: 'twpart2', displayName: 'Cannon stand', qty: 1 },
        { debugName: 'twpart3', displayName: 'Cannon barrels', qty: 1 },
        { debugName: 'twpart4', displayName: 'Cannon furnace', qty: 1 },
        { debugName: 'mcannonball', displayName: 'Cannonball', qty: 6000 },
        { debugName: 'magic_shortbow', displayName: 'Magic shortbow', qty: 1 },
        { debugName: 'rune_arrow', displayName: 'Rune arrow', qty: 6000 },
    ], ARDOUGNE_WEST);
    await cheatQuiet(page, 'setvar mcannon 11', 800);
    await cheatQuiet(page, 'setvar biohazard 16', 800);
    await relog(page, user);
    await clearChatDialogs(page, 'post-relog dialogs');
    await teleTo(page, ARDOUGNE_WEST, 4, 25_000);
    // The bank seed notes unstackable quest items; spawn unnoted parts in the pack so the build path uses real items.
    await page.evaluate(async () => {
        const g = globalThis as never as { __rs2b0t: { Bank: { isOpen(): boolean; close(): Promise<boolean> } } };
        if (g.__rs2b0t.Bank.isOpen()) {
            await g.__rs2b0t.Bank.close();
        }
    });
    for (const part of ['twpart1', 'twpart2', 'twpart3', 'twpart4']) {
        assert(await cheatQuiet(page, `give ${part} 1`, 500), `give ${part}`);
    }
    // Why: leave ammoQuantity and cannonballs unset so the script's defaults (5000 each) are exercised.
    await setSettings(page, 'CannonRanger', {
        rebuildMinutes: 18,
        diagnostics: true
    });
    await startScript(page, 'CannonRanger');
    let started = false;
    for (let i = 0; i < 40; i++) {
        const probe = await snap(page);
        if (probe.state === 'running') {
            started = true;
            break;
        }
        if (probe.state === 'stopped' || probe.state === 'finished') {
            console.log(probe.logs.slice(-30).map(line => `  ${line}`).join('\n'));
            throw new Error(`CannonRanger ended before running: ${probe.state}`);
        }
        await page.waitForTimeout(500);
    }
    assert(started, 'script never entered running');
    const first = await snap(page);
    console.log(`start tile=${JSON.stringify(first.tile)} equipped=${first.equipped.join(',')}`);

    // Why: the bank walk is long and the headed browser throttles here; finish provisioning first, then jump to the camp tile so this run proves the cannon itself.
    let banked = false;
    for (let i = 0; i < 240; i++) {
        const probe = await snap(page);
        if (probe.logs.some(line => /bank done/i.test(line))) {
            banked = true;
            break;
        }
        if (probe.state === 'stopped' || probe.state === 'finished') {
            break;
        }
        await page.waitForTimeout(500);
    }
    if (banked) {
        await teleTo(page, { x: 2528, z: 3371, level: 0 }, 2, 20_000);
        console.log('teleported to the cannon tile after banking');
    }

    const deadline = Date.now() + RUN_MS;
    let last = first;
    let earlyStop = '';
    while (Date.now() < deadline) {
        await page.waitForTimeout(5_000);
        last = await snap(page);
        if (last.state === 'paused') {
            console.log('script paused — waiting for the client to resume');
            continue;
        }
        if (last.state !== 'running') {
            earlyStop = last.state;
            break;
        }
        if (last.logs.some(line => /Dwarf Cannon must|Biohazard must|could not reach|placement failed|no bow|no arrows/i.test(line))) {
            earlyStop = last.logs.find(line => /Dwarf Cannon must|Biohazard must|could not reach|placement failed|no bow|no arrows/i.test(line)) ?? last.state;
            break;
        }
    }

    console.log('--- last logs ---');
    console.log(last.logs.slice(-60).map(line => `  ${line}`).join('\n'));
    const xp = last.ranged - first.ranged;
    const shotLogs = last.logs.filter(line => /shots since the last top-up/i.test(line)).length;
    const fireClicks = last.logs.filter(line => /re-sent Fire/i.test(line)).length;
    const confirmed = last.logs.filter(line => /firing confirmed/i.test(line)).length;
    console.log(`RESULT state=${last.state} tile=${JSON.stringify(last.tile)} rangedXp=${xp} balls=${last.balls} cannon=${last.cannon} shotLogs=${shotLogs} fireClicks=${fireClicks} confirmed=${confirmed} equipped=${last.equipped.join(',')}`);
    await page.screenshot({ path: 'docs/e2e/cannon-ranger-live.png' });

    assert(!earlyStop, `stopped early: ${earlyStop}`);
    assert(last.cannon, 'the cannon was never placed');
    assert(last.balls < 6000, 'no cannonballs were loaded');
    assert(xp > 0, 'no ranged XP gained');
    assert(shotLogs > 0, 'the cannon never took a ball from the pack — it was not firing');
    console.log('PASS, cannon placed, balls consumed and ranged XP gained');
} finally {
    void logout(page).catch(() => false);
    await browser.close().catch(() => false);
}

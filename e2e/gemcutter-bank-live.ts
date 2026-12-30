/** Live benchmark, GemCutter with the instant bank leg on a stocked Varrock West bank.
 *  Why: cutting throughput is dominated by the bank trip, so this reports gems/min, trips and
 *  instant-leg hits instead of only proving the script runs. Requires the isolated client deploy. */

//   ENGINE_DIR=/home/shonc/rs2bot/Server/engine SECONDS=90 bun e2e/gemcutter-bank-live.ts
import { cheatQuiet, deployIsolatedClient, fail, launchBrowser, positionalArgs, setSettings } from './lib/harness.js';
import { clearChatDialogs, mainlandAccount, seedItemsToBank, teleTo } from './tutorial/harness.js';

const args = positionalArgs(process.argv.slice(2), 'http://localhost:8888');
const base = args[0];
const user = args[1] ?? `gcb${Date.now().toString(36).slice(-5)}`;
const runMs = Number(process.env.SECONDS ?? 90) * 1000;

const VARROCK_WEST_BANK = { x: 3185, z: 3440, level: 0 };
/** Enough that a 90s run measures throughput instead of emptying the bank. */
const BANKED_SAPPHIRES = 1500;

interface Api {
    __rs2b0t: {
        Inventory: { items(): Array<{ id: number; name: string | null; count: number }> };
        Skills: { xp(name: string): number };
    };
    rs2b0t: {
        runner: { state: string; start(meta: unknown): void; stop(reason: string): void; ctx: { log: { msg: string }[] } | null };
        registry: { get(name: string): unknown };
    };
}

const client = deployIsolatedClient(`gc${Date.now().toString(36).slice(-6)}`);
const browser = await launchBrowser();
const page = await browser.newPage();
try {
    page.on('pageerror', err => console.log(`pageerror: ${err}`));
    await mainlandAccount(page, base, user, client.page);

    await cheatQuiet(page, 'setstat crafting 99', 1200);
    await clearChatDialogs(page, 'crafting level-ups');
    await seedItemsToBank(
        page,
        [{ debugName: 'uncut_sapphire', displayName: 'Uncut sapphire', qty: BANKED_SAPPHIRES }],
        VARROCK_WEST_BANK
    );
    await cheatQuiet(page, 'give chisel 1', 600);
    if (!(await teleTo(page, VARROCK_WEST_BANK, 6, 25_000))) {
        fail(`could not reach the Varrock West bank stand (${VARROCK_WEST_BANK.x},${VARROCK_WEST_BANK.z})`);
    }

    // Why: FAST_BANK=0 runs the same seed through the confirmed route so the benchmark has a baseline; the default run leaves fastBank unset so the script's own default is exercised.
    const fastBank = process.env.FAST_BANK !== '0';
    await setSettings(page, 'GemCutter', fastBank ? { gems: 'Sapphire' } : { gems: 'Sapphire', fastBank: false });

    const xpBefore = await page.evaluate(() => (globalThis as never as Api).__rs2b0t.Skills.xp('crafting'));
    const at = Date.now();
    await page.evaluate(() => {
        const g = globalThis as never as Api;
        const meta = g.rs2b0t.registry.get('GemCutter');
        if (!meta) {
            throw new Error('GemCutter not registered');
        }
        g.rs2b0t.runner.start(meta);
    });
    console.log(`GemCutter started (fastBank=${fastBank}) on ${BANKED_SAPPHIRES} uncut sapphires for ${runMs / 1000}s`);

    const deadline = Date.now() + runMs;
    let logs: string[] = [];
    let state = 'running';
    let xp = xpBefore;
    while (Date.now() < deadline) {
        const snap = await page.evaluate(() => {
            const g = globalThis as never as Api;
            return {
                logs: (g.rs2b0t.runner.ctx?.log ?? []).map(l => l.msg),
                state: g.rs2b0t.runner.state,
                xp: g.__rs2b0t.Skills.xp('crafting')
            };
        });
        logs = snap.logs;
        state = snap.state;
        xp = snap.xp;
        if (state !== 'running') {
            break;
        }
        await page.waitForTimeout(1000);
    }

    const elapsed = (Date.now() - at) / 1000;
    const xpGained = xp - xpBefore;
    // Why: an uncut sapphire is 50 XP (500 tenths in the server config), which cross-checks the bank logs.
    const cut = Math.round(xpGained / 50);
    const perMinute = cut / (elapsed / 60);
    const trips = logs.filter(m => m.startsWith('banked @')).length;
    const instant = logs.filter(m => m.startsWith('instant bank:')).length;
    const emptied = logs.some(m => /no eligible gems/i.test(m) || /bank has no eligible gems/i.test(m));

    console.log(`RESULT fast=${fastBank} elapsed=${elapsed.toFixed(1)}s cut=${cut} gems/min=${perMinute.toFixed(1)} ` +
        `xp=${xpGained} trips=${trips} instant=${instant} state=${state} emptied=${emptied}`);

    if (state !== 'running' && !emptied) {
        fail(`script stopped early: ${logs.slice(-6).join(' | ')}`);
    }
    if (cut <= 0) {
        fail('no gems were cut');
    }
    if (fastBank && instant === 0) {
        fail('no instant bank legs — the fast pass never landed');
    }
    if (trips === 0) {
        fail('no completed bank trips');
    }
    await page.screenshot({ path: 'docs/e2e/gemcutter-bank-live.png' });
    await page.evaluate(() => (globalThis as never as Api).rs2b0t.runner.stop('harness stop'));
} finally {
    client.cleanup();
    await browser.close();
}

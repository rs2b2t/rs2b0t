/** Live benchmark, BoneBurier with the default settings (instant bank leg) on a stocked Varrock West bank of dragon bones.
 *  Why: burying throughput is one tick per bone, so the bank leg is the only part a fast pass can shorten; this reports bones/min, trips and Prayer XP/hr instead of only proving the script runs. FAST_BANK=0 runs the confirmed route as a baseline. Requires the isolated client deploy. */

//   ENGINE_DIR=/home/shonc/rs2bot/Server/engine SECONDS=120 bun e2e/boneburier-bank-live.ts
import { deployIsolatedClient, fail, launchBrowser, positionalArgs, setSettings } from './lib/harness.js';
import { clearChatDialogs, mainlandAccount, seedItemsToBank, teleTo } from './tutorial/harness.js';

const args = positionalArgs(process.argv.slice(2), 'http://localhost:8888');
const base = args[0];
const user = args[1] ?? `bbl${Date.now().toString(36).slice(-5)}`;
const runMs = Number(process.env.SECONDS ?? 120) * 1000;

const VARROCK_WEST_BANK = { x: 3185, z: 3440, level: 0 };
/** Enough that a 60s run measures throughput instead of emptying the bank. */
const BANKED_BONES = 3000;
/** Defaults to dragon bones (72 XP each); BONE_DEBUG/BONE_NAME/XP_PER_BONE switch the seed, e.g. bones / Bones / 4.5. */
const BONE_DEBUG = process.env.BONE_DEBUG ?? 'dragon_bones';
const BONE_NAME = process.env.BONE_NAME ?? 'Dragon bones';
const XP_PER_BONE = Number(process.env.XP_PER_BONE ?? 72);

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

const client = deployIsolatedClient(`bb${Date.now().toString(36).slice(-6)}`);
const browser = await launchBrowser();
const page = await browser.newPage();
try {
    page.on('pageerror', err => console.log(`pageerror: ${err}`));
    await mainlandAccount(page, base, user, client.page);

    await clearChatDialogs(page, 'level-up dialogs');
    await seedItemsToBank(
        page,
        [{ debugName: BONE_DEBUG, displayName: BONE_NAME, qty: BANKED_BONES }],
        VARROCK_WEST_BANK
    );
    if (!(await teleTo(page, VARROCK_WEST_BANK, 6, 25_000))) {
        fail(`could not reach the Varrock West bank stand (${VARROCK_WEST_BANK.x},${VARROCK_WEST_BANK.z})`);
    }

    // Why: FAST_BANK=0 runs the same seed through the confirmed route so the benchmark has a baseline.
    const fastBank = process.env.FAST_BANK !== '0';
    // Why: the default run leaves fastBank unset so the script's default (instant bank leg) is what gets exercised.
    await setSettings(page, 'BoneBurier', fastBank ? { boneName: BONE_NAME } : { boneName: BONE_NAME, fastBank: false });

    const xpBefore = await page.evaluate(() => (globalThis as never as Api).__rs2b0t.Skills.xp('prayer'));
    const at = Date.now();
    await page.evaluate(() => {
        const g = globalThis as never as Api;
        const meta = g.rs2b0t.registry.get('BoneBurier');
        if (!meta) {
            throw new Error('BoneBurier not registered');
        }
        g.rs2b0t.runner.start(meta);
    });
    console.log(`BoneBurier started (fastBank=${fastBank}) on ${BANKED_BONES} ${BONE_NAME} for ${runMs / 1000}s`);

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
                xp: g.__rs2b0t.Skills.xp('prayer')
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
    const buried = Math.round(xpGained / XP_PER_BONE);
    const perMinute = buried / (elapsed / 60);
    const trips = logs.filter(m => /^(?:instant )?bank trip \d+: withdrew/.test(m)).length;
    const instant = logs.filter(m => m.startsWith('instant bank trip')).length;
    const exhausted = logs.some(m => /bank is out of exact item/i.test(m));

    console.log(`RESULT fast=${fastBank} elapsed=${elapsed.toFixed(1)}s buried=${buried} bones/min=${perMinute.toFixed(1)} ` +
        `xp=${xpGained} xp/hr=${Math.round((xpGained / elapsed) * 3600)} trips=${trips} instant=${instant} state=${state} exhausted=${exhausted}`);

    if (state !== 'running' && !exhausted) {
        fail(`script stopped early: ${logs.slice(-6).join(' | ')}`);
    }
    if (buried <= 0) {
        fail('no bones were buried');
    }
    if (fastBank && instant === 0) {
        fail('no instant bank legs — the fast pass never landed');
    }
    if (trips === 0) {
        fail('no completed bank trips');
    }
    await page.screenshot({ path: 'docs/e2e/boneburier-bank-live.png' });
    await page.evaluate(() => (globalThis as never as Api).rs2b0t.runner.stop('harness stop'));
} finally {
    client.cleanup();
    await browser.close();
}

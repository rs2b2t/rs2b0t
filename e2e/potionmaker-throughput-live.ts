/** Live benchmark, PotionMaker making attack potions on a stocked Varrock West bank.
 *  Why: potion throughput is dominated by the bank legs, so this reports potions/min and Herblore
 *  XP/hr rather than only proving the script runs. Requires the isolated client deploy. */

//   ENGINE_DIR=/home/shonc/rs2bot/Server/engine SECONDS=120 bun e2e/potionmaker-throughput-live.ts
import { cheatQuiet, deployIsolatedClient, fail, launchBrowser, positionalArgs, setSettings } from './lib/harness.js';
import { clearChatDialogs, mainlandAccount, seedItemsToBank, teleTo } from './tutorial/harness.js';

const args = positionalArgs(process.argv.slice(2), 'http://localhost:8888');
const base = args[0];
const user = args[1] ?? `pmt${Date.now().toString(36).slice(-5)}`;
const runMs = Number(process.env.SECONDS ?? 120) * 1000;
const fastBank = process.env.FAST_BANK !== '0';

const VARROCK_WEST_BANK = { x: 3185, z: 3440, level: 0 };
/** Enough that a 120s run measures throughput instead of emptying the bank. */
const BANKED_PER_ITEM = 1200;

interface Api {
    __rs2b0t: {
        Bank: { countById(id: number): number };
        Skills: { xp(name: string): number };
    };
    rs2b0t: {
        runner: { state: string; start(meta: unknown): void; stop(reason: string): void; ctx: { log: { msg: string }[] } | null };
        registry: { get(name: string): unknown };
    };
}

const client = deployIsolatedClient(`pm${Date.now().toString(36).slice(-6)}`);
const browser = await launchBrowser();
const page = await browser.newPage();
try {
    page.on('pageerror', err => console.log(`pageerror: ${err}`));
    await mainlandAccount(page, base, user, client.page);

    // Why: attack potions need Herblore 3, and a fresh account is level 1.
    await cheatQuiet(page, 'setstat herblore 60', 1200);
    await clearChatDialogs(page, 'herblore level-ups');
    await seedItemsToBank(
        page,
        [
            { debugName: 'guam_leaf', displayName: 'Guam leaf', qty: BANKED_PER_ITEM },
            { debugName: 'vial_water', displayName: 'Vial of water', qty: BANKED_PER_ITEM },
            { debugName: 'eye_of_newt', displayName: 'Eye of newt', qty: BANKED_PER_ITEM }
        ],
        VARROCK_WEST_BANK
    );
    if (!(await teleTo(page, VARROCK_WEST_BANK, 6, 25_000))) {
        fail(`could not reach the Varrock West bank stand (${VARROCK_WEST_BANK.x},${VARROCK_WEST_BANK.z})`);
    }

    // Why: the default run leaves fastBank unset so the script's own default is exercised; FAST_BANK=0 sets it off for the baseline.
    await setSettings(page, 'PotionMaker', fastBank ? { herb: 'Guam leaf', secondary: 'Eye of newt' } : { herb: 'Guam leaf', secondary: 'Eye of newt', fastBank: false });

    const xpBefore = await page.evaluate(() => (globalThis as never as Api).__rs2b0t.Skills.xp('herblore'));
    const at = Date.now();
    await page.evaluate(() => {
        const g = globalThis as never as Api;
        const meta = g.rs2b0t.registry.get('PotionMaker');
        if (!meta) {
            throw new Error('PotionMaker not registered');
        }
        g.rs2b0t.runner.start(meta);
    });
    console.log(`PotionMaker started (fastBank=${fastBank}) on ${BANKED_PER_ITEM} of each ingredient for ${runMs / 1000}s`);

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
                xp: g.__rs2b0t.Skills.xp('herblore')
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
    // Why: each restock takes one batch, whether it draws vials or a banked unfinished batch; the secondary draw logs separately.
    const batches = logs.filter(m => /instant bank: took .*(unfinished|vials of water)/.test(m) || /withdrew \d+ vials/.test(m)).length;
    const instant = logs.filter(m => m.startsWith('instant bank')).length;
    // Why: an attack potion is 25 XP (250 tenths in the server config), which cross-checks the batch logs.
    const potions = Math.round(xpGained / 25);
    const perMinute = potions / (elapsed / 60);
    const xpPerHour = Math.round((xpGained / elapsed) * 3600);

    console.log(
        `RESULT fast=${fastBank} elapsed=${elapsed.toFixed(1)}s batches=${batches} potions=${potions} ` +
        `potions/min=${perMinute.toFixed(1)} xp=${xpGained} xp/hr=${xpPerHour} instant=${instant} state=${state}`
    );

    if (state !== 'running') {
        fail(`script stopped early: ${logs.slice(-6).join(' | ')}`);
    }
    if (potions <= 0) {
        fail('no potions were made');
    }
    if (fastBank && instant === 0) {
        fail('no instant bank legs — the fast pass never landed');
    }
    await page.screenshot({ path: 'docs/e2e/potionmaker-throughput-live.png' });
    await page.evaluate(() => (globalThis as never as Api).rs2b0t.runner.stop('harness stop'));
} finally {
    client.cleanup();
    await browser.close();
}

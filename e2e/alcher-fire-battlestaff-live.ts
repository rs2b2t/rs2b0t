/** Live proof, Alcher accepts a Fire battlestaff in place of Staff of fire.
 *  Why: EnsureGear used to stop unless Staff of fire was present; chainbodies are given then deposited to exercise bank restocking. */

//   ENGINE_DIR=/path/to/engine bun e2e/alcher-fire-battlestaff-live.ts --base http://localhost:8888
import { cheatQuiet, deployIsolatedClient, fail, launchBrowser, parseArgs, setSettings } from './lib/harness.js';
import { depositPack, seedPackItem, type PackApi } from './lib/packFixture.js';
import { clearChatDialogs, mainlandAccount, teleTo } from './tutorial/harness.js';

const { base } = parseArgs(process.argv.slice(2), { base: 'http://localhost:8888' });
const user = process.env.USER_NAME || `alb${Date.now().toString(36).slice(-5)}`;

const VARROCK_WEST_BANK = { x: 3185, z: 3440, level: 0 };
const ALCH_ITEM = 'Rune chainbody';
const ALCHS_PER_TRIP = 8;
const RUN_MS = 420_000;
const SCREENSHOT = 'docs/e2e/alcher-fire-battlestaff-live.png';

const client = deployIsolatedClient(`alb${Date.now().toString(36).slice(-6)}`);
const browser = await launchBrowser({ swiftshader: true });
const page = await browser.newPage();
try {
    page.on('pageerror', err => console.log(`pageerror: ${err}`));
    await mainlandAccount(page, base, user, client.page);

    await cheatQuiet(page, 'setstat magic 70', 1200);
    await cheatQuiet(page, 'setstat attack 40', 900);
    await clearChatDialogs(page, 'level-ups');
    if (!(await teleTo(page, VARROCK_WEST_BANK, 6, 25_000))) {
        fail(`could not reach the Varrock West bank stand (${VARROCK_WEST_BANK.x},${VARROCK_WEST_BANK.z})`);
    }

    await cheatQuiet(page, '~clearinv', 800);
    await seedPackItem(page, 'fire_battlestaff', 'Fire battlestaff', 1);
    await depositPack(page, 'Alb');
    await seedPackItem(page, 'naturerune', 'Nature rune', 200);
    await seedPackItem(page, 'rune_chainbody', ALCH_ITEM, 8);
    await depositPack(page, 'Alb');
    console.log('banked Fire battlestaff, natures and rune chainbodies (no Staff of fire)');

    await setSettings(page, 'Alcher', { items: 'rune_chainbody', alchs: ALCHS_PER_TRIP });

    const magicBefore = await page.evaluate(() => (globalThis as typeof globalThis & PackApi).__rs2b0t.Skills.xp('magic'));
    await page.evaluate(() => {
        const g = globalThis as typeof globalThis & PackApi;
        const meta = g.rs2b0t.registry.get('Alcher');
        if (!meta) {
            throw new Error('Alcher not registered');
        }
        g.rs2b0t.runner.start(meta);
    });
    console.log('Alcher started on Rune chainbody with a Fire battlestaff in the bank');

    const deadline = Date.now() + RUN_MS;
    let notesPeak = 0;
    let notesNow = 0;
    let coinsPeak = 0;
    let magicXp = 0;
    let logs: string[] = [];
    while (Date.now() < deadline) {
        const snap = await page.evaluate(item => {
            const g = globalThis as typeof globalThis & PackApi;
            return {
                logs: (g.rs2b0t.runner.ctx?.log ?? []).map(l => l.msg),
                state: g.rs2b0t.runner.state,
                notes: g.__rs2b0t.Inventory.count(item),
                coins: g.__rs2b0t.Inventory.count('Coins'),
                magic: g.__rs2b0t.Skills.xp('magic')
            };
        }, ALCH_ITEM);
        logs = snap.logs;
        notesPeak = Math.max(notesPeak, snap.notes);
        notesNow = snap.notes;
        coinsPeak = Math.max(coinsPeak, snap.coins);
        magicXp = snap.magic - magicBefore;
        if (snap.state !== 'running') {
            await page.screenshot({ path: SCREENSHOT });
            fail(`script stopped early: ${logs.slice(-8).join(' | ')}`);
        }
        if (
            logs.some(msg => /wore Fire battlestaff/i.test(msg))
            && notesPeak > 0
            && notesNow < notesPeak
            && coinsPeak > 0
            && magicXp > 0
        ) {
            break;
        }
        await page.waitForTimeout(2000);
    }

    console.log('--- recent logs ---');
    for (const m of logs.slice(-20)) {
        console.log(`  ${m}`);
    }
    await page.screenshot({ path: SCREENSHOT });
    await page.evaluate(() => (globalThis as typeof globalThis & PackApi).rs2b0t.runner.stop('harness stop'));

    if (!logs.some(msg => /withdrawing Fire battlestaff/i.test(msg))) {
        fail('never logged withdrawing Fire battlestaff');
    }
    if (!logs.some(msg => /wore Fire battlestaff/i.test(msg))) {
        fail('never wielded the Fire battlestaff');
    }
    if (magicXp <= 0) {
        fail(`no magic XP in ${RUN_MS / 1000}s, the alch never fired`);
    }
    if (coinsPeak <= 0 || notesNow >= notesPeak) {
        fail(`the note stack never turned into coins: notes ${notesNow}/${notesPeak}, coins ${coinsPeak}`);
    }
    console.log(`PASS, Fire battlestaff wielded, ${notesPeak - notesNow} of ${notesPeak} noted ${ALCH_ITEM} alched into ${coinsPeak} coins: magic +${magicXp}`);
} finally {
    client.cleanup();
    await browser.close();
}

/** Live proof, Superheater accepts a Fire battlestaff in place of Staff of fire.
 *  Why: EnsureGear used to stop unless Staff of fire was present; ores are given then deposited to exercise bank restocking. */

//   ENGINE_DIR=/path/to/engine bun e2e/superheater-fire-battlestaff-live.ts --base http://localhost:8888
import { cheatQuiet, deployIsolatedClient, fail, launchBrowser, parseArgs } from './lib/harness.js';
import { depositPack, seedPackItem, dumpPack } from './lib/packFixture.js';
import { verifySuperheater } from './lib/superheater.js';
import { clearChatDialogs, mainlandAccount, teleTo } from './tutorial/harness.js';

const { base } = parseArgs(process.argv.slice(2), { base: 'http://localhost:8888' });
const user = process.env.USER_NAME || `shb${Date.now().toString(36).slice(-5)}`;

const VARROCK_WEST_BANK = { x: 3185, z: 3440, level: 0 };
const SCREENSHOT = 'docs/e2e/superheater-fire-battlestaff-live.png';

const client = deployIsolatedClient(`shb${Date.now().toString(36).slice(-6)}`);
const browser = await launchBrowser({ swiftshader: true });
const page = await browser.newPage();
try {
    page.on('pageerror', err => console.log(`pageerror: ${err}`));
    await mainlandAccount(page, base, user, client.page);

    await cheatQuiet(page, 'setstat magic 55', 900);
    await cheatQuiet(page, 'setstat smithing 40', 900);
    await cheatQuiet(page, 'setstat attack 40', 900);
    await clearChatDialogs(page, 'level-ups');
    if (!(await teleTo(page, VARROCK_WEST_BANK, 6, 25_000))) {
        fail(`could not reach the Varrock West bank stand (${VARROCK_WEST_BANK.x},${VARROCK_WEST_BANK.z})`);
    }

    await cheatQuiet(page, '~clearinv', 800);
    await seedPackItem(page, 'fire_battlestaff', 'Fire battlestaff', 1, dumpPack);
    await depositPack(page, 'Shb', dumpPack);
    console.log('banked Fire battlestaff');

    await seedPackItem(page, 'naturerune', 'Nature rune', 200, dumpPack);
    await seedPackItem(page, 'iron_ore', 'Iron ore', 9, dumpPack);
    await seedPackItem(page, 'coal', 'Coal', 18, dumpPack);
    await depositPack(page, 'Shb', dumpPack);
    console.log('banked a steel trip of ore plus natures (no Staff of fire)');

    await verifySuperheater(page, 'Fire battlestaff', SCREENSHOT);
} finally {
    client.cleanup();
    await browser.close();
}

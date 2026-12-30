/** Live proof, Superheater turns banked ore into bars with Superheat Item instead of a furnace.
 *  Why: the cast is a TGT_HELD menu action on a pack item, a path no op-based step covers, so the only
 *  honest check is magic and smithing XP moving together while steel bars appear in the pack. */

//   bun e2e/superheater-smelt-live.ts [http://localhost:8890]
import { cheatQuiet, deployIsolatedClient, fail, launchBrowser, positionalArgs } from './lib/harness.js';
import { verifySuperheater } from './lib/superheater.js';
import { clearChatDialogs, mainlandAccount, seedItemsToBank, teleTo } from './tutorial/harness.js';

const args = positionalArgs(process.argv.slice(2), 'http://localhost:8890');
const base = args[0];
const user = args[1] ?? `sh${Date.now().toString(36).slice(-5)}`;

const VARROCK_WEST_BANK = { x: 3185, z: 3440, level: 0 };

const client = deployIsolatedClient(`sh${Date.now().toString(36).slice(-6)}`);
const browser = await launchBrowser();
const page = await browser.newPage();
try {
    page.on('pageerror', err => console.log(`pageerror: ${err}`));
    await mainlandAccount(page, base, user, client.page);

    await cheatQuiet(page, 'setstat magic 55', 900);
    await cheatQuiet(page, 'setstat smithing 40', 900);
    await clearChatDialogs(page, 'level-ups');
    await seedItemsToBank(
        page,
        [
            { debugName: 'iron_ore', displayName: 'Iron ore', qty: 40 },
            { debugName: 'coal', displayName: 'Coal', qty: 80 },
            { debugName: 'naturerune', displayName: 'Nature rune', qty: 200 },
            { debugName: 'staff_of_fire', displayName: 'Staff of fire', qty: 1 }
        ],
        VARROCK_WEST_BANK
    );
    if (!(await teleTo(page, VARROCK_WEST_BANK, 6, 25_000))) {
        fail(`could not reach the Varrock West bank stand (${VARROCK_WEST_BANK.x},${VARROCK_WEST_BANK.z})`);
    }

    await verifySuperheater(page, 'Staff of fire', 'docs/e2e/superheater-smelt-live.png');
} finally {
    client.cleanup();
    await browser.close();
}

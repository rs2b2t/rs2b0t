// Prince Ali Rescue, one quest at a time: --stage 30 --give beer:3 --keystatus 1.
// Why: the bank is seeded with coins alone, seeding a stage with the tools that stage needs is what let every Watch Tower stage-10 test pass while the quest could not mine.

//   bun e2e/princeali-solo-test.ts                          uncheated 0 -> 110
//   bun e2e/princeali-solo-test.ts --stage 30 --give beer:3  from a jumped stage
//   bun e2e/princeali-solo-test.ts --stage 20 --keystatus 1  the already-forged wedge
import { deploySoloBundle, fail, launchBrowser, logBotConsole } from './lib/harness.js';
import { startQuest } from './lib/questHarness.js';
import { giveSoloItems, seedSoloBank, watchSoloQuest } from './lib/soloQuest.js';
import { cheat, cheatQuiet, getServerVarQuiet, mainlandAccount, relog } from './tutorial/harness.js';

const argv = process.argv.slice(2);
const opt = (name: string): string | undefined => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
};

const base = opt('--base') ?? 'http://localhost:8888';
const user = opt('--user') ?? `pa${Date.now().toString(36).slice(-7)}`;
const stage = opt('--stage');
const keystatus = opt('--keystatus');
const give = opt('--give') ?? '';
const bankCoins = Number(opt('--bank-coins') ?? 2_000_000);
const minutes = Number(opt('--minutes') ?? 75);

if (!argv.includes('--no-deploy')) {
    deploySoloBundle(base);
}

const browser = await launchBrowser();
try {
    const page = await browser.newPage();
    const t0 = Date.now();
    logBotConsole(page, t0);

    await mainlandAccount(page, base, user);
    console.log(`mainland-ready as '${user}'`);

    await cheat(page, 'speed 300');
    if (!(await cheatQuiet(page, '~maxme'))) {
        fail('could not max stats');
    }

    if (stage !== undefined && !(await cheatQuiet(page, `setvar princequest ${stage}`))) {
        fail('could not set princequest');
    }
    if (keystatus !== undefined && !(await cheatQuiet(page, `setvar prince_keystatus ${keystatus}`))) {
        fail('could not set prince_keystatus');
    }
    if (stage !== undefined || keystatus !== undefined) {
        // The quest-tab colour is pushed by if_setcolour; only the login script's
        // ~update_questlist re-derives it after a setvar.
        await relog(page, user);
        const got = await getServerVarQuiet(page, 'princequest');
        console.log(`jumped to princequest=${got} keystatus=${keystatus ?? '(unset)'} and relogged`);
    }

    await seedSoloBank(page, bankCoins, 'Draynor');
    await giveSoloItems(page, give);

    await startQuest(page, 'prince');
    console.log('started AIOQuester — watching');

    await watchSoloQuest(page, 'Prince Ali Rescue', 'princequest', t0, minutes);
} finally {
    await browser.close();
}

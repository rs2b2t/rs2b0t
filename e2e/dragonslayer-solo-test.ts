// Dragon Slayer, one quest at a time: --stage N --var N --oracle N --shield N --goblin N --give --speed 300.
// Why: `~update_questlist` recounts %qp from completed quests at login, so `qp` is set after the last relog; --give is for wedges, since seeding a stage's items proves nothing about the stages before it.

//   bun e2e/dragonslayer-solo-test.ts                     uncheated 0 -> complete
//   bun e2e/dragonslayer-solo-test.ts --stage 2           jump to "spoken to Oziach"
//   bun e2e/dragonslayer-solo-test.ts --stage 3 --var 2   ... with 2 of 3 hull holes patched
//   bun e2e/dragonslayer-solo-test.ts --stage 2 --oracle 3 --shield 1 --goblin 1
//   bun e2e/dragonslayer-solo-test.ts --speed 100         server ms/tick, default 300
import type { Page } from 'playwright-core';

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
const user = opt('--user') ?? `ds${Date.now().toString(36).slice(-7)}`;
const give = opt('--give') ?? '';
const bankGive = opt('--bank') ?? '';
const bankCoins = Number(opt('--bank-coins') ?? 2_000_000);
const questPoints = Number(opt('--qp') ?? 40);
const minutes = Number(opt('--minutes') ?? 90);
const tele = opt('--tele');
const food = opt('--food') ?? 'Lobster';
const speed = Number(opt('--speed') ?? 300);

/** Every dragon-slayer server varp the harness can jump. */
const VARS: Record<string, string> = {
    '--stage': 'dragonquest',
    '--var': 'dragonquestvar',
    '--oracle': 'dragon_oracle',
    '--shield': 'dragon_shield',
    '--goblin': 'dragon_goblin',
    '--ned': 'dragon_ned_hired',
    '--wall': 'dragon_wall'
};

/** Quests marked complete so ~count_questpoints returns 36 on its own, which is what opens the Champions' Guild door.
 *  Each pair is the varp and its `_complete` value; the trailing comment is the points it is worth. */
const EARNED_QP: readonly [string, number][] = [
    ['arthur', 7],       // Merlin's Crystal, 6
    ['goblinquest', 6],  // Goblin Diplomacy, 5
    ['rjquest', 100],    // Romeo & Juliet, 5
    ['haunted', 3],      // Ernest the Chicken, 4
    ['druidquest', 4],   // Druidic Ritual, 4
    ['princequest', 110],// Prince Ali Rescue, 3
    ['demonstart', 30],  // Demon Slayer, 3
    ['vampire', 3],      // Vampire Slayer, 3
    ['spy', 4]           // Black Knights' Fortress, 3
];

/** The server rejects anything under 20ms and ignores junk, so confirm from chat rather than assume. */
async function setSpeed(page: Page, ms: number): Promise<void> {
    if (!Number.isInteger(ms) || ms < 20) {
        fail(`--speed must be an integer >= 20 (got ${opt('--speed')})`);
    }
    await cheat(page, `speed ${ms}`);
    const confirmed = await page.evaluate(
        expected =>
            (globalThis as never as { rs2b0t: { reader: { chat(n: number): { text: string }[] } } }).rs2b0t.reader
                .chat(8)
                .some(line => line.text.includes(`World speed was changed to ${expected}ms`)),
        ms
    );
    if (!confirmed) {
        fail(`server did not confirm the ${ms}ms tick rate`);
    }
    console.log(`tick rate → ${ms}ms`);
}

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

    await setSpeed(page, speed);
    if (!(await cheatQuiet(page, '~maxme'))) {
        fail('could not max stats');
    }

    let jumped = false;
    for (const [flag, varp] of Object.entries(VARS)) {
        const value = opt(flag);
        if (value === undefined) {
            continue;
        }
        if (!(await cheatQuiet(page, `setvar ${varp} ${Number(value)}`))) {
            fail(`could not set ${varp}`);
        }
        console.log(`setvar ${varp} ${value}`);
        jumped = true;
    }
    if (jumped) {
        // The quest-tab colour is pushed by if_setcolour; only the login script's
        // ~update_questlist re-derives it after a setvar.
        await relog(page, user);
        console.log(`relogged at dragonquest=${await getServerVarQuiet(page, 'dragonquest')}`);
    }

    await seedSoloBank(page, bankCoins, 'Falador', bankGive);
    await giveSoloItems(page, give);

    // Why: ~send_quest_progress recounts %qp the moment the Guild master starts Dragon Slayer, so a cheated value collapses mid-run and drops the bot for failing its own entry requirement.
    // Why: ~completequests opens two choice dialogs nothing here answers (a gang for Shield of Arrav, a side for Temple of Ikov) and completes nothing, so these nine varps worth 36 are set one at a time.
    if (questPoints > 0) {
        for (const [varp, value] of EARNED_QP) {
            if (!(await cheatQuiet(page, `setvar ${varp} ${value}`))) {
                fail(`could not complete ${varp} for the point gate`);
            }
        }
        await relog(page, user);
    }
    const earned = await getServerVarQuiet(page, 'qp');
    console.log(`qp=${earned} (earned, survives the recount)`);
    if ((earned ?? 0) < 32) {
        fail(`only ${earned} quest points — the Champions' Guild needs 32`);
    }

    if (tele) {
        if (!(await cheatQuiet(page, `tele ${tele}`))) {
            fail(`could not tele ${tele}`);
        }
        console.log(`teleported to ${tele}`);
        await page.waitForTimeout(3000);
    }

    await startQuest(page, 'dragon', food);
    console.log('started AIOQuester — watching');

    const { last, finalStage } = await watchSoloQuest(page, 'Dragon Slayer', 'dragonquest', t0, minutes);
    if (last.status !== 'complete') {
        fail(`Dragon Slayer not complete (status=${last.status}, dragonquest=${finalStage})`);
    }
    console.log('PASS');
} finally {
    await browser.close();
}

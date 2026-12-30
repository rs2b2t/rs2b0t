/** Live Fight Arena harness (#233): --stage N --until N --minutes N, base :8890.
 *  Why: `--stage` sets `%arenaquest` and relogs, since update_questlist only recolours the journal entry at login; both bundles are deployed because refusing the arena's doors changed the transport graph. */

//   HEADED=1 bun e2e/fight-arena-233-live.ts --stage 0 --until 14 --minutes 120 --tick 150
//   HEADED=1 bun e2e/fight-arena-233-live.ts --stage 9 --until 12 --minutes 45 --tick 150
import { parseQuestArgs } from './lib/questArgs.js';
import { openQuestPage, startQuest, teleportToQuestStart, questSupplies } from './lib/questHarness.js';
import { watchQuest } from './lib/questWatch.js';
import { deployIsolatedClient, fail, launchBrowser } from './lib/harness.js';
import {
    cheatQuiet,
    clearChatDialogs,
    getServerVarQuiet,
    maxmeAndClearDialogs,
    relog,
    seedItemsToBank,
    type BankSeedItem
} from './tutorial/harness.js';

const args = parseQuestArgs(process.argv.slice(2), {
    base: process.env.BASE ?? 'http://localhost:8890',
    user: `fa${Date.now().toString(36).slice(-7)}`,
    stage: 0,
    until: 14,
    minutes: 120,
    tickMs: 150,
    food: 'Lobster',
    deploy: true
});

const QUEST = 'Fight Arena';
const YANILLE_BANK = { x: 2612, z: 3092, level: 0 };

/**
 * Coins, food and a melee kit. Every quest item has a source in the world, and
 * banking one would hide whether the bot can find it.
 */
const BANK_SEED: BankSeedItem[] = [
    ...questSupplies(40),
    { debugName: 'rune_scimitar', displayName: 'Rune scimitar', qty: 1 },
    { debugName: 'rune_full_helm', displayName: 'Rune full helm', qty: 1 },
    // Why: rune platebody wants Dragon Slayer complete, and the refusal is a bare false.
    { debugName: 'rune_chainbody', displayName: 'Rune chainbody', qty: 1 },
    { debugName: 'rune_platelegs', displayName: 'Rune platelegs', qty: 1 },
    { debugName: 'rune_kiteshield', displayName: 'Rune kiteshield', qty: 1 },
    { debugName: 'leather_boots', displayName: 'Leather boots', qty: 1 },
    { debugName: 'leather_gloves', displayName: 'Leather gloves', qty: 1 }
];

/** Where each stage's first action is, so the walk under test is the short one. */
const STAGE_START: Record<number, { x: number; z: number; level: number }> = {
    0: YANILLE_BANK,
    1: { x: 2613, z: 3190, level: 0 },   // the guards' chest
    2: { x: 2613, z: 3190, level: 0 },
    3: { x: 2617, z: 3172, level: 0 },   // outside the guard door
    5: { x: 2617, z: 3172, level: 0 },
    6: { x: 2597, z: 3160, level: 0 },   // the arena floor
    8: { x: 2597, z: 3160, level: 0 },
    9: { x: 2600, z: 3142, level: 0 },   // the prison cell
    10: { x: 2597, z: 3160, level: 0 },
    11: { x: 2597, z: 3160, level: 0 },
    12: { x: 2597, z: 3160, level: 0 }
};

// Why: this run gets its own copy of the client, so a neighbouring harness deploying mid-boot cannot decide which branch this one exercises.
const client = args.deploy ? deployIsolatedClient(args.user) : null;
const clientPage = client?.page ?? '/bot.html';
// Why: a PASS leaves through `process.exit`, which skips `finally`, so the sweep hangs off the exit itself.
process.on('exit', () => client?.cleanup());

const browser = await launchBrowser({ swiftshader: true });
try {
    const { page, t0 } = await openQuestPage(browser, args, { clientPage, registration: { id: 'arena', name: QUEST } });

    console.log(`seeding ${BANK_SEED.length} item type(s) into the Yanille bank`);
    await seedItemsToBank(page, BANK_SEED, YANILLE_BANK);

    // Why: ~maxme leaves the player delayed through its level-up cascade, which swallows the next typed command.
    await maxmeAndClearDialogs(page);

    if (args.stage > 0) {
        await cheatQuiet(page, `setvar arenaquest ${args.stage}`);
        const set = await getServerVarQuiet(page, 'arenaquest');
        console.log(`arenaquest=${set}`);
        if (set !== args.stage) {
            fail(`setvar arenaquest ${args.stage} did not take (read back ${set})`);
        }
        await relog(page, args.user);
        await clearChatDialogs(page, 'post-relog dialog(s)');
    }

    const start = STAGE_START[args.stage] ?? YANILLE_BANK;
    await teleportToQuestStart(page, start);
    console.log(`start tile → ${start.x},${start.z},${start.level}`);

    await startQuest(page, 'arena', args.food);
    console.log(`started AIOQuester — watching for arenaquest >= ${args.until}`);

    await watchQuest(page, args, t0, {
        quest: QUEST,
        counter: 'arenaquest',
        complete: 14,
        timeout: reached => `timed out after ${args.minutes}min at arenaquest=${reached}`
    });
} finally {
    await browser.close();
}

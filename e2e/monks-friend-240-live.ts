/** Live Monk's Friend harness (#240): --stage N --until N --minutes N, base :8890.
 *  Why: `--stage` is the raw `%drunkmonkquest` value and relogs after seeding it, because `update_questlist` only recolours the list at login, and the same login script re-arms the `blanket_ladder` timer, which is what puts the hidden ladder back inside the ring of stones.
 *  Why: stats are 70 and the bank holds coins and food alone, so the jug, the sink, the axe and the logs are all sourced in the world. */

//   HEADED=1 bun e2e/monks-friend-240-live.ts --stage 0 --until 80 --minutes 45 --tick 200
//   HEADED=1 bun e2e/monks-friend-240-live.ts --stage 40 --until 70 --minutes 20 --tick 200
import { parseQuestArgs } from './lib/questArgs.js';
import { openQuestPage, setQuestStats, startQuest, teleportToQuestStart, questSupplies } from './lib/questHarness.js';
import { watchQuest } from './lib/questWatch.js';
import { deploySharedBundles, fail, launchBrowser } from './lib/harness.js';
import {
    cheatQuiet,
    clearChatDialogs,
    getServerVarQuiet,
    relog,
    seedItemsToBank
} from './tutorial/harness.js';

const args = parseQuestArgs(process.argv.slice(2), {
    base: process.env.BASE ?? 'http://localhost:8890',
    user: `mf${Date.now().toString(36).slice(-7)}`,
    stage: 0,
    until: 80,
    minutes: 45,
    tickMs: 300,
    food: 'Lobster',
    stats: 70,
    deploy: true
});

const QUEST = "Monk's Friend";
const ARDOUGNE_BANK = { x: 2655, z: 3283, level: 0 };
/** `%drunkmonkquest` values from quest_drunkmonk.constant, plus complete. */
const STAGES = [0, 10, 20, 30, 40, 50, 60, 70, 80];

/**
 * Coins and food only. The jug comes from Port Khazard's general store, the water
 * from the guardhouse sink, the axe from Aemad's and the logs from a forest tree,
 * banking any of them would hide whether the bot can find its own.
 */
const BANK_SEED = questSupplies(40);

if (!STAGES.includes(args.stage) || args.stage === 80) {
    fail(`--stage is a %drunkmonkquest value: ${STAGES.filter(s => s !== 80).join(', ')}`);
}
if (!STAGES.includes(args.until) || args.until <= args.stage) {
    fail(`--until is a %drunkmonkquest value above --stage: ${STAGES.join(', ')}`);
}

if (args.deploy) {
    deploySharedBundles(args.base);
}

const browser = await launchBrowser({ swiftshader: true });
try {
    const { page, t0 } = await openQuestPage(browser, args);

    await setQuestStats(page, args.stats);
    console.log(`stats: ${args.stats} across the board`);

    console.log(`seeding ${BANK_SEED.length} item type(s) into the Ardougne East bank`);
    await seedItemsToBank(page, BANK_SEED, ARDOUGNE_BANK);

    if (args.stage > 0) {
        await cheatQuiet(page, `setvar drunkmonkquest ${args.stage}`);
        const read = await getServerVarQuiet(page, 'drunkmonkquest');
        if (read !== args.stage) {
            fail(`setvar did not take (drunkmonkquest ${read}/${args.stage})`);
        }
        console.log(`drunkmonkquest=${read}`);
        // Why: the login script recolours the quest list AND re-arms `blanket_ladder`, so a seeded stage 10 has no hidden ladder until the relog.
        await relog(page, args.user);
        await clearChatDialogs(page, 'post-relog dialog(s)');
        await cheatQuiet(page, `speed ${args.tickMs}`);
    }

    await teleportToQuestStart(page, ARDOUGNE_BANK);
    console.log(`start tile → ${ARDOUGNE_BANK.x},${ARDOUGNE_BANK.z},${ARDOUGNE_BANK.level}`);

    // The setting is the record id; an unknown entry is filtered out and the queue silently becomes every quest.
    await startQuest(page, 'drunkmonk', args.food);
    console.log(`started AIOQuester — watching for ${args.until >= 80 ? 'the journal to go green' : `stage ${args.until}`}`);

    await watchQuest(page, args, t0, {
        quest: QUEST,
        counter: 'stage',
        complete: 80,
        initial: args.stage,
        queue: true,
        async read() {
            const stage = (await getServerVarQuiet(page, 'drunkmonkquest')) ?? 0;
            return { stage, progress: `stage=${stage}/${args.until}`, stopped: `at stage ${stage}` };
        }
    });
} finally {
    await browser.close();
}

//   HEADED=1 bun e2e/sea-slug-259-live.ts --stage 0 --until 12 --minutes 45 --tick 200
//   HEADED=1 bun e2e/sea-slug-259-live.ts --stage 6 --until 7 --minutes 20 --tick 200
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
    user: `ss${Date.now().toString(36).slice(-7)}`,
    stage: 0,
    until: 12,
    minutes: 45,
    tickMs: 300,
    food: 'Lobster',
    stats: 70,
    deploy: true
});

const QUEST = 'Sea Slug Quest';
const VARP = 'seaslugquest';
const COMPLETE = 12;
const ARDOUGNE_BANK = { x: 2655, z: 3283, level: 0 };

const BANK_SEED = questSupplies(40);

if (args.stage < 0 || args.stage > 11) {
    fail('--stage writes %seaslugquest and runs 0 to 11');
}
if (args.until <= args.stage || args.until > COMPLETE) {
    fail(`--until must be above --stage and at most ${COMPLETE}`);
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
        await cheatQuiet(page, `setvar ${VARP} ${args.stage}`);
        const read = await getServerVarQuiet(page, VARP);
        if (read !== args.stage) {
            fail(`setvar did not take (${VARP} ${read}/${args.stage})`);
        }
        if (args.stage >= 7 && args.stage <= 10) {
            await cheatQuiet(page, 'give torch_unlit 1');
            console.log('seeded an unlit Torch — the deck chain relights it');
        }
        console.log(`${VARP}=${read}`);
        await relog(page, args.user);
        await clearChatDialogs(page, 'post-relog dialog(s)');
    }

    await teleportToQuestStart(page, ARDOUGNE_BANK);
    console.log(`start tile → ${ARDOUGNE_BANK.x},${ARDOUGNE_BANK.z},${ARDOUGNE_BANK.level}`);

    await startQuest(page, 'seaslug', args.food);
    console.log(`started AIOQuester — watching for ${args.until >= COMPLETE ? 'the journal to go green' : `stage ${args.until}`}`);

    await watchQuest(page, args, t0, {
        quest: QUEST,
        counter: 'stage',
        complete: COMPLETE,
        initial: args.stage,
        queue: true,
        async read() {
            const stage = (await getServerVarQuiet(page, VARP)) ?? 0;
            return { stage, summary: `stage=${stage}/${COMPLETE}`, stopped: `at stage ${stage}` };
        }
    });
} finally {
    await browser.close();
}

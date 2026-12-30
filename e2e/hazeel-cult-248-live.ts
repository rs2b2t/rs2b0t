/** Live Hazeel Cult harness (#248): --stage N --until N --minutes N, base :8890.
 *  Why: `--stage` is the raw `%hazeelcultquest`, pinned to the Carnillean side by `%hazeelcult_side`, and it relogs because the quest list only recolours at login.
 *  Why: the bank holds coins and lobsters alone. The armour is a quest drop and the five sewer valves are world state, so nothing else can be seeded without hiding the leg under test. */

//   HEADED=1 bun e2e/hazeel-cult-248-live.ts --stage 0 --until 9 --minutes 60 --tick 200
//   HEADED=1 bun e2e/hazeel-cult-248-live.ts --stage 4 --until 6 --minutes 30 --tick 200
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
    user: `hc${Date.now().toString(36).slice(-7)}`,
    stage: 0,
    until: 9,
    minutes: 60,
    tickMs: 300,
    food: 'Lobster',
    stats: 70,
    deploy: true
});

const QUEST = 'Hazeel Cult';
const ARDOUGNE_BANK = { x: 2655, z: 3283, level: 0 };

/** `%hazeelcultquest`; 5 is the cult side's poison, and 8 is unused. */
const STAGES = [0, 2, 3, 4, 6, 7, 9];

const BANK_SEED = questSupplies(40);

if (!STAGES.includes(args.stage)) {
    fail(`--stage is %hazeelcultquest and must be one of ${STAGES.join(', ')}`);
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
        // Why: `%hazeelcult_side` is what every branch past Clivet reads, and 0 is the Carnillean side the module runs.
        await cheatQuiet(page, `setvar hazeelcultquest ${args.stage}`);
        await cheatQuiet(page, 'setvar hazeelcult_side 0');
        const read = await getServerVarQuiet(page, 'hazeelcultquest');
        const side = await getServerVarQuiet(page, 'hazeelcult_side');
        console.log(`hazeelcultquest=${read} hazeelcult_side=${side}`);
        if (read !== args.stage || side !== 0) {
            fail(`setvar did not take (hazeelcultquest ${read}/${args.stage}, hazeelcult_side ${side}/0)`);
        }
        await relog(page, args.user);
        await clearChatDialogs(page, 'post-relog dialog(s)');
    }

    await teleportToQuestStart(page, ARDOUGNE_BANK);
    console.log(`start tile → ${ARDOUGNE_BANK.x},${ARDOUGNE_BANK.z},${ARDOUGNE_BANK.level}`);

    await startQuest(page, 'hazeelcult', args.food);
    console.log(`started AIOQuester — watching for ${args.until >= 9 ? 'the journal to go green' : `stage ${args.until}`}`);

    await watchQuest(page, args, t0, {
        quest: QUEST,
        counter: 'stage',
        complete: 9,
        initial: args.stage,
        queue: true,
        async read() {
            const stage = (await getServerVarQuiet(page, 'hazeelcultquest')) ?? 0;
            return { stage, stopped: `at stage ${stage}` };
        }
    });
} finally {
    await browser.close();
}

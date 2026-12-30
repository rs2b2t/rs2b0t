/** Live Fishing Contest harness (#244), using the members world at :8890. */
// Why: stage and fee/catch varps must agree before relogging to refresh the journal.
// Quest items stay unseeded; max stats cover White Wolf Mountain.
// The isolated client prevents another harness from replacing the bundle mid-boot.

//   HEADED=1 bun e2e/fishing-contest-244-live.ts --stage 0 --until 5 --minutes 90 --tick 150
//   HEADED=1 bun e2e/fishing-contest-244-live.ts --stage 2 --until 4 --minutes 20 --tick 150
//   HEADED=1 bun e2e/fishing-contest-244-live.ts --stage 3 --until 4 --minutes 30 --tick 150
import { parseQuestArgs } from './lib/questArgs.js';
import { openQuestPage, setQuestStats, startQuest, teleportToQuestStart, questSupplies } from './lib/questHarness.js';
import { watchQuest } from './lib/questWatch.js';
import { deployIsolatedClient, fail, launchBrowser } from './lib/harness.js';
import {
    cheatQuiet,
    clearChatDialogs,
    getServerVarQuiet,
    relog,
    seedItemsToBank
} from './tutorial/harness.js';

const args = parseQuestArgs(process.argv.slice(2), {
    base: process.env.BASE ?? 'http://localhost:8890',
    user: `fc${Date.now().toString(36).slice(-7)}`,
    stage: 0,
    until: 5,
    minutes: 75,
    tickMs: 300,
    food: 'Lobster',
    stats: 99,
    deploy: true
});

const QUEST = 'Fishing Contest';
const DRAYNOR_BANK = { x: 3093, z: 3243, level: 0 };
const CATHERBY_BANK = { x: 2809, z: 3441, level: 0 };

/**
 * Coins and food only. Every quest item has a source in the world, the clove in
 * Draynor, the spade in Falador, the rod at Harry's and the worms in McGrubor's
 * Wood, and banking one would hide whether the bot can find it.
 */
const BANK_SEED = questSupplies(40);

/** `%hemenster_comp_stage`: 0 not entered, 1 fee paid, 4 three fish caught. */
const COMP_PAID = 1;

/** The varps a jumped stage has to write together, and what the pack needs to match. */
function seedFor(stage: number): { vars: [string, number][]; items: [string, number][] } {
    if (stage <= 0) {
        return { vars: [], items: [] };
    }
    const vars: [string, number][] = [['fishingcompo', stage]];
    const items: [string, number][] = [['fishing_competition_pass', 1]];
    if (stage === 2 || stage === 3) {
        vars.push(['hemenster_comp_stage', COMP_PAID]);
    }
    // Why: a character at this stage has paid the fee and is standing in the contest holding
    // its kit, sourcing that kit is stage 0 and 1's job, and making this leg walk to Draynor
    // for a clove buries the stash it exists to test under a fifteen-minute round trip.
    if (stage === 2) {
        items.push(['garlic', 1], ['fishing_rod', 1], ['red_vine_worm', 5]);
    }
    // Why: the pipe flag is what makes Bonzo re-seat a re-entry beside the pipes, so a stage-3 jump that omits it cannot recover from a lost round.
    if (stage === 3) {
        vars.push(['hemenster_pipe_stashed', 1]);
    }
    if (stage >= 4) {
        items.push(['hemenster_fishing_trophy', 1]);
    }
    return { vars, items };
}

if (args.stage < 0 || args.stage > 4) {
    fail('--stage is the %fishingcompo value and runs 0 to 4');
}

// Why: this run gets its own copy of the client, meaning all of `out/`, so the navworker and the collision pack travel with it, and a neighbouring harness deploying mid-boot cannot decide which branch this one exercises.
const client = args.deploy ? deployIsolatedClient(args.user) : null;
const clientPage = client?.page ?? '/bot.html';
// Why: a PASS leaves through `process.exit`, which skips `finally`, so the sweep hangs off the exit itself.
process.on('exit', () => client?.cleanup());

// Why: past the entry fee the quest never leaves Kandarin, so a jumped run starts at the bank it would have used.
const START = args.stage >= 2 ? CATHERBY_BANK : DRAYNOR_BANK;

const browser = await launchBrowser({ swiftshader: true });
try {
    const { page, t0 } = await openQuestPage(browser, args, { clientPage });

    await setQuestStats(page, args.stats);
    console.log(`stats: ${args.stats} across the board`);

    console.log(`seeding ${BANK_SEED.length} item type(s) into the bank at ${START.x},${START.z}`);
    await seedItemsToBank(page, BANK_SEED, START);

    const { vars, items } = seedFor(args.stage);
    if (vars.length > 0) {
        for (const [name, value] of vars) {
            await cheatQuiet(page, `setvar ${name} ${value}`);
        }
        for (const [debugName, qty] of items) {
            await cheatQuiet(page, `give ${debugName} ${qty}`);
        }
        for (const [name, value] of vars) {
            const read = await getServerVarQuiet(page, name);
            console.log(`${name}=${read}`);
            if (read !== value) {
                fail(`setvar did not take (${name} ${read}/${value})`);
            }
        }
        await relog(page, args.user);
        await clearChatDialogs(page, 'post-relog dialog(s)');
    }

    await teleportToQuestStart(page, START);
    console.log(`start tile → ${START.x},${START.z},${START.level}`);

    await startQuest(page, 'fishingcompo', args.food);
    console.log(`started AIOQuester — watching for %fishingcompo to reach ${args.until}`);

    await watchQuest(page, args, t0, {
        quest: QUEST,
        counter: '%fishingcompo',
        complete: 5,
        initial: args.stage,
        queue: message => `the loaded bundle has no ${QUEST} — the per-run client isolation broke (${message})`,
        async read() {
            const stage = (await getServerVarQuiet(page, 'fishingcompo')) ?? 0;
            return { stage, summary: `fishingcompo=${stage}`, progress: `fishingcompo=${stage}/${args.until}`, stopped: `at %fishingcompo=${stage}` };
        }
    });
} finally {
    await browser.close();
}

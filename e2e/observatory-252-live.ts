/** Live Observatory Quest harness (#252): --stage N --until N --minutes N --tick ms --stocked, base :8890.
 *  Why: members-only, so the :8888 sim refuses every glass and seaweed gate; `--stage` relogs, since update_questlist only recolours the journal entry at login.
 *  Why: stats are 70 across the board rather than max, the only fight is the level-42 goblin guard on the keep gate, and the bank holds coins and food alone, so the planks, the ore, the seaweed, the sand and the mould are all sourced in the world. */

//   HEADED=1 bun e2e/observatory-252-live.ts --stage 0 --until 7 --minutes 120 --tick 200
//   HEADED=1 bun e2e/observatory-252-live.ts --stage 0 --until 2 --minutes 45 --tick 200
//   HEADED=1 bun e2e/observatory-252-live.ts --stage 4 --until 6 --minutes 30 --tick 200 --stocked
//   HEADED=1 bun e2e/observatory-252-live.ts --stage 6 --until 7 --minutes 20 --tick 200
import { parseQuestArgs, type QuestArgs } from './lib/questArgs.js';
import { openQuestPage, setQuestStats, startQuest, teleportToQuestStart } from './lib/questHarness.js';
import { watchQuest } from './lib/questWatch.js';
import { deployIsolatedClient, fail, launchBrowser } from './lib/harness.js';
import {
    cheatQuiet,
    clearChatDialogs,
    getServerVarQuiet,
    relog,
    seedItemsToBank,
    type BankSeedItem
} from './tutorial/harness.js';

interface Args extends QuestArgs {
    food: string;
    stats: number;
    /** Bank the planks, bar and glass an established account would already own. */
    stocked: boolean;
}

const args = parseQuestArgs<Args>(process.argv.slice(2), {
    base: process.env.BASE ?? 'http://localhost:8890',
    user: `ob${Date.now().toString(36).slice(-7)}`,
    stage: 0,
    until: 7,
    minutes: 120,
    tickMs: 300,
    food: 'Lobster',
    stats: 70,
    stocked: false,
    deploy: true
}, {
    switches: { '--stocked': { stocked: true } }
});

const QUEST = 'Observatory Quest';
const ARDOUGNE_BANK = { x: 2655, z: 3283, level: 0 };

/** Coins and food only by default, every other item has a source in the world, and banking one hides whether the bot can find it. */
function bankSeed(): BankSeedItem[] {
    const seed: BankSeedItem[] = [
        { debugName: 'coins', displayName: 'Coins', qty: 2_000_000 },
        { debugName: args.food.toLowerCase().replace(/ /g, '_'), displayName: args.food, qty: 40 }
    ];
    // Why: planks, a bronze bar and molten glass are ordinary bank clutter on an established account, the common case a from-scratch run never exercises.
    if (args.stocked) {
        seed.push(
            { debugName: 'woodplank', displayName: 'Plank', qty: 3 },
            { debugName: 'bronze_bar', displayName: 'Bronze bar', qty: 1 },
            { debugName: 'molten_glass', displayName: 'Molten glass', qty: 1 }
        );
    }
    return seed;
}

// Why: `setstat` is a built-in cheat branch with no level-up cascade, so it leaves the player undelayed where `~maxme` does not.
if (args.stage < 0 || args.stage > 6) {
    fail('--stage is the %itgronigen value and runs 0 to 6');
}

// Why: this run gets its own copy of the client, so a neighbouring harness deploying mid-boot cannot decide which branch this one exercises.
const client = args.deploy ? deployIsolatedClient(args.user) : null;
const clientPage = client?.page ?? '/bot.html';
// Why: a PASS leaves through `process.exit`, which skips `finally`, so the sweep hangs off the exit itself.
process.on('exit', () => client?.cleanup());

const browser = await launchBrowser({ swiftshader: true });
try {
    const { page, t0 } = await openQuestPage(browser, args, { clientPage, registration: { id: 'itgronigen', name: QUEST } });

    const seed = bankSeed();
    console.log(`seeding ${seed.length} item type(s) into the Ardougne East bank`);
    await seedItemsToBank(page, seed, ARDOUGNE_BANK);

    await setQuestStats(page, args.stats);
    console.log(`stats: ${args.stats} across the board`);

    if (args.stage > 0) {
        await cheatQuiet(page, `setvar itgronigen ${args.stage}`);
        const set = await getServerVarQuiet(page, 'itgronigen');
        console.log(`itgronigen=${set}`);
        if (set !== args.stage) {
            fail(`setvar itgronigen ${args.stage} did not take (read back ${set})`);
        }
        await relog(page, args.user);
        await clearChatDialogs(page, 'post-relog dialog(s)');
    }

    await teleportToQuestStart(page, ARDOUGNE_BANK);
    console.log(`start tile → ${ARDOUGNE_BANK.x},${ARDOUGNE_BANK.z},${ARDOUGNE_BANK.level}`);

    await startQuest(page, 'itgronigen', args.food);
    console.log(`started AIOQuester — watching for itgronigen >= ${args.until}`);

    await watchQuest(page, args, t0, {
        quest: QUEST,
        counter: 'itgronigen',
        complete: 7,
        initial: args.stage,
        timeout: reached => `timed out after ${args.minutes}min at itgronigen=${reached}, wanted ${args.until}`
    });
} finally {
    await browser.close();
}

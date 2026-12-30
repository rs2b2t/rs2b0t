/** Live Plague City harness (#243): --stage N --until N --minutes N, base :8890.
 *  Why: `--stage` relogs since update_questlist only recolours the journal at login; the bank holds coins and food alone so the spade, buckets, berries, rope, picture and cure ingredients are sourced in the world; the quest is members-only. */

//   HEADED=1 bun e2e/plague-city-243-live.ts --stage 0 --until 29 --minutes 120
//   HEADED=1 bun e2e/plague-city-243-live.ts --stage 10 --until 23 --minutes 40
import { parseQuestArgs } from './lib/questArgs.js';
import { openQuestPage, startQuest, teleportToQuestStart, questSupplies } from './lib/questHarness.js';
import { watchQuest } from './lib/questWatch.js';
import { deploySharedBundles, fail, launchBrowser } from './lib/harness.js';
import {
    cheatQuiet,
    clearChatDialogs,
    getServerVarQuiet,
    maxmeAndClearDialogs,
    relog,
    seedItemsToBank
} from './tutorial/harness.js';

const args = parseQuestArgs(process.argv.slice(2), {
    base: process.env.BASE ?? 'http://localhost:8890',
    user: `pc${Date.now().toString(36).slice(-7)}`,
    stage: 0,
    until: 29,
    minutes: 120,
    tickMs: 300,
    food: 'Lobster',
    deploy: true
});

const QUEST = 'Plague City';
const ARDOUGNE_BANK = { x: 2616, z: 3332, level: 0 };
const GARDEN = { x: 2566, z: 3330, level: 0 };

/**
 * Coins and food only. Every other item has a source in the world or a shop,
 * and banking one hides whether the bot can find it.
 */
const BANK_SEED = questSupplies(20);

/** Stage 9 leaves the bot in the sewer; every other stage starts at the Ardougne bank. */
const STAGE_START: Record<number, { x: number; z: number; level: number }> = {
    9: { x: 2562, z: 9737, level: 0 }
};

// Why: a stage seeds only what that stage produced, the spade, buckets, rope and
// cure ingredients are tools, and handing one over hides whether the bot can find it.
const HANDED_OVER: Record<number, string[]> = {
    20: ['turnip_book'],
    27: ['warrant']
};

function stageItems(stage: number): string[] {
    return [...(stage >= 2 ? ['gasmask'] : []), ...(HANDED_OVER[stage] ?? [])];
}

if (args.deploy) {
    deploySharedBundles(args.base);
}

const browser = await launchBrowser({ swiftshader: true });
try {
    const { page, t0 } = await openQuestPage(browser, args);

    await maxmeAndClearDialogs(page);
    console.log('stats: maxed');

    console.log(`seeding ${BANK_SEED.length} item type(s) into the Ardougne bank`);
    await seedItemsToBank(page, BANK_SEED, ARDOUGNE_BANK);

    if (args.stage > 0) {
        await cheatQuiet(page, `setvar elenaquest ${args.stage}`);
        const set = await getServerVarQuiet(page, 'elenaquest');
        console.log(`elenaquest=${set}`);
        if (set !== args.stage) {
            fail(`setvar elenaquest ${args.stage} did not take (read back ${set})`);
        }
        await relog(page, args.user);
        await clearChatDialogs(page, 'post-relog dialog(s)');
        for (const item of stageItems(args.stage)) {
            await cheatQuiet(page, `give ${item} 1`);
            console.log(`  gave ${item}`);
        }
    }

    const start = STAGE_START[args.stage] ?? (args.stage >= 3 && args.stage <= 8 ? GARDEN : ARDOUGNE_BANK);
    await teleportToQuestStart(page, start);
    console.log(`start tile → ${start.x},${start.z},${start.level}`);

    await startQuest(page, 'elena', args.food);
    console.log(`started AIOQuester — watching for elenaquest >= ${args.until}`);

    await watchQuest(page, args, t0, {
        quest: QUEST,
        counter: 'elenaquest',
        complete: 29,
        queue: () => `the deployed bundle has no ${QUEST} — another worktree deployed over it; rerun this harness`
    });
} finally {
    await browser.close();
}

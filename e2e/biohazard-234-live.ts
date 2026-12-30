/** Live Biohazard harness (#234), using the members world at :8890. */
// Why: stage jumps need a relog to refresh the journal; quest items stay unseeded to test acquisition.

//   HEADED=1 bun e2e/biohazard-234-live.ts --stage 0 --until 16 --minutes 90 --tick 100
//   HEADED=1 bun e2e/biohazard-234-live.ts --stage 5 --until 7 --minutes 25 --tick 100
import { parseQuestArgs } from './lib/questArgs.js';
import { openQuestPage, printQuestLogs, questSnapshot, startQuest, teleportToQuestStart, questSupplies } from './lib/questHarness.js';
import { questQueue } from './lib/questWatch.js';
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
    user: `bh${Date.now().toString(36).slice(-7)}`,
    stage: 0,
    until: 16,
    minutes: 150,
    tickMs: 300,
    level: 70,
    food: 'Lobster',
    deploy: true
}, {
    values: { '--level': value => ({ level: Number(value) }) }
});

const QUEST = 'Biohazard';
const PLAGUE_CITY_COMPLETE = 29;
const BIOHAZARD_COMPLETE = 16;

const ARDOUGNE_BANK = { x: 2616, z: 3332, level: 0 };
const WEST_ARDOUGNE = { x: 2529, z: 3304, level: 0 };
const RIMMINGTON = { x: 2934, z: 3211, level: 0 };

/**
 * Coins and food only. Everything else this quest carries has a source in the
 * world, and banking one hides whether the bot can find it.
 */
const BANK_SEED = questSupplies(20);

const SKILLS = [
    'attack', 'defence', 'strength', 'hitpoints', 'ranged', 'prayer', 'magic',
    'cooking', 'woodcutting', 'fletching', 'fishing', 'firemaking', 'crafting',
    'smithing', 'mining', 'herblore', 'agility', 'thieving', 'runecraft'
];

/** Stages 5 to 7 are lived on the far side of the wall; 12 starts at the chemist. */
const STAGE_START: Record<number, { x: number; z: number; level: number }> = {
    5: WEST_ARDOUGNE,
    6: WEST_ARDOUGNE,
    7: WEST_ARDOUGNE,
    12: RIMMINGTON
};

// Why: a stage is seeded with what that stage produced and never with its tools, a seeded gown or
// bag of bird feed hides whether the bot can find one, and the cupboards check the bank.
const HANDED_OVER: Record<number, string[]> = {
    7: ['distillator'],
    10: ['ethenea', 'liquid_honey', 'sulphuric_broline', 'plaguesample'],
    12: ['ethenea', 'liquid_honey', 'sulphuric_broline', 'plaguesample', 'touch_paper']
};

// Why: `public/bot` is shared by every worktree, and a concurrent deploy landing in the boot window
// replaces navworker.js as well as botclient.js, the client still prints this quest's queue while
// routing on somebody else's transport graph, which reads as a bug in this quest's own new edge.
// Why: an isolated copy removes that race rather than detecting it.
const client = args.deploy ? deployIsolatedClient(args.user) : null;
const clientPage = client?.page ?? '/bot.html';

process.on('exit', () => client?.cleanup());

const browser = await launchBrowser({ swiftshader: true });
try {
    const { page, t0 } = await openQuestPage(browser, args, { clientPage, logClient: true });

    // Why: `setstat` is a built-in branch with no level-up cascade, so it leaves the player
    // undelayed, unlike `~maxme`, which swallows the next typed command.
    for (const skill of SKILLS) {
        await cheatQuiet(page, `setstat ${skill} ${args.level}`, 120);
    }
    console.log(`stats: ${args.level} across ${SKILLS.length} skills`);

    console.log(`seeding ${BANK_SEED.length} item type(s) into the Ardougne bank`);
    await seedItemsToBank(page, BANK_SEED, ARDOUGNE_BANK);

    await cheatQuiet(page, `setvar elenaquest ${PLAGUE_CITY_COMPLETE}`);
    if (args.stage > 0) {
        await cheatQuiet(page, `setvar biohazard ${args.stage}`);
    }
    await relog(page, args.user);
    await clearChatDialogs(page, 'post-relog dialog(s)');

    const plague = await getServerVarQuiet(page, 'elenaquest');
    if (plague !== PLAGUE_CITY_COMPLETE) {
        fail(`setvar elenaquest ${PLAGUE_CITY_COMPLETE} did not take (read back ${plague})`);
    }
    const set = (await getServerVarQuiet(page, 'biohazard')) ?? 0;
    console.log(`elenaquest=${plague} biohazard=${set}`);
    if (set !== args.stage) {
        fail(`setvar biohazard ${args.stage} did not take (read back ${set})`);
    }
    for (const item of HANDED_OVER[args.stage] ?? []) {
        await cheatQuiet(page, `give ${item} 1`);
        console.log(`  gave ${item}`);
    }

    const start = STAGE_START[args.stage] ?? ARDOUGNE_BANK;
    await teleportToQuestStart(page, start);
    console.log(`start tile → ${start.x},${start.z},${start.level}`);

    await startQuest(page, 'biohazard', args.food);
    console.log(`started AIOQuester — watching for biohazard >= ${args.until}`);

    const deadline = Date.now() + args.minutes * 60_000;
    let lastLogTime = 0;
    let reached = 0;
    const checkQueue = questQueue(QUEST, message => `the client at ${clientPage} has no ${QUEST} ('${message}') — this run's deploy did not land`);
    while (Date.now() < deadline) {
        const last = await questSnapshot(page, QUEST);
        const stage = (await getServerVarQuiet(page, 'biohazard')) ?? -1;
        reached = Math.max(reached, stage);
        const t = Math.round((Date.now() - t0) / 1000);
        console.log(
            `  t=${t}s pos=${last.pos ? `${last.pos.x},${last.pos.z},${last.pos.level}` : '?'}`
            + ` biohazard=${stage} journal=${last.status} qp=${last.qp} runner=${last.runner}`
        );
        lastLogTime = printQuestLogs(last.logs, lastLogTime);

        // Why: one engine serves every worktree, so a concurrent session's deploy silently
        // replaces this bundle and the queue line is the first place it shows.
        // Why: this runs after the log dump so the failure prints the queue it read.
        checkQueue(last.logs);

        // The journal recolour and QP award trail `%biohazard` by one tick.
        const done = args.until >= BIOHAZARD_COMPLETE ? last.status === 'complete' : stage >= args.until;
        if (done) {
            console.log(`PASS (biohazard=${stage}, journal=${last.status}, QP=${last.qp}, ${Math.round(t / 60)}min)`);
            process.exit(0);
        }
        if (last.runner === 'stopped') {
            fail(`script stopped at biohazard=${stage} (journal=${last.status})`);
        }
        await page.waitForTimeout(10_000);
    }
    fail(`biohazard reached ${reached}, wanted ${args.until}, within ${args.minutes}min`);
} finally {
    await browser.close();
}

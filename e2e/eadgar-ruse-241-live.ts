/** Live Eadgar's Ruse harness (#241), using the members world at :8890. */
// Why: stage jumps relog; only coins, food, melee gear, and ranarr are seeded.

//   HEADED=1 bun e2e/eadgar-ruse-241-live.ts --stage 0 --minutes 150
//   HEADED=1 bun e2e/eadgar-ruse-241-live.ts --stage 30 --until 50 --minutes 45   # the Ardougne parrot leg
//   HEADED=1 bun e2e/eadgar-ruse-241-live.ts --stage 90 --until 110 --at 2844,10057,1 --pack --minutes 30
//   HEADED=1 bun e2e/eadgar-ruse-241-live.ts --stage 10 --until 15 --unfreed --minutes 40  # the free-Eadgar recovery
import type { WorldTile as Tile } from '../src/bot/adapter/ClientAdapter.js';
import { parseQuestArgs, parseQuestTile, type QuestArgs } from './lib/questArgs.js';
import { openQuestPage, prepareRuneLoadout, questSnapshot, setCombatQuestStats, startQuest, teleportToQuestStart, questSupplies } from './lib/questHarness.js';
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
    skills: number;
    at: Tile | null;
    pack: boolean;
    paint: boolean;
    unfreed: boolean;
}

const args = parseQuestArgs<Args>(process.argv.slice(2), {
    base: process.env.BASE ?? 'http://localhost:8890',
    user: `eadgar${Date.now().toString(36).slice(-6)}`,
    stage: 0,
    until: 110,
    minutes: 180,
    tickMs: 300,
    skills: 70,
    at: null,
    pack: false,
    paint: false,
    unfreed: false,
    deploy: true
}, {
    switches: {
        '--pack': { pack: true },
        '--paint': { paint: true },
        '--unfreed': { unfreed: true }
    },
    values: {
        '--skills': value => ({ skills: Number(value) }),
        '--at': value => ({ at: parseQuestTile(value) })
    }
});

const QUEST = "Eadgar's Ruse";
const FALADOR_BANK: Tile = { x: 2946, z: 3369, level: 0 };

/** quest.constant: the prerequisite chain Sanfew reads before he offers the quest. */
const PREREQ = {
    /** ^death_complete */
    death_equiproom: 80,
    /** %death_map bits 0-3, Tenzing's front door reads these, not the stage varp. */
    death_map: 8,
    /** ^troll_complete */
    troll_quest: 50,
    /** ^druid_complete */
    druidquest: 4
} as const;

/**
 * Coins, food, a melee kit and one ranarr weed. Nothing else: no 2004 shop sells a ranarr,
 * and everything the quest can buy or gather is left out so the run has to do it.
 */
const BANK_SEED: BankSeedItem[] = [
    ...questSupplies(60),
    { debugName: 'ranarr_weed', displayName: 'Ranarr weed', qty: 2 },
    { debugName: 'rune_scimitar', displayName: 'Rune scimitar', qty: 1 },
    { debugName: 'rune_chainbody', displayName: 'Rune chainbody', qty: 1 },
    { debugName: 'rune_platelegs', displayName: 'Rune platelegs', qty: 1 },
    { debugName: 'rune_full_helm', displayName: 'Rune full helm', qty: 1 },
    { debugName: 'rune_kiteshield', displayName: 'Rune kiteshield', qty: 1 }
];

/** `--pack`: hand the travelling kit straight to the inventory for a fast inner-leg run. */
const PACK_SEED = [
    'give death_climbingboots 1',
    'give lobster 12',
    'give rune_scimitar 1',
    'give coins 1000'
];

// Why: this run gets its own copy of the client and its own navworker, so a neighbouring harness
// deploying into the shared `public/bot` mid-boot cannot decide which branch this one exercises,
// and this quest adds three transport edges, so a stale navworker plans Eadgar's cave as unreachable.
const client = args.deploy ? deployIsolatedClient(args.user) : null;
const clientPage = client?.page ?? '/bot.html';
// Why: a PASS leaves through `process.exit`, which skips `finally`, so the sweep hangs off the exit.
process.on('exit', () => client?.cleanup());

const browser = await launchBrowser({ swiftshader: true });
try {
    const { page, t0 } = await openQuestPage(browser, args, { clientPage, showSpeed: true });

    await setCombatQuestStats(page, args.skills);

    console.log(`seeding ${BANK_SEED.length} item type(s) into the Falador bank`);
    await seedItemsToBank(page, BANK_SEED, FALADOR_BANK);

    for (const [varp, value] of Object.entries(PREREQ)) {
        await cheatQuiet(page, `setvar ${varp} ${value}`);
    }
    // Why: Troll Stronghold completes on Godric alone, and Eadgar's cave is empty until his cell is
    // opened, `--unfreed` leaves the varbit clear so the recovery leg is what gets exercised.
    if (!args.unfreed) {
        await cheatQuiet(page, 'setvar troll_freed_eadgar 1');
    }
    if (args.stage > 0) {
        await cheatQuiet(page, `setvar eadgar_quest ${args.stage}`);
    }
    for (const [varp, value] of Object.entries(PREREQ)) {
        const read = await getServerVarQuiet(page, varp);
        if (read !== value) {
            fail(`setvar ${varp} ${value} did not take (read back ${read})`);
        }
    }
    if (args.stage > 0) {
        const set = await getServerVarQuiet(page, 'eadgar_quest');
        if (set !== args.stage) {
            fail(`setvar eadgar_quest ${args.stage} did not take (read back ${set})`);
        }
    }
    // The journal colour is only recomputed at login, and the module reads the tab, not the varp.
    await relog(page, args.user);
    await clearChatDialogs(page, 'post-relog dialog(s)');
    console.log(`prereqs set${args.unfreed ? ' (Mad Eadgar left in his cell)' : ''}; eadgar_quest=${args.stage}`);

    if (args.pack) {
        for (const cmd of PACK_SEED) {
            await cheatQuiet(page, cmd);
        }
        console.log(`packed: ${PACK_SEED.join(', ')}`);
    }

    const start = args.at ?? FALADOR_BANK;
    await teleportToQuestStart(page, start);
    console.log(`start tile → ${start.x},${start.z},${start.level}`);

    await prepareRuneLoadout(page, 12, args.paint);

    await startQuest(page, 'eadgar');

    // Why: `public/bot` is shared across sessions, so another deploy can land inside this page's
    // boot window and the run then silently exercises a bundle that has never heard of this quest.
    // Why: the queue line is the cheapest proof of which bundle booted, an unknown id falls back
    // to every quest, so a queue naming anything else is a lost race, not a bad setting.
    let queueLine = '';
    for (let i = 0; i < 20 && !queueLine; i++) {
        await page.waitForTimeout(1000);
        queueLine = (await questSnapshot(page, QUEST)).logs.find(l => l.msg.includes('AIOQuester — queue:'))?.msg ?? '';
    }
    if (!queueLine.includes(QUEST)) {
        fail(`the loaded bundle does not know ${QUEST} — another session's deploy won the race. Queue: ${queueLine || '(none)'}`);
    }
    console.log(`started AIOQuester — watching for eadgar_quest >= ${args.until}`);

    await watchQuest(page, args, t0, {
        quest: QUEST,
        counter: 'eadgar_quest',
        complete: 110,
        initial: args.stage,
        timestamps: true,
        async read() {
            const stage = (await getServerVarQuiet(page, 'eadgar_quest')) ?? -1;
            return { stage, progress: `eadgar=${stage}` };
        }
    });
} finally {
    await browser.close();
}

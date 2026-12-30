/** Live Troll Stronghold harness (#264), using the content world at :8890. */
// Why: stage jumps relog; climbing boots stay unseeded to cover the 12gp Tenzing purchase.

//   HEADED=1 bun e2e/trollstronghold-264-live.ts --stage 0 --minutes 90
//   HEADED=1 bun e2e/trollstronghold-264-live.ts --stage 0 --paint    # draw the route
//   HEADED=1 bun e2e/trollstronghold-264-live.ts --stage 20 --until 30 --minutes 45
//   HEADED=1 bun e2e/trollstronghold-264-live.ts --stage 30 --at 2852,10105,0 --pack --minutes 25
import type { WorldTile as Tile } from '../src/bot/adapter/ClientAdapter.js';
import { parseQuestArgs, parseQuestTile, type QuestArgs } from './lib/questArgs.js';
import { openQuestPage, prepareRuneLoadout, setCombatQuestStats, startQuest, teleportToQuestStart, questSupplies } from './lib/questHarness.js';
import { watchQuest } from './lib/questWatch.js';

import { deploySharedBundles, fail, launchBrowser } from './lib/harness.js';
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
    food: string;
    at: Tile | null;
    pack: boolean;
    paint: boolean;
    lowPrayer: boolean;
}

const args = parseQuestArgs<Args>(process.argv.slice(2), {
    base: process.env.BASE ?? 'http://localhost:8890',
    user: `troll${Date.now().toString(36).slice(-6)}`,
    stage: 0,
    until: 50,
    minutes: 120,
    tickMs: 300,
    skills: 70,
    food: 'Lobster',
    at: null,
    pack: false,
    paint: false,
    lowPrayer: false,
    deploy: true
}, {
    switches: {
        '--pack': { pack: true },
        '--paint': { paint: true },
        '--lowprayer': { lowPrayer: true }
    },
    values: {
        '--skills': value => ({ skills: Number(value) }),
        '--at': value => ({ at: parseQuestTile(value) })
    }
});

const QUEST = 'Troll Stronghold';
const FALADOR_BANK: Tile = { x: 2946, z: 3369, level: 0 };
/** quest.constant ^death_complete, Troll Stronghold's only quest prerequisite. */
const DEATH_PLATEAU_COMPLETE = 80;
/** %death_map bits 0-3 (^death_scouted_area), which completing Death Plateau leaves set.
 *  Why: Tenzing's front door reads these rather than the stage varp, with the stage complete and the map bits clear, `death_sherpa_door` only ever knocks and the boots are unreachable. */
const DEATH_PLATEAU_MAP = 8;

/**
 * Coins, food and a melee kit. Climbing boots stay out: the bot has to buy them
 * from Tenzing, and seeding a pair would hide whether it can.
 */
const BANK_SEED: BankSeedItem[] = [
    ...questSupplies(60),
    { debugName: 'rune_scimitar', displayName: 'Rune scimitar', qty: 1 },
    { debugName: 'rune_chainbody', displayName: 'Rune chainbody', qty: 1 },
    { debugName: '4doseprayerrestore', displayName: 'Prayer potion(4)', qty: 4 },
    { debugName: 'rune_platelegs', displayName: 'Rune platelegs', qty: 1 },
    { debugName: 'rune_full_helm', displayName: 'Rune full helm', qty: 1 },
    { debugName: 'rune_kiteshield', displayName: 'Rune kiteshield', qty: 1 }
];

/** `--pack`: hand the loadout straight to the inventory for a fast inner-leg run. */
const PACK_SEED = [
    'give death_climbingboots 1',
    'give lobster 16',
    'give rune_scimitar 1',
    'give coins 500'
];

if (args.deploy) {
    deploySharedBundles(args.base, { navworkerMap: false });
}

const browser = await launchBrowser({ swiftshader: true });
try {
    const { page, t0 } = await openQuestPage(browser, args, { showSpeed: true });

    await setCombatQuestStats(page, args.skills);

    console.log(`seeding ${BANK_SEED.length} item type(s) into the Falador bank`);
    await seedItemsToBank(page, BANK_SEED, FALADOR_BANK);

    await cheatQuiet(page, `setvar death_equiproom ${DEATH_PLATEAU_COMPLETE}`);
    await cheatQuiet(page, `setvar death_map ${DEATH_PLATEAU_MAP}`);
    if (args.stage > 0) {
        await cheatQuiet(page, `setvar troll_quest ${args.stage}`);
    }
    const death = await getServerVarQuiet(page, 'death_equiproom');
    if (death !== DEATH_PLATEAU_COMPLETE) {
        fail(`setvar death_equiproom did not take (read back ${death})`);
    }
    const map = await getServerVarQuiet(page, 'death_map');
    if (map !== DEATH_PLATEAU_MAP) {
        fail(`setvar death_map did not take (read back ${map})`);
    }
    if (args.stage > 0) {
        const set = await getServerVarQuiet(page, 'troll_quest');
        if (set !== args.stage) {
            fail(`setvar troll_quest ${args.stage} did not take (read back ${set})`);
        }
    }
    // The journal colour is only recomputed at login, and the module reads the
    // tab rather than the varp.
    await relog(page, args.user);
    await clearChatDialogs(page, 'post-relog dialog(s)');
    console.log(`death_equiproom=${death} death_map=${map} troll_quest=${args.stage}`);

    if (args.pack) {
        for (const cmd of PACK_SEED) {
            await cheatQuiet(page, cmd);
        }
        console.log(`packed: ${PACK_SEED.join(', ')}`);
    }

    if (args.lowPrayer) {
        // Empties the prayer bar so the sip path is exercised rather than
        // skipped, a 70-prayer character never dips under half in one fight.
        await cheatQuiet(page, '~1pray');
        console.log('prayer drained to 1 (--lowprayer)');
    }

    const start = args.at ?? FALADOR_BANK;
    await teleportToQuestStart(page, start);
    console.log(`start tile → ${start.x},${start.z},${start.level}`);

    await prepareRuneLoadout(page, 16, args.paint);

    await startQuest(page, 'troll');
    console.log(`started AIOQuester — watching for troll_quest >= ${args.until}`);

    await watchQuest(page, args, t0, {
        quest: QUEST,
        counter: 'troll_quest',
        complete: 50,
        initial: args.stage,
        timestamps: true,
        async read() {
            const stage = (await getServerVarQuiet(page, 'troll_quest')) ?? -1;
            return { stage, progress: `troll=${stage}` };
        }
    });
} finally {
    await browser.close();
}

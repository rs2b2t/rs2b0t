/** Live Dwarf Cannon harness (#254), using the members world at :8890. */
// `%mcannonmulti` bits 5-10 track railings and 0-3 track cannon parts.
// Why: stage jumps relog; only coins, food, and melee gear are seeded.

//   HEADED=1 bun e2e/dwarf-cannon-254-live.ts --stage 0 --minutes 90
//   HEADED=1 bun e2e/dwarf-cannon-254-live.ts --stage 1 --multi 0 --until 2 --minutes 25
//   HEADED=1 bun e2e/dwarf-cannon-254-live.ts --stage 4 --multi 2016 --at 2620,9797,0 --until 11 --minutes 40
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
    multi: number;
    skills: number;
    at: Tile | null;
    paint: boolean;
}

const args = parseQuestArgs<Args>(process.argv.slice(2), {
    base: process.env.BASE ?? 'http://localhost:8890',
    user: `mcan${Date.now().toString(36).slice(-6)}`,
    stage: 0,
    until: 11,
    multi: -1,
    minutes: 120,
    tickMs: 300,
    skills: 99,
    at: null,
    paint: false,
    deploy: true
}, {
    switches: { '--paint': { paint: true } },
    values: {
        '--multi': value => ({ multi: Number(value) }),
        '--skills': value => ({ skills: Number(value) }),
        '--at': value => ({ at: parseQuestTile(value) })
    }
});

const QUEST = 'Dwarf Cannon';
/** quest_mcannon.constant ^mcannon_complete. */
const MCANNON_COMPLETE = 11;
const FALADOR_WEST_BANK: Tile = { x: 2946, z: 3369, level: 0 };

/**
 * Coins, food and a melee kit. Nothing the quest hands out is seeded: the
 * railings, the toolkit, the notes and the mould all come from an NPC, and a
 * seeded copy would hide a dialogue that never fired.
 */
const BANK_SEED: BankSeedItem[] = [
    ...questSupplies(40),
    { debugName: 'rune_scimitar', displayName: 'Rune scimitar', qty: 1 },
    // Rune chainbody, never platebody: the platebody wants Dragon Slayer as well
    // as Defence 40, and the refusal is a silent false.
    { debugName: 'rune_chainbody', displayName: 'Rune chainbody', qty: 1 },
    { debugName: 'rune_platelegs', displayName: 'Rune platelegs', qty: 1 },
    { debugName: 'rune_full_helm', displayName: 'Rune full helm', qty: 1 },
    { debugName: 'rune_kiteshield', displayName: 'Rune kiteshield', qty: 1 }
];

if (args.deploy) {
    deploySharedBundles(args.base, { navworkerMap: false });
}

const browser = await launchBrowser({ swiftshader: true });
try {
    const { page, t0 } = await openQuestPage(browser, args, { showSpeed: true });

    await setCombatQuestStats(page, args.skills);

    console.log(`seeding ${BANK_SEED.length} item type(s) into the Falador bank`);
    await seedItemsToBank(page, BANK_SEED, FALADOR_WEST_BANK);

    if (args.stage > 0) {
        await cheatQuiet(page, `setvar mcannon ${args.stage}`);
    }
    if (args.multi >= 0) {
        await cheatQuiet(page, `setvar mcannonmulti ${args.multi}`);
    }
    // The journal colour is only recomputed at login, and the module reads the
    // tab rather than the varp.
    await relog(page, args.user);
    await clearChatDialogs(page, 'post-relog dialog(s)');
    if (args.stage > 0) {
        const set = await getServerVarQuiet(page, 'mcannon');
        if (set !== args.stage) {
            fail(`setvar mcannon ${args.stage} did not take (read back ${set})`);
        }
    }
    console.log(`mcannon=${args.stage} mcannonmulti=${args.multi >= 0 ? args.multi : 'untouched'}`);

    const start = args.at ?? FALADOR_WEST_BANK;
    await teleportToQuestStart(page, start);
    console.log(`start tile → ${start.x},${start.z},${start.level}`);

    await prepareRuneLoadout(page, 8, args.paint);

    await startQuest(page, 'mcannon');
    console.log(`started AIOQuester — watching for mcannon >= ${args.until}`);

    await watchQuest(page, args, t0, { quest: QUEST, counter: 'mcannon', complete: MCANNON_COMPLETE, initial: args.stage, timestamps: true });
} finally {
    await browser.close();
}

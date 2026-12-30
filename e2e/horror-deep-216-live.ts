/** Live Horror from the Deep harness (#216), using the members world at :8890. */
// Why: stage jumps seed matching bridge, key, and lamp bits before relogging.
// Only coins and food are banked so the run must source and smith its supplies.

//   HEADED=1 bun e2e/horror-deep-216-live.ts --stage 0 --until 10 --minutes 240
//   HEADED=1 bun e2e/horror-deep-216-live.ts --stage 4 --until 10 --minutes 60
//   HEADED=1 bun e2e/horror-deep-216-live.ts --stage 1 --barcrawl 0 --minutes 90
//   HEADED=1 bun e2e/horror-deep-216-live.ts --stage 1 --bits horrorbridgeleft,horrorbridgeright
//   HEADED=1 bun e2e/horror-deep-216-live.ts --stage 0 --until 10 --teleports
//   HEADED=1 bun e2e/horror-deep-216-live.ts --stage 0 --until 2 --stocked --teleports
import { parseQuestArgs, type QuestArgs } from './lib/questArgs.js';
import { openQuestPage, teleportToQuestStart } from './lib/questHarness.js';
import { watchQuest } from './lib/questWatch.js';

import { deploySharedBundles, fail, launchBrowser } from './lib/harness.js';
import {
    cheatQuiet,
    clearChatDialogs,
    clearMainModal,
    getServerVarQuiet,
    maxmeAndClearDialogs,
    relog,
    seedItemsToBank,
    startScript,
    type BankSeedItem
} from './tutorial/harness.js';

interface Args extends QuestArgs {
    food: string;
    /** -1 leaves `%barcrawl` alone; 0/1/2 seeds it. */
    barcrawl: number;
    /** Hand the bot the dungeon load instead of making it shop for it. */
    seedKit: boolean;
    /** Extra `deephorror` varbits to seed, on top of the stage's own. */
    bits: string[];
    /** Turn Global `navTeleports` on and bank the law runes the hops need. */
    teleports: boolean;
    /** Bank the bridge kit, as an established account would already have it. */
    stocked: boolean;
}

const args = parseQuestArgs<Args>(process.argv.slice(2), {
    base: process.env.BASE ?? 'http://localhost:8890',
    user: `hd${Date.now().toString(36).slice(-7)}`,
    stage: 0,
    until: 10,
    minutes: 240,
    tickMs: 300,
    food: 'Shark',
    barcrawl: -1,
    seedKit: false,
    bits: [],
    teleports: false,
    stocked: false,
    deploy: true
}, {
    switches: {
        '--seedkit': { seedKit: true },
        '--teleports': { teleports: true },
        '--stocked': { stocked: true }
    },
    values: {
        '--barcrawl': value => ({ barcrawl: Number(value) }),
        '--bits': value => ({ bits: value.split(',').filter(Boolean) })
    }
});

const QUEST = 'Horror from the Deep';
const CAMELOT_BANK = { x: 2725, z: 3491, level: 0 };
const VARROCK_EAST_BANK = { x: 3253, z: 3420, level: 0 };

/** Coins and food only, everything else has a source in the world, and banking one would hide whether the bot can find it.
 *  Why: the food follows `--food`, or the quest withdraws a name the bank has never heard of. */
function bankSeed(): BankSeedItem[] {
    const seed: BankSeedItem[] = [
        { debugName: 'coins', displayName: 'Coins', qty: 2_000_000 },
        { debugName: args.food.toLowerCase().replace(/ /g, '_'), displayName: args.food, qty: 60 },
        // Why: nothing in the game sells a rune scimitar, so without it the melee form of the mother is prayed through and the branch never runs.
        { debugName: 'rune_scimitar', displayName: 'Rune scimitar', qty: 1 }
    ];
    // Why: law is the one rune the module will not shop for, only the Magic Guild and the Mage Arena stock it, so `--teleports` has to bank it or the toggle changes nothing.
    if (args.teleports) {
        seed.push({ debugName: 'lawrune', displayName: 'Law rune', qty: 500 });
    }
    // Why: an account that has owned a hammer and a pile of nails for years is the common case a from-scratch run never exercises, and every bridge-kit step reads the bank first.
    if (args.stocked) {
        seed.push(
            { debugName: 'hammer', displayName: 'Hammer', qty: 1 },
            { debugName: 'nails', displayName: 'Nails', qty: 50 },
            { debugName: 'woodplank', displayName: 'Plank', qty: 10 }
        );
    }
    return seed;
}

/** Debug shortcut for `--seedkit`: engine debugnames and counts. */
const DUNGEON_SEED: readonly [string, number][] = [
    ['tinderbox', 1], ['swamp_tar', 1], ['molten_glass', 1],
    ['bronze_dagger', 1], ['bronze_arrow', 5], ['rune_scimitar', 1],
    ['airrune', 300], ['waterrune', 200], ['earthrune', 200],
    ['firerune', 250], ['deathrune', 150], ['chaosrune', 150]
];

/** `deephorror` sub-bits that must be true at each stage, by varbit debugname.
 *  Why: `~update_questlist` and every branch in quest_horror.rs2 read these, not the stage alone. */
const STAGE_BITS: Record<number, string[]> = {
    0: [],
    1: [],
    2: ['horrorbridgeleft', 'horrorbridgeright', 'horroragilitykey', 'horrorlighthouseentrance'],
    4: ['horrorbridgeleft', 'horrorbridgeright', 'horroragilitykey', 'horrorlighthouseentrance',
        'horrortar', 'horrorglass', 'horrorlight'],
    5: ['horrorbridgeleft', 'horrorbridgeright', 'horroragilitykey', 'horrorlighthouseentrance',
        'horrortar', 'horrorglass', 'horrorlight',
        'horrorfire', 'horrorwater', 'horrorearth', 'horrorair', 'horrorsword', 'horrorarrow']
};

/** Where each stage's first action is, so the walk under test is the short one. */
const STAGE_START: Record<number, { x: number; z: number; level: number }> = {
    0: CAMELOT_BANK,
    1: VARROCK_EAST_BANK,          // the hammer, the nails and the Varrock shops
    2: { x: 2508, z: 3634, level: 0 },   // beside Larrissa on the causeway
    4: { x: 2508, z: 3634, level: 0 },
    5: { x: 2508, z: 3634, level: 0 }
};

if (args.deploy) {
    deploySharedBundles(args.base);
}

const browser = await launchBrowser({ swiftshader: true });
try {
    const { page, t0 } = await openQuestPage(browser, args);

    if (args.teleports) {
        await page.evaluate(() => sessionStorage.setItem('rs2b0t:set:Global:navTeleports', 'true'));
        console.log('nav teleports: on');
    }

    await maxmeAndClearDialogs(page);

    const seed = bankSeed();
    console.log(`seeding ${seed.length} item type(s) into the Camelot bank`);
    await seedItemsToBank(page, seed, CAMELOT_BANK);

    if (args.barcrawl >= 0) {
        await cheatQuiet(page, `setvar barcrawl ${args.barcrawl}`);
        console.log(`barcrawl=${await getServerVarQuiet(page, 'barcrawl')}`);
    }

    if (args.seedKit) {
        // Why: --seedkit hands the bot the dungeon load so a run can iterate on the wall and the fight without the twenty-minute Varrock round trip; a "the quest works" run leaves it off and exercises the sourcing.
        console.log('seeding the dungeon load into the pack (--seedkit)');
        for (const [name, qty] of DUNGEON_SEED) {
            await cheatQuiet(page, `give ${name} ${qty}`);
        }
    }

    if (args.stage > 0) {
        for (const bit of [...(STAGE_BITS[args.stage] ?? []), ...args.bits]) {
            await cheatQuiet(page, `setvar ${bit} 1`);
        }
        await cheatQuiet(page, `setvar horrorquest ${args.stage}`);
        const set = await getServerVarQuiet(page, 'horrorquest');
        console.log(`horrorquest=${set}, bits=[${[...(STAGE_BITS[args.stage] ?? []), ...args.bits].join(', ')}]`);
        if (set !== args.stage) {
            fail(`setvar horrorquest ${args.stage} did not take (read back ${set})`);
        }
        await relog(page, args.user);
        await clearChatDialogs(page, 'post-relog dialog(s)');
    }

    const start = STAGE_START[args.stage] ?? CAMELOT_BANK;
    await teleportToQuestStart(page, start);
    console.log(`start tile → ${start.x},${start.z},${start.level}`);

    await page.evaluate(() => sessionStorage.setItem('rs2b0t:set:AIOQuester:quests', 'horror'));
    await page.evaluate(f => sessionStorage.setItem('rs2b0t:set:AIOQuester:food', f), args.food);
    // A scroll left in the main slot silently refuses every talk the quest
    // issues, and the run reads as a broken decide() instead.
    await clearMainModal(page);
    await startScript(page, 'AIOQuester');
    console.log(`started AIOQuester — watching for horrorquest >= ${args.until}`);

    await watchQuest(page, args, t0, { quest: QUEST, counter: 'horrorquest', complete: 10, modal: true });
} finally {
    await browser.close();
}

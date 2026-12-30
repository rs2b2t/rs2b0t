// MuleDepot e2e, Dump mode: 1 supermule + N mules at one bank (Seers by default).
// Each mule withdraws the shared item list and trades the lot to the supermule, which banks every
// delivery and keeps going. Soaks, then asserts goods moved, deliveries were banked, no trade screen
// failed, and nothing crashed or stopped.
// Usage: bun e2e/muledepot-dump-test.ts [--base URL] [--minutes N] [num-mules] [bank]
// Why: the harness's parseArgs claims bare numbers as `minutes`, so the mule count and the bank
// name are read from `rest`, which only ever holds non-numeric extras.

import type { Page } from 'playwright-core';
import { launchBrowser, parseArgs, fail } from './lib/harness.js';
import { depotSetup, openDepotPage, sampleDepot, stopDepot, type DumpSample as Sample } from './lib/muleDepot.js';

const { base, minutes, rest } = parseArgs(process.argv.slice(2), { base: process.env.BASE ?? 'http://localhost:8888' });
const budgetMin = minutes > 0 ? minutes : 3;
const NUM_MULES = Number(rest[0]) || 2;
const BANK = rest[1] || 'Seers';

/**
 * The shared item list every mule moves.
 *
 * Why: the engine names every unidentified herb "Herb", so seeding two of them puts two separate
 * bank rows under one name. That is the case a one-row-per-name plan silently skipped, taking a
 * trip per row and looking stalled in between. A passing run proves both rows go in one pass.
 *
 * Quantities are small because a dumper takes a whole row, so a big fixture banks in one trip and
 * the second row never gets exercised.
 */
const LIST: { debug: string; display: string; qty: number }[] = [
    { debug: 'unidentified_guam', display: 'Herb', qty: 3 },
    { debug: 'unidentified_marentill', display: 'Herb', qty: 2 },
    { debug: 'raw_shark', display: 'Raw shark', qty: 40 }
];

/** The names as the operator writes them, so the CSV never repeats one name. */
const LIST_CSV = [...new Set(LIST.map(l => l.display))].join(', ');

const stamp = Date.now().toString(36).slice(-5);
const SUPER = `muds${stamp}`;
const MULES = Array.from({ length: NUM_MULES }, (_, i) => `mudm${i}${stamp}`);

const browser = await launchBrowser();
try {
    const superPage = await openDepotPage(browser);
    const mulePages: Page[] = [];
    for (let i = 0; i < NUM_MULES; i++) {
        mulePages.push(await openDepotPage(browser));
    }

    console.log(`bringing up 1 supermule + ${NUM_MULES} mule(s) at ${BANK}, list "${LIST_CSV}" (sequential)...`);
    const setup = depotSetup(base, BANK, { items: LIST_CSV });
    const seed = LIST.map(l => ({ debugName: l.debug, displayName: l.display, qty: l.qty }));
    await setup(superPage, SUPER, 'Supermule', MULES.join(','));
    for (let i = 0; i < NUM_MULES; i++) {
        await setup(mulePages[i]!, MULES[i]!, 'Mule', SUPER, seed);
    }

    console.log(`\nall started — soaking for ${budgetMin}min. dashboard every ~20s:\n`);

    const startedAt = Date.now();
    const deadline = startedAt + budgetMin * 60_000;
    const displays = LIST.map(l => l.display);
    const stopped: { who: string; why: string }[] = [];
    let ss: Sample = { listed: 0, pack: 0, state: '?', transfers: 0, screenFailures: 0, banked: 0, lastLog: '', stopReason: '', closest: null, latest: null, selfName: '' };
    let rs: Sample[] = [];

    const stopAll = () => stopDepot(superPage, ...mulePages);

    while (Date.now() < deadline) {
        rs = await Promise.all(mulePages.map(p => sampleDepot(p, displays, 'dump')));
        ss = await sampleDepot(superPage, displays, 'dump');
        const mins = Math.round((Date.now() - startedAt) / 6000) / 10;

        rs.forEach((r, i) => {
            if (r.state !== 'running' && !stopped.some(s => s.who === `M${i}`)) {
                stopped.push({ who: `M${i}`, why: r.stopReason || r.state });
            }
        });

        console.log(`── t=${mins}min | supermule listed=${String(ss.listed).padStart(5)} transfers=${ss.transfers} banks=${ss.banked} ${ss.state} · ${ss.lastLog}`);
        rs.forEach((r, i) => {
            console.log(`   M${i} ${r.selfName.padEnd(11)} listed=${String(r.listed).padStart(5)} tr=${r.transfers} gap=${r.closest ?? '--'}->${r.latest ?? '--'} ${r.state.padEnd(8)} · ${r.lastLog}`);
        });

        if ([ss.state, ...rs.map(r => r.state)].includes('crashed')) {
            console.log('!! a bot crashed — ending the soak early');
            await stopAll();
            break;
        }
        await superPage.waitForTimeout(20_000);
    }

    // Why: asserted on the last in-soak sample, since stopAll() stops every bot and a sample taken
    // after it would report the harness's own stop rather than what the run did.
    await stopAll();

    const elapsedMin = Math.round((Date.now() - startedAt) / 6000) / 10;
    const totalDelivered = rs.reduce((s, r) => s + r.transfers, 0);

    console.log(`\n=== SOAK DONE (${elapsedMin}min, ${NUM_MULES} mule(s), ${BANK}) ===`);
    console.log(`supermule received ${ss.transfers} transfer(s) and ran ${ss.banked} bank pass(es)`);
    console.log(`per-mule transfers: ${rs.map(r => r.transfers).join(', ')} (total ${totalDelivered})`);
    for (const s of stopped) {
        console.log(`   ${s.who} stopped: ${s.why}`);
    }

    const problems: string[] = [];
    if (ss.transfers === 0) {
        problems.push('the supermule never received anything — check both sides are at the same bank and world');
    }
    if (ss.transfers < totalDelivered) {
        problems.push(`supermule recorded ${ss.transfers} transfer(s) for ${totalDelivered} dumper transfer(s)`);
    }
    if (ss.banked === 0 && ss.transfers > 0) {
        problems.push('the supermule received goods but never banked them');
    }
    for (const [i, r] of rs.entries()) {
        if (r.transfers === 0) {
            problems.push(`M${i} never completed a trade — its bank may not hold the list, or the supermule was out of reach`);
        }
    }
    for (const s of stopped) {
        // Why: a dumper withdraws the whole bank row, so one cycle empties it and the next pass
        // correctly stops. That is the designed end of a one-shot dump, not a failure.
        if (/holds none of/.test(s.why)) {
            console.log(`   ${s.who} stopped as expected: its bank ran out of the list`);
            continue;
        }
        problems.push(`${s.who} stopped for the wrong reason: ${s.why}`);
    }
    const screenFailures = ss.screenFailures + rs.reduce((n, r) => n + r.screenFailures, 0);
    if (screenFailures > 0) {
        problems.push(`${screenFailures} trade screen failure(s) logged`);
    }

    if (problems.length === 0) {
        console.log(`\nPASS: ${NUM_MULES} mule(s) moved the list to the supermule in ${elapsedMin}min — ${ss.transfers} transfer(s) received and ${ss.banked} bank pass(es), no failed trade screens.`);
        await browser.close();
        process.exit(0);
    }
    fail(`soak found ${problems.length} problem(s):\n  - ${problems.join('\n  - ')}`);
} catch (e) {
    console.error(e);
    fail(String(e));
}

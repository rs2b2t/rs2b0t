// MuleDepot e2e, Supply mode: 1 supplier + N clients at one bank (Seers by default).
// The supplier withdraws the loadout one batch at a time and hands each client the whole thing, once,
// then stops. The loadout here is deliberately wider than the batch width, so the pass proves
// multi-batch delivery rather than a single lucky trade.
// Usage: bun e2e/muledepot-supply-test.ts [--base URL] [--minutes N] [num-clients] [bank]
// Why: the harness's parseArgs claims bare numbers as `minutes`, so the client count and the bank
// name are read from `rest`, which only ever holds non-numeric extras.

import type { Page } from 'playwright-core';
import { launchBrowser, parseArgs, fail } from './lib/harness.js';
import { depotSetup, openDepotPage, sampleDepot, stopDepot, tail, type SupplySample as Sample } from './lib/muleDepot.js';

const { base, minutes, rest } = parseArgs(process.argv.slice(2), { base: process.env.BASE ?? 'http://localhost:8888' });
const budgetMin = minutes > 0 ? minutes : 4;
const NUM_CLIENTS = Number(rest[0]) || 2;
const BANK = rest[1] || 'Seers';

/** Slots one trade may fill. Small on purpose, so a five-line loadout cannot fit in one batch. */
const TRADE_SLOTS = 3;

/**
 * The loadout, as `<quantity> <item name>`. All stackable, so each line really is one pack slot
 * and a line really is one trade slot, which is what the batch plan assumes.
 *
 * Why: no rune essence, because the seeder reaches the cheat channel and cert_blank_rune only
 * takes through the keyboard path, so a seeded essence is an item that never arrives.
 */
const LOADOUT: { debug: string; display: string; qty: number }[] = [
    { debug: 'cooked_meat', display: 'Cooked meat', qty: 400 },
    { debug: 'raw_shark', display: 'Raw shark', qty: 300 },
    { debug: 'trout', display: 'Trout', qty: 250 },
    { debug: 'yew_logs', display: 'Yew logs', qty: 150 },
    { debug: 'coins', display: 'Coins', qty: 4000 }
];

/** How many batches the plan above should produce, which the test asserts the run matches. */
const EXPECTED_BATCHES = Math.ceil(LOADOUT.length / TRADE_SLOTS);

const stamp = Date.now().toString(36).slice(-5);
const SUPPLIER = `musp${stamp}`;
const CLIENTS = Array.from({ length: NUM_CLIENTS }, (_, i) => `muc${i}${stamp}`);

const browser = await launchBrowser();
try {
    const supPage = await openDepotPage(browser);
    const clientPages: Page[] = [];
    for (let i = 0; i < NUM_CLIENTS; i++) {
        clientPages.push(await openDepotPage(browser));
    }

    const loadoutCsv = LOADOUT.map(l => `${l.qty} ${l.display}`).join(', ');
    console.log(`bringing up 1 supplier + ${NUM_CLIENTS} client(s) at ${BANK}`);
    console.log(`loadout "${loadoutCsv}" at ${TRADE_SLOTS} slots/trade = ${EXPECTED_BATCHES} batch(es) per client (sequential)...`);
    const setup = depotSetup(base, BANK, { loadout: loadoutCsv, tradeSlots: TRADE_SLOTS });
    const seed = LOADOUT.map(l => ({ debugName: l.debug, displayName: l.display, qty: l.qty * NUM_CLIENTS }));
    await setup(supPage, SUPPLIER, 'Supplier', CLIENTS.join(','), seed);
    for (let i = 0; i < NUM_CLIENTS; i++) {
        await setup(clientPages[i]!, CLIENTS[i]!, 'Client', SUPPLIER);
    }

    console.log(`\nall started — soaking up to ${budgetMin}min, finishing early once everyone is served:\n`);

    const startedAt = Date.now();
    const deadline = startedAt + budgetMin * 60_000;
    const displays = LOADOUT.map(l => l.display);
    const stopped: { who: string; why: string }[] = [];
    let ss: Sample = { listed: 0, pack: 0, state: '?', transfers: 0, screenFailures: 0, banked: 0, lastLog: '', stopReason: '' };
    let cs: Sample[] = [];

    const stopAll = () => stopDepot(supPage, ...clientPages);

    while (Date.now() < deadline) {
        ss = await sampleDepot(supPage, displays, 'supply');
        cs = await Promise.all(clientPages.map(p => sampleDepot(p, displays, 'supply')));
        const mins = Math.round((Date.now() - startedAt) / 6000) / 10;

        console.log(`── t=${mins}min | supplier listed=${String(ss.listed).padStart(5)} transfers=${ss.transfers} banks=${ss.banked} ${ss.state} · ${ss.lastLog}`);
        cs.forEach((r, i) => {
            console.log(`   C${i} listed=${String(r.listed).padStart(5)} received=${r.transfers} banks=${r.banked} ${r.state.padEnd(8)} · ${r.lastLog}`);
            // Why: a client has no reason to stop on its own, so one that does has given up early.
            if (r.state !== 'running' && r.state !== 'crashed' && !stopped.some(s => s.who === `C${i}`)) {
                stopped.push({ who: `C${i}`, why: r.stopReason || r.state });
            }
        });

        if ([ss.state, ...cs.map(r => r.state)].includes('crashed')) {
            console.log('!! a bot crashed — ending the run early');
            await stopAll();
            break;
        }
        // The supplier stops itself once every client has the whole loadout, which is the pass.
        if (ss.state !== 'running') {
            console.log('supplier finished — ending the run');
            break;
        }
        await supPage.waitForTimeout(20_000);
    }

    // Why: asserted on the last in-run sample, since stopAll() stops every bot and a sample taken
    // after it would report the harness's own stop rather than what the run did.
    await stopAll();

    const elapsedMin = Math.round((Date.now() - startedAt) / 6000) / 10;

    console.log(`\n=== SUPPLY DONE (${elapsedMin}min, ${NUM_CLIENTS} client(s), ${BANK}) ===`);
    console.log('supplier log tail:');
    for (const line of await tail(supPage)) {
        console.log(`   S | ${line.slice(0, 96)}`);
    }
    for (const [i, p] of clientPages.entries()) {
        console.log(`client ${i} log tail:`);
        for (const line of await tail(p, 10)) {
            console.log(`   C${i} | ${line.slice(0, 96)}`);
        }
    }
    console.log(`supplier: ${ss.transfers} transfer(s), ${ss.banked} bank pass(es), state ${ss.state}`);
    console.log(`   stop reason: ${ss.stopReason || '(none logged)'}`);
    cs.forEach((r, i) => console.log(`   C${i}: received ${r.transfers} batch(es), ${r.banked} bank pass(es), state ${r.state}`));
    for (const s of stopped) {
        console.log(`   ${s.who} stopped: ${s.why}`);
    }

    const wantBatches = EXPECTED_BATCHES * NUM_CLIENTS;
    const problems: string[] = [];
    if (ss.transfers < wantBatches) {
        problems.push(`supplier completed ${ss.transfers} transfer(s), expected ${wantBatches} (${EXPECTED_BATCHES} batch(es) x ${NUM_CLIENTS} client(s))`);
    }
    if (ss.state === 'crashed') {
        problems.push('the supplier crashed');
    }
    if (ss.state === 'running') {
        problems.push(`the supplier never finished: still serving after ${elapsedMin}min, ${ss.transfers}/${wantBatches} transfer(s)`);
    }
    for (const [i, r] of cs.entries()) {
        if (r.transfers < EXPECTED_BATCHES) {
            problems.push(`C${i} received ${r.transfers} batch(es), expected ${EXPECTED_BATCHES}`);
        }
        if (r.state === 'crashed') {
            problems.push(`C${i} crashed`);
        }
    }
    for (const s of stopped) {
        problems.push(`${s.who} stopped mid-run: ${s.why}`);
    }
    const screenFailures = ss.screenFailures + cs.reduce((n, r) => n + r.screenFailures, 0);
    if (screenFailures > 0) {
        problems.push(`${screenFailures} trade screen failure(s) logged`);
    }

    if (problems.length === 0) {
        console.log(`\nPASS: 1 supplier handed ${EXPECTED_BATCHES} batch(es) to each of ${NUM_CLIENTS} client(s) at ${BANK} in ${elapsedMin}min — ${ss.transfers} transfer(s), supplier stopped on its own, no crashes.`);
        await browser.close();
        process.exit(0);
    }
    fail(`supply run found ${problems.length} problem(s):\n  - ${problems.join('\n  - ')}`);
} catch (e) {
    console.error(e);
    fail(String(e));
}

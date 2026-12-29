/** Live proof for MarketMaker price checks, stock-gated advertising and automated market clearing.
 *  A advertises iron ore both ways, lobster buy-only and coal sell-only, answers `pc iron ore`,
 *  then with advertising off clears a cheaper seller and a higher bidder run by a second MarketMaker. */

// Usage: BASE=http://localhost:8890 BUDGET_S=600 bun e2e/marketmaker-features-live.ts
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { deployIsolatedClient, fail, launchBrowser, parseArgs, stopScript } from './lib/harness.js';
import { requireTeleport } from './lib/teleport.js';
import { cheatQuiet, clearChatDialogs, mainlandAccount, maxmeAndClearDialogs, seedItemsToBank, startScript } from './tutorial/harness.js';

const { base } = parseArgs(process.argv.slice(2), { base: process.env.BASE ?? 'http://localhost:8890' });
const SPOT = { x: 2725, z: 3491, level: 0 } as const;
const stamp = Date.now().toString(36).slice(-6);
const MAKER_A = `mfa${stamp}`;
const MAKER_B = `mfb${stamp}`;

const BOOK_A = JSON.stringify([{
    name: 'e2eA', margin: 20, maxTradeValue: 1_000_000,
    rows: [
        { id: 440, mid: 20, cap: 15_000, buying: true, selling: true },
        { id: 379, mid: 150, cap: 1_000, buying: true, selling: true },
        { id: 453, mid: 45, cap: 1_000, buying: true, selling: true },
        { id: 1515, mid: 320, cap: 2_000, buying: true, selling: true }
    ]
}]);
const BOOK_B = JSON.stringify([{
    name: 'e2eB', margin: 20, maxTradeValue: 1_000_000,
    rows: [
        { id: 440, mid: 10, buy: 10, sell: 15, cap: 1_000, buying: true, selling: true },
        { id: 1515, mid: 400, buy: 400, sell: 500, cap: 1_000, buying: true, selling: true }
    ]
}]);

type Tile = { x: number; z: number; level: number };
type ChatLine = { type: number; username: string | null; text: string };
type Api = {
    __rs2b0t: { Inventory: { count(name: string): number }; reader: { worldTile(): Tile | null; chat(n: number): ChatLine[] } };
    rs2b0t: {
        actions: { sayPublic(text: string): boolean };
        runner: { state: string; bot?: { status?: string }; ctx?: { log?: { msg: string }[] } | null };
    };
};

const t0 = Date.now();
const at = (): string => `[${Math.round((Date.now() - t0) / 1000)}s]`;

async function writeStorage(page: Page, entries: Record<string, string>): Promise<void> {
    await page.evaluate(map => {
        for (const [k, v] of Object.entries(map)) {
            sessionStorage.setItem(k, v);
            try { localStorage.setItem(k, v); } catch { /* private mode */ }
        }
    }, entries);
}

async function chat(page: Page): Promise<ChatLine[]> {
    return page.evaluate(() => (globalThis as never as Api).__rs2b0t.reader.chat(20));
}

async function waitForLine(page: Page, who: string, re: RegExp, ms: number): Promise<string | null> {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
        const hit = (await chat(page)).find(line => (line.username ?? '').replace(/^@cr\d@/, '').trim().toLowerCase() === who.toLowerCase() && re.test(line.text));
        if (hit) return hit.text;
        await page.waitForTimeout(600);
    }
    return null;
}

async function logs(page: Page): Promise<string[]> {
    return page.evaluate(() => (globalThis as never as Api).rs2b0t.runner.ctx?.log?.map(line => line.msg) ?? []);
}

async function waitForLog(page: Page, re: RegExp, ms: number): Promise<string | null> {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
        const hit = (await logs(page)).find(line => re.test(line));
        if (hit) return hit;
        await page.waitForTimeout(800);
    }
    return null;
}

async function say(page: Page, text: string): Promise<void> {
    assert(await page.evaluate(t => (globalThis as never as Api).rs2b0t.actions.sayPublic(t), text), `say '${text}'`);
    await page.waitForTimeout(1200);
}

async function askUntil(page: Page, who: string, text: string, re: RegExp, ms: number): Promise<string> {
    const deadline = Date.now() + ms;
    let last = '';
    while (Date.now() < deadline) {
        await say(page, text);
        const hit = await waitForLine(page, who, re, Math.min(20_000, Math.max(2_000, deadline - Date.now())));
        if (hit) return hit;
        last = (await logs(page)).slice(-6).join(' | ');
        await page.waitForTimeout(1500);
    }
    fail(`no reply from ${who} to '${text}' in ${Math.round(ms / 1000)}s: ${last}`);
}

async function bringUp(page: Page, name: string, clientPage: string, bank: Parameters<typeof seedItemsToBank>[1]): Promise<void> {
    await mainlandAccount(page, base, name, clientPage);
    await maxmeAndClearDialogs(page);
    await clearChatDialogs(page);
    await cheatQuiet(page, '~clearinv');
    await seedItemsToBank(page, bank, SPOT);
    await requireTeleport(page, SPOT, 6);
}

async function start(page: Page): Promise<void> {
    await startScript(page, 'MarketMaker');
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
        const state = await page.evaluate(() => (globalThis as never as Api).rs2b0t.runner.state);
        if (state === 'running') return;
        if (state === 'stopped' || state === 'finished') fail(`MarketMaker did not stay running on ${state}: ${(await logs(page)).slice(-6).join(' | ')}`);
        await page.waitForTimeout(500);
    }
    fail('MarketMaker never entered running');
}

const client = deployIsolatedClient(`mmf${stamp}`);
const browser = await launchBrowser({ swiftshader: true });
try {
    const pageA = await (await browser.newContext()).newPage();
    const pageB = await (await browser.newContext()).newPage();

    console.log(`${at()} bring up ${MAKER_A} and ${MAKER_B}`);
    await bringUp(pageA, MAKER_A, client.page, [
        { debugName: 'iron_ore', displayName: 'Iron ore', qty: 5_000 },
        { debugName: 'yew_logs', displayName: 'Yew logs', qty: 200 },
        { debugName: 'coal', displayName: 'Coal', qty: 1_000 },
        { debugName: 'coins', displayName: 'Coins', qty: 500_000 }
    ]);
    await bringUp(pageB, MAKER_B, client.page, [
        { debugName: 'iron_ore', displayName: 'Iron ore', qty: 1_000 },
        { debugName: 'coins', displayName: 'Coins', qty: 500_000 }
    ]);

    // Phase 1: advertising gates and price check, with only A running.
    await writeStorage(pageA, {
        'rs2b0t:set:PriceBooks:books': BOOK_A,
        'rs2b0t:set:MarketMaker:priceBook': 'e2eA',
        'rs2b0t:set:MarketMaker:spot': `${SPOT.x},${SPOT.z},${SPOT.level}`,
        'rs2b0t:set:MarketMaker:advertiseSeconds': '8',
        'rs2b0t:set:MarketMaker:coinFloat': '200000'
    });
    await start(pageA);
    console.log(`${at()} waiting for the stock-gated advertisement`);
    const ad = await waitForLine(pageB, MAKER_A, /^trading:/i, 120_000);
    if (ad === null) fail(`no advertisement from ${MAKER_A}: ${(await logs(pageA)).slice(-10).join(' | ')}`);
    console.log(`${at()} advert: ${ad}`);
    for (const want of ['iron ore 18-22', 'lobster 135-x', 'coal x-50', 'yew logs 288-352']) {
        assert(ad.toLowerCase().includes(want), `advert missing '${want}': ${ad}`);
    }

    const priced = await askUntil(pageB, MAKER_A, 'pc iron ore', /iron ore 18-22 stock: 5,000 stock cap: 15,000/i, 60_000);
    console.log(`${at()} price check: ${priced}`);
    await stopScript(pageA);

    // Phase 2: A advertises no prices so B never initiates; A clears B's cheaper iron ask and higher yew bid.
    await writeStorage(pageA, { 'rs2b0t:set:MarketMaker:advertiseSeconds': '0' });
    await start(pageA);
    await writeStorage(pageB, {
        'rs2b0t:set:PriceBooks:books': BOOK_B,
        'rs2b0t:set:MarketMaker:priceBook': 'e2eB',
        'rs2b0t:set:MarketMaker:spot': `${SPOT.x},${SPOT.z},${SPOT.level}`,
        'rs2b0t:set:MarketMaker:advertiseSeconds': '6',
        'rs2b0t:set:MarketMaker:coinFloat': '200000'
    });
    await start(pageB);

    const clearBuy = await waitForLog(pageA, new RegExp(`clearing market: buy .* Iron ore from ${MAKER_B} at 15`, 'i'), 120_000);
    if (clearBuy === null) fail(`A never started clearing iron from B: ${(await logs(pageA)).slice(-30).join(' | ')}\nB: ${(await logs(pageB)).slice(-30).join(' | ')}`);
    console.log(`${at()} ${clearBuy}`);
    const bought = await waitForLog(pageA, /cleared market with .*: bought 1,000 Iron ore for -15,000gp/i, 120_000);
    if (bought === null) fail(`A did not finish buying iron: ${(await logs(pageA)).slice(-30).join(' | ')}\nB: ${(await logs(pageB)).slice(-30).join(' | ')}`);
    console.log(`${at()} ${bought}`);

    const clearSell = await waitForLog(pageA, new RegExp(`clearing market: sell 200 Yew logs to ${MAKER_B} at 400`, 'i'), 120_000);
    if (clearSell === null) fail(`A never started clearing yew to B: ${(await logs(pageA)).slice(-30).join(' | ')}\nB: ${(await logs(pageB)).slice(-30).join(' | ')}`);
    console.log(`${at()} ${clearSell}`);
    const sold = await waitForLog(pageA, /cleared market with .*: sold 200 Yew logs for 80,000gp/i, 120_000);
    if (sold === null) fail(`A did not finish selling yew: ${(await logs(pageA)).slice(-30).join(' | ')}\nB: ${(await logs(pageB)).slice(-30).join(' | ')}`);
    console.log(`${at()} ${sold}`);

    const afterBuy = await askUntil(pageB, MAKER_A, 'pc iron ore', /iron ore 18-22 stock: 6,000 stock cap: 15,000/i, 60_000);
    console.log(`${at()} ${afterBuy}`);
    const afterSell = await askUntil(pageB, MAKER_A, 'pc yew logs', /yew logs 288-352 stock: 0 stock cap: 2,000/i, 60_000);
    console.log(`${at()} ${afterSell}`);

    console.log('PASS: stock-gated x advertisements, pc reply, buy at their ask and sell at their bid');
    process.exit(0);
} finally {
    await browser.close();
    client.cleanup();
}

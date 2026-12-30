import type { Browser, Page } from 'playwright-core';

import { mainlandAccount, maxmeAndClearDialogs, seedItemsToBank, startScript, teleTo, type BankSeedItem } from '../tutorial/harness.js';
import { cheatQuiet, fail, setSettings, stopScript } from './harness.js';

const SEERS = { x: 2725, z: 3491, level: 0 };

interface DepotApi {
    __rs2b0t: { Inventory: { items(): { name: string | null; count: number }[] } };
    rs2b0t: {
        client: { loginUser: string };
        runner: { state: string; ctx?: { log?: { msg: string }[] } };
    };
}

export async function openDepotPage(browser: Browser): Promise<Page> {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(120_000);
    page.setDefaultNavigationTimeout(120_000);
    return page;
}

async function clearInv(page: Page): Promise<void> {
    for (let i = 0; i < 6; i++) {
        if (!(await cheatQuiet(page, '~clearinv'))) return;
        await page.waitForTimeout(700);
        const held = await page.evaluate(() => (globalThis as typeof globalThis & DepotApi).__rs2b0t.Inventory.items().some(i => i.name));
        if (!held) return;
    }
}

type DepotSettings = { items: string } | { loadout: string; tradeSlots: number };
type Designation = 'Mule' | 'Supermule' | 'Supplier' | 'Client';

export function depotSetup(base: string, bank: string, settings: DepotSettings) {
    return async (page: Page, user: string, designation: Designation, accounts: string, seed?: BankSeedItem[]): Promise<void> => {
        page.on('pageerror', e => console.log(`[${user}] pageerror: ${e}`));
        await mainlandAccount(page, base, user);
        await maxmeAndClearDialogs(page);
        await clearInv(page);
        if (seed) await seedItemsToBank(page, seed, SEERS);
        if ('items' in settings) {
            await setSettings(page, 'MuleDepot', { mode: 'Dump', designation, bank, accounts, ...settings, itemsMode: 'csv' });
        } else {
            await setSettings(page, 'MuleDepot', { mode: 'Supply', designation, bank, accounts, ...settings, loadoutMode: 'csv' });
        }
        if (!(await teleTo(page, SEERS, 8, 30_000))) fail(`${user}: could not reach ${bank}`);
        await page.waitForTimeout(1200);
        await startScript(page, 'MuleDepot');
        console.log(`  ${user} (${designation}) ready`);
    };
}

export async function stopDepot(...pages: Page[]): Promise<void> {
    for (const page of pages) await stopScript(page);
}

export function tail(page: Page, n = 25): Promise<string[]> {
    return page.evaluate(k => ((globalThis as typeof globalThis & DepotApi).rs2b0t.runner.ctx?.log ?? [])
        .slice(-k)
        .map(l => l.msg), n);
}

export interface ShortSample {
    state: string;
    transfers: number;
    screenFailures: number;
    listed: number;
    lastLog: string;
    stopReason: string;
}

export interface SupplySample extends ShortSample {
    pack: number;
    banked: number;
}

export interface DumpSample extends SupplySample {
    closest: number | null;
    latest: number | null;
    selfName: string;
}

type Mode = 'short' | 'supply' | 'dump';

export function readDepot({ names, mode }: { names: readonly string[]; mode: Mode }, api: DepotApi = globalThis as typeof globalThis & DepotApi) {
    const items = api.__rs2b0t.Inventory.items();
    const { state, ctx } = api.rs2b0t.runner;
    const logs = (ctx?.log ?? []).map(l => l.msg);
    const units = (wanted: string) => items.filter(i => (i.name ?? '').toLowerCase() === wanted.toLowerCase())
        .reduce((s, i) => s + Math.max(1, i.count), 0);
    const matches = (re: RegExp): number[] => {
        const hits: number[] = [];
        for (const line of logs) {
            const hit = re.exec(line);
            if (hit?.[1]) hits.push(Number(hit[1]));
        }
        return hits;
    };
    const [count, width] = mode === 'dump' ? [6, 44] : [3, mode === 'short' ? 60 : 46];
    const stop = mode === 'dump' ? /stopping|stopped|crashed|supplied/i : /Stopping\.|crashed|supplied \d+ batch/i;
    const common = {
        state,
        transfers: Math.max(0, ...matches(/transfer success #(\d+)/)),
        screenFailures: Math.max(0, ...matches(/trade screen failure #(\d+)/)),
        listed: names.reduce((sum, name) => sum + units(name), 0),
        lastLog: logs.slice(-count).map(m => m.slice(0, width)).join(' // '),
        stopReason: logs.filter(m => stop.test(m)).at(-1) ?? ''
    };
    if (mode === 'short') return common;
    const supply = { ...common, pack: items.length, banked: logs.filter(m => /banked \d+ slot/.test(m)).length };
    if (mode === 'supply') return supply;
    const gaps = matches(/approaching \S+ at (\d+) tile/);
    return {
        ...supply,
        closest: gaps.length ? Math.min(...gaps) : null,
        latest: gaps.at(-1) ?? null,
        selfName: api.rs2b0t.client.loginUser
    };
}

export function sampleDepot(page: Page, names: readonly string[], mode: 'short'): Promise<ShortSample>;
export function sampleDepot(page: Page, names: readonly string[], mode: 'supply'): Promise<SupplySample>;
export function sampleDepot(page: Page, names: readonly string[], mode: 'dump'): Promise<DumpSample>;
export function sampleDepot(page: Page, names: readonly string[], mode: Mode) {
    return page.evaluate(readDepot, { names, mode });
}

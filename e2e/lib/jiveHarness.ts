import { mkdir } from 'node:fs/promises';
import type { Browser, Page } from 'playwright-core';

import { clearChatDialogs, mainlandAccount, seedItemsToBank, startScript, teleTo, type BankSeedItem } from '../tutorial/harness.js';
import { deployIsolatedClient, launchBrowser, logout, setSettings, stopScript } from './harness.js';
import { attestBundle, clearSupplies, command, fail, setLevel } from './liveFixture.js';
import type { CombatApi, CombatSample, Point } from './jiveSample.js';

export interface RunArgs {
    base: string;
    user: string;
    minutes: number;
    tickMs: number;
    starve: boolean;
    deploy: boolean;
}

export async function heldCount(page: Page, name: string): Promise<number> {
    return page.evaluate(n => (globalThis as typeof globalThis & CombatApi).__rs2b0t.Inventory.count(n), name);
}

type Pack = readonly (readonly [string, string, number])[];

export async function seedCombat(page: Page, stand: Point, bank: readonly BankSeedItem[], pack: Pack, levels: [string, number][]): Promise<void> {
    await clearSupplies(page);
    await seedItemsToBank(page, bank, stand);
    for (const [debug, display, qty] of pack) {
        let held = 0;
        for (let attempt = 0; attempt < 5 && held < qty; attempt++) {
            await command(page, `give ${debug} ${qty}`);
            held = await heldCount(page, display);
        }
        if (held < qty) fail(`could not seed ${qty} ${display} into the pack, got ${held}`);
    }
    console.log(`pack seeded: ${pack.map(([, display, qty]) => `${qty}x ${display}`).join(', ')}`);
    for (const [skill, level] of levels) await setLevel(page, skill, level);
    console.log(`stats: ${levels.map(([skill, level]) => `${skill} ${level}`).join(', ')}`);
}

export async function startCombat(page: Page, script: string, settings: Record<string, string | number | boolean>, bank: Point, label = 'bank'): Promise<void> {
    await clearChatDialogs(page, 'seed dialog(s)');
    if (!(await teleTo(page, bank, 6, 30_000))) fail(`could not stand at the ${label} (${bank.x},${bank.z})`);
    await setSettings(page, script, settings);
    await startScript(page, script);
}

export async function openJiveRun(prefix: string, args: RunArgs, proofPath: string, shotPath: string) {
    const tag = `${prefix}${Date.now().toString(36).slice(-6)}`;
    const client = args.deploy ? deployIsolatedClient(tag) : { page: '/bot.html', cleanup: (): void => {} };
    const bundleUrl = `${args.base}${args.deploy ? `/bot/${tag}/botclient.js` : '/bot/botclient.js'}`;
    const pageErrors: string[] = [];
    let proofWritten = false;
    let browser: Browser | undefined;
    async function dispose() {
        try {
            client.cleanup();
        } finally {
            await browser?.close();
        }
    }
    try {
        await mkdir('out', { recursive: true });
        const bundleSha256 = await attestBundle(bundleUrl);
        console.log(`bundle attested: sha256=${bundleSha256}`);
        browser = await launchBrowser({ swiftshader: true });
        const page = await browser.newPage();
        page.on('pageerror', error => {
            pageErrors.push(error.stack ?? error.message);
            console.error(`pageerror: ${error.stack ?? error.message}`);
        });
        const t0 = Date.now();
        async function login(description: string) {
            await mainlandAccount(page, args.base, args.user, client.page);
            console.log(`mainland-ready as '${args.user}' for ${description}`);
            if (args.tickMs > 0) {
                await command(page, `speed ${args.tickMs}`);
                console.log(`world tick: ${args.tickMs}ms`);
            }
        }
        async function pass(proof: { required: readonly string[] }) {
            await Bun.write(proofPath, JSON.stringify(proof, null, 2));
            proofWritten = true;
            await page.screenshot({ path: shotPath, fullPage: true });
            console.log(`PASS: ${proof.required.length} assertion(s) in ${Math.round((Date.now() - t0) / 1000)}s`);
            console.log(`  proof: ${proofPath}`);
            console.log(`  screenshot: ${shotPath}`);
        }
        async function failure(error: unknown, evidence: Record<string, unknown>) {
            console.error(String(error));
            await page.screenshot({ path: shotPath, fullPage: true }).catch(() => undefined);
            if (!proofWritten) {
                const proof = {
                    generatedAt: new Date().toISOString(),
                    result: 'FAIL',
                    base: args.base,
                    username: args.user,
                    error: String(error),
                    elapsedMs: Date.now() - t0,
                    ...evidence
                };
                await Bun.write(proofPath, JSON.stringify(proof, null, 2));
            }
            process.exitCode = 1;
        }
        async function close() {
            await stopScript(page).catch(() => undefined);
            await logout(page).catch(() => undefined);
            await dispose();
        }
        const send = (value: string) => command(page, value, 0);
        return { page, t0, pageErrors, bundleSha256, login, pass, failure, close, send };
    } catch (error) {
        await dispose();
        throw error;
    }
}

export function finalState({ tick, tile, hp, maxHp, worn, status, logs }: CombatSample) {
    return { tick, tile, hp, maxHp, worn, status, logs: logs.slice(-40) };
}

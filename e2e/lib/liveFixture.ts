import { createHash } from 'node:crypto';
import type { Page } from 'playwright-core';

import { cheatQuiet } from './harness.js';

interface FixtureApi {
    rs2b0t: { client: { tutComMessage: string | null } };
    __rs2b0t: {
        reader: { chat(count: number): { text: string }[] };
        Skills: { level(name: string): number };
    };
}

export function fail(message: string): never {
    throw new Error(`FAIL: ${message}`);
}

export async function attestBundle(bundleUrl: URL | string): Promise<string> {
    const local = Bun.file('out/botclient.js');
    if (!(await local.exists())) fail('out/botclient.js is missing; build this worktree before running the harness');
    const response = await fetch(bundleUrl);
    if (!response.ok) fail(`served bot bundle at ${bundleUrl} returned HTTP ${response.status}`);
    const digest = (data: ArrayBuffer): string => createHash('sha256').update(new Uint8Array(data)).digest('hex');
    const localHash = digest(await local.arrayBuffer());
    const servedHash = digest(await response.arrayBuffer());
    if (servedHash !== localHash) fail(`served bundle ${servedHash} != worktree bundle ${localHash}`);
    return localHash;
}

export async function attestServedBundle(base: string | URL): Promise<string> {
    const hash = await attestBundle(new URL('/bot/botclient.js', base));
    console.log(`BUNDLE ATTESTATION PASS: sha256=${hash}`);
    return hash;
}

export async function command(page: Page, value: string, waitMs = 700): Promise<void> {
    if (!(await cheatQuiet(page, value, waitMs))) fail(`could not send ::${value}`);
}

export async function dismissDebugOverlay(page: Page, attempts = 6, waitMs = 300): Promise<void> {
    const read = () => page.evaluate(() => (globalThis as typeof globalThis & FixtureApi).rs2b0t.client.tutComMessage);
    for (let attempt = 0; attempt < attempts; attempt++) {
        if ((await read()) === null) return;
        await page.locator('#canvas').click({ position: { x: 380, y: 250 } });
        await page.waitForTimeout(waitMs);
    }
    const message = await read();
    if (message !== null) fail(`could not dismiss debug overlay '${message}'`);
}

export async function setTickRate(page: Page, tickMs: number, chatLines: number): Promise<void> {
    await command(page, `speed ${tickMs}`);
    const confirmed = await page.evaluate(
        ({ expected, lines }) => {
            const { reader } = (globalThis as typeof globalThis & FixtureApi).__rs2b0t;
            return reader.chat(lines).some(line => line.text.includes(`World speed was changed to ${expected}ms`));
        },
        { expected: tickMs, lines: chatLines }
    );
    if (!confirmed) fail(`server did not confirm the ${tickMs}ms tick rate`);
}

export async function setLevel(page: Page, skill: string, level: number): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt++) {
        await command(page, `setstat ${skill} ${level}`);
        const actual = await page.evaluate(s => (globalThis as typeof globalThis & FixtureApi).__rs2b0t.Skills.level(s), skill);
        if (actual === level) return;
        if (attempt === 3) fail(`${skill} is ${actual}, expected ${level}`);
    }
}

export async function clearSupplies(page: Page): Promise<void> {
    await command(page, '~clearinv inv');
    await command(page, '~clearinv worn');
    await command(page, '~clearbank');
}

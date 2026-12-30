import type { Page } from 'playwright-core';

import { cheatQuiet, fail } from './harness.js';

export interface PackApi {
    __rs2b0t: {
        Inventory: { count(name: string): number; items(): Array<{ id: number; name: string | null; count: number }>; used(): number };
        Skills: { xp(name: string): number; level(name: string): number };
        Bank: {
            isOpen(): boolean;
            openNearest(name: string, op: string): Promise<boolean>;
            close(): Promise<boolean>;
            depositAllMatching(match: (name: string) => boolean): Promise<void>;
        };
        LoopingBot: new () => { loop(): Promise<void | number> };
        registerScript(meta: { name: string; create: () => unknown }): unknown;
    };
    rs2b0t: {
        runner: { state: string; start(meta: unknown): void; stop(reason: string): void; ctx: { log: { msg: string }[] } | null };
        registry: { get(name: string): unknown };
    };
}

export async function dumpPack(page: Page, label: string): Promise<void> {
    const snap = await page.evaluate(() => {
        const g = globalThis as typeof globalThis & PackApi;
        return {
            used: g.__rs2b0t.Inventory.used(),
            items: g.__rs2b0t.Inventory.items().map(i => `${i.name ?? '?'}x${i.count}`),
            magic: g.__rs2b0t.Skills.level('magic')
        };
    });
    console.log(`  ${label}: magic=${snap.magic} used=${snap.used} [${snap.items.join(', ')}]`);
}

type Diagnostic = (page: Page, label: string) => Promise<void>;

export async function seedPackItem(page: Page, item: string, display: string, qty: number, diagnose?: Diagnostic): Promise<void> {
    const command = `give ${item} ${qty}`;
    for (let attempt = 0; attempt < 6; attempt++) {
        if (!(await cheatQuiet(page, command, 1500))) continue;
        const held = await page.evaluate(n => (globalThis as typeof globalThis & PackApi).__rs2b0t.Inventory.count(n), display);
        if (held >= qty) return;
    }
    await diagnose?.(page, `failed ${command}`);
    fail(`could not seed '${command}'`);
}

export async function depositPack(page: Page, prefix: string, diagnose?: Diagnostic): Promise<void> {
    const name = `${prefix}Deposit_${Date.now()}`;
    await page.evaluate(scriptName => {
        const g = globalThis as typeof globalThis & PackApi;
        const api = g.__rs2b0t;
        class Seed extends api.LoopingBot {
            override async loop(): Promise<void> {
                try {
                    await api.Bank.openNearest('Bank booth', 'Use-quickly');
                    if (api.Bank.isOpen()) {
                        await api.Bank.depositAllMatching(() => true);
                        await api.Bank.close();
                    }
                } finally {
                    g.rs2b0t.runner.stop('harness stop');
                }
            }
        }
        g.rs2b0t.runner.start(api.registerScript({ name: scriptName, create: () => new Seed() }));
    }, name);
    const t0 = Date.now();
    while (Date.now() - t0 < 45_000) {
        if ((await page.evaluate(() => (globalThis as typeof globalThis & PackApi).rs2b0t.runner.state)) === 'idle') {
            break;
        }
        await page.waitForTimeout(200);
    }
    if ((await page.evaluate(() => (globalThis as typeof globalThis & PackApi).__rs2b0t.Inventory.used())) > 0) {
        await diagnose?.(page, 'deposit left items');
        fail('pack was not empty after deposit');
    }
}

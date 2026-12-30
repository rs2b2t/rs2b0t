import type { Page } from 'playwright-core';

import { cheatQuiet, getServerVarQuiet } from '../tutorial/harness.js';
import { fail } from './harness.js';
import { printQuestLogs, questSnapshot } from './questHarness.js';

interface SeedResult {
    done: boolean;
    ok: boolean;
    reason: string;
    banked: number;
}

type SeedPage = typeof globalThis & Partial<Record<'__dsSeed' | '__paSeed', SeedResult>>;

export async function seedSoloBank(page: Page, coins: number, town: 'Draynor' | 'Falador', extras = ''): Promise<void> {
    const coinsOnly = town === 'Draynor';
    const bank = coinsOnly ? { x: 3093, z: 3243, level: 0 } : { x: 3013, z: 3355, level: 0 };
    const name = coinsOnly ? 'PaSeedBank' : 'DsSeedBank';
    const key = coinsOnly ? '__paSeed' : '__dsSeed';
    const gives = extras.split(',').map(s => s.trim()).filter(Boolean);
    if (coins <= 0 && gives.length === 0) {
        return;
    }
    const cheatTele = `tele 0,${bank.x >> 6},${bank.z >> 6},${bank.x & 63},${bank.z & 63}`;
    if (!(await cheatQuiet(page, cheatTele))) {
        fail(`seedBank: tele to the ${town} bank failed`);
    }
    await page.waitForTimeout(2000);
    if (coins > 0 && !(await cheatQuiet(page, `give coins ${coins}`))) {
        fail('seedBank: give coins failed');
    }
    for (const pair of gives) {
        const [obj, n] = pair.split(':');
        if (!(await cheatQuiet(page, `give ${obj} ${Number(n) || 1}`))) {
            fail(`seedBank: give ${pair} failed`);
        }
        console.log(`bank-seed: ${pair}`);
    }

    await page.evaluate(
        ({ stand, id, key, name, coinsOnly }) => {
            const g = globalThis as SeedPage & {
                __rs2b0t: {
                    LoopingBot: new () => object;
                    registerScript(meta: { name: string; create: () => unknown }): void;
                    Bank: {
                        isOpen(): boolean;
                        loaded(): boolean;
                        openBooth(t: unknown, name: string, op: string, log?: (m: string) => void): Promise<boolean>;
                        openNearest(name: string, op: string, log?: (m: string) => void): Promise<boolean>;
                        depositAllMatching(m: (name: string, id: number) => boolean): Promise<void>;
                        close(): Promise<boolean>;
                        countById(i: number): number;
                    };
                    Execution: { delayUntil(c: () => boolean, ms: number): Promise<boolean>; delayTicks(n: number): Promise<void> };
                };
                rs2b0t: { runner: { start(meta: unknown): void }; registry: { get(name: string): unknown } };
            };
            const abi = g.__rs2b0t;
            const res: SeedResult = { done: false, ok: false, reason: '', banked: 0 };
            g[key] = res;

            class SeedBankBot extends abi.LoopingBot {
                private ran = false;

                async loop(): Promise<number> {
                    if (this.ran) {
                        return 5000;
                    }
                    this.ran = true;
                    try {
                        const { Bank, Execution } = abi;
                        const opened =
                            (await Bank.openBooth(stand, 'Bank booth', 'Use-quickly'))
                            || (await Bank.openNearest('Bank booth', 'Use-quickly'));
                        if (!opened) {
                            res.reason = 'could not open the bank';
                            res.done = true;
                            return 5000;
                        }
                        await Execution.delayUntil(() => Bank.loaded() || !Bank.isOpen(), 5000);
                        await Execution.delayTicks(1);
                        await Bank.depositAllMatching((_, objId) => !coinsOnly || objId === id);
                        await Execution.delayUntil(() => Bank.loaded() || !Bank.isOpen(), 4000);
                        await Execution.delayTicks(1);
                        res.banked = Bank.countById(id);
                        await Bank.close();
                        res.ok = res.banked > 0;
                        res.reason = res.ok ? '' : 'coins never landed in the bank';
                    } catch (e) {
                        res.reason = `threw: ${String(e)}`;
                    }
                    res.done = true;
                    return 5000;
                }
            }

            abi.registerScript({ name, create: () => new SeedBankBot() });
            g.rs2b0t.runner.start(g.rs2b0t.registry.get(name));
        },
        { stand: bank, id: 995, key, name, coinsOnly } as const
    );

    await page
        .waitForFunction(({ key }) => (globalThis as SeedPage)[key]?.done === true, { key } as const, {
            timeout: 60_000
        })
        .catch(() => undefined);
    const res = await page.evaluate(({ key }) => (globalThis as SeedPage)[key] ?? null, { key } as const);
    await page.evaluate(() => {
        try {
            (globalThis as typeof globalThis & { rs2b0t: { runner: { stop(reason: string): void } } }).rs2b0t.runner.stop('harness stop');
        } catch {
            return;
        }
    });
    await page.waitForTimeout(coinsOnly ? 600 : 1500);
    if (!res?.ok) {
        fail(`seedBank: ${res?.reason ?? 'no result'}`);
    }
    console.log(coinsOnly ? `seedBank: ${res.banked} coins in the bank, nothing else` : `bank seeded: ${res.banked} coins`);
}

export async function giveSoloItems(page: Page, give: string): Promise<void> {
    for (const pair of give.split(',').map(s => s.trim()).filter(Boolean)) {
        const [obj, n] = pair.split(':');
        if (!(await cheatQuiet(page, `give ${obj} ${Number(n) || 1}`))) {
            fail(`could not give ${pair}`);
        }
        console.log(`gave ${pair}`);
    }
}

export async function watchSoloQuest(page: Page, quest: string, counter: string, t0: number, minutes: number) {
    const deadline = Date.now() + minutes * 60_000;
    let lastLogTime = 0;
    let last;
    while (Date.now() < deadline) {
        last = await questSnapshot(page, quest, false, 60);
        const pos = last.pos ? `${last.pos.x},${last.pos.z},${last.pos.level}` : '?';
        const stamp = `[${Math.round((Date.now() - t0) / 1000)}s]`;
        console.log(`  t=${stamp} pos=${pos} status=${last.status} qp=${last.qp} runner=${last.runner}`);
        lastLogTime = printQuestLogs(last.logs, lastLogTime);
        if (last.status === 'complete' || last.runner !== 'running') break;
        await page.waitForTimeout(10_000);
    }
    if (!last) fail('no snapshot');
    const finalStage = await getServerVarQuiet(page, counter);
    console.log(`END status=${last.status} ${counter}=${finalStage} qp=${last.qp} runner=${last.runner}`);
    return { last, finalStage };
}

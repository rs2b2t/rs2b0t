import type { Page } from 'playwright-core';

import { fail } from './harness.js';

export type Tile = { x: number; z: number; level: number };
export type Slot = { id: number; count: number };

export type MarketApi = {
    __rs2b0t: {
        reader: {
            worldTile(): Tile | null;
            chat(n: number): { type: number; username: string | null; text: string }[];
        };
        Inventory: { countById(id: number): number };
        Trade: {
            active(): boolean;
            onOfferScreen(): boolean;
            onConfirmScreen(): boolean;
            myOffer(): Slot[];
            theirOffer(): Slot[];
            request(name: string): Promise<boolean>;
            offer(name: string, n: number, pick?: (i: { id: number }) => boolean): Promise<boolean>;
            accept(): Promise<boolean>;
            decline(): Promise<void>;
        };
    };
    rs2b0t: {
        actions: { sayPublic(text: string): boolean };
        runner: { state: string; ctx?: { log?: { msg: string }[] } | null };
        registry: { get(n: string): unknown };
    };
};

export async function chatMark(page: Page): Promise<string> {
    return page.evaluate(() => {
        const top = (globalThis as typeof globalThis & MarketApi).__rs2b0t.reader.chat(1)[0];
        return top ? `${top.type}|${top.username ?? ''}|${top.text}` : '';
    });
}

export async function countById(page: Page, id: number): Promise<number> {
    return page.evaluate(i => (globalThis as typeof globalThis & MarketApi).__rs2b0t.Inventory.countById(i), id);
}

export async function heldOf(page: Page, plain: number, noted: number): Promise<number> {
    return (await countById(page, plain)) + (await countById(page, noted));
}

export async function makerLogs(page: Page): Promise<string[]> {
    return page.evaluate(() => ((globalThis as typeof globalThis & MarketApi).rs2b0t.runner.ctx?.log ?? []).map(l => l.msg));
}

export async function tileOf(page: Page): Promise<Tile | null> {
    return page.evaluate(() => (globalThis as typeof globalThis & MarketApi).__rs2b0t.reader.worldTile());
}

export async function where(page: Page): Promise<string> {
    const t = await tileOf(page);
    return t ? `${t.x},${t.z},${t.level}` : 'nowhere';
}

export async function offerItem(page: Page, give: { name: string; id: number; qty: number }): Promise<boolean> {
    return page.evaluate(g => (globalThis as typeof globalThis & MarketApi).__rs2b0t.Trade.offer(g.name, g.qty, i => i.id === g.id), give);
}

export async function botSide(page: Page): Promise<Slot[]> {
    return page.evaluate(() =>
        (globalThis as typeof globalThis & MarketApi).__rs2b0t.Trade.theirOffer().map(s => ({ id: s.id, count: s.count }))
    );
}

export function unitsOn(side: Slot[], plain: number, noted: number): number {
    return side.filter(s => s.id === plain || s.id === noted).reduce((sum, s) => sum + Math.max(1, s.count), 0);
}

export function marketMaker(maker: string) {
    const t0 = Date.now();
    const at = (): string => `[${Math.round((Date.now() - t0) / 1000)}s]`;

    async function say(page: Page, text: string): Promise<void> {
        if (!(await page.evaluate(t => (globalThis as typeof globalThis & MarketApi).rs2b0t.actions.sayPublic(t), text))) {
            fail(`customer could not say '${text}'`);
        }
        console.log(`${at()} customer says: ${text}`);
        await page.waitForTimeout(1200);
    }

    async function makerLinesSince(page: Page, mark: string): Promise<string[]> {
        return page.evaluate(
            ([name, since]) => {
                const lines = (globalThis as typeof globalThis & MarketApi).__rs2b0t.reader.chat(20);
                const sig = (l: { type: number; username: string | null; text: string }) =>
                    `${l.type}|${l.username ?? ''}|${l.text}`;
                const from = (u: string | null) =>
                    (u ?? '')
                        .replace(/^@cr\d@/, '')
                        .trim()
                        .toLowerCase();
                const out: string[] = [];
                for (const line of lines) {
                    if (sig(line) === since) {
                        break;
                    }
                    if (from(line.username) === name.toLowerCase()) {
                        out.push(line.text);
                    }
                }
                return out;
            },
            [maker, mark] as const
        );
    }

    async function waitForMakerLine(page: Page, re: RegExp, ms: number, mark: string): Promise<string | null> {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
            const hit = (await makerLinesSince(page, mark)).find(text => re.test(text));
            if (hit) {
                return hit;
            }
            await page.waitForTimeout(600);
        }
        return null;
    }

    async function askUntilAnswered(page: Page, command: string, re: RegExp, tries = 5): Promise<string | null> {
        for (let i = 0; i < tries; i++) {
            const mark = await chatMark(page);
            await say(page, command);
            const hit = await waitForMakerLine(page, re, 20_000, mark);
            if (hit) {
                return hit;
            }
            console.log(`${at()} no answer to '${command}' (try ${i + 1}/${tries})`);
        }
        return null;
    }

    async function askForLines(page: Page, command: string, settleMs: number): Promise<string[]> {
        const mark = await chatMark(page);
        await say(page, command);
        await page.waitForTimeout(settleMs);
        return (await makerLinesSince(page, mark)).reverse();
    }

    async function waitBotSide(page: Page, want: (side: Slot[]) => boolean, ms: number, label: string): Promise<Slot[] | null> {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
            if (!(await page.evaluate(() => (globalThis as typeof globalThis & MarketApi).__rs2b0t.Trade.active()))) {
                console.log(`${at()} ${label}: window closed while waiting on the maker`);
                return null;
            }
            const side = await botSide(page);
            if (want(side)) {
                return side;
            }
            await page.waitForTimeout(500);
        }
        return null;
    }

    async function settle(page: Page, label: string): Promise<boolean> {
        for (let i = 0; i < 30; i++) {
            if (!(await page.evaluate(() => (globalThis as typeof globalThis & MarketApi).__rs2b0t.Trade.active()))) {
                console.log(`${at()} ${label}: window closed`);
                return true;
            }
            await page.evaluate(() => (globalThis as typeof globalThis & MarketApi).__rs2b0t.Trade.accept());
            await page.waitForTimeout(900);
        }
        return !(await page.evaluate(() => (globalThis as typeof globalThis & MarketApi).__rs2b0t.Trade.active()));
    }

    return { at, say, waitForMakerLine, askUntilAnswered, askForLines, waitBotSide, settle };
}

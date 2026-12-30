import type { Page } from 'playwright-core';

import { mainlandAccount, teleCheat } from '../tutorial/harness.js';
import { startFromLibrary } from './harness.js';
import { clearSupplies, command, dismissDebugOverlay, fail, setLevel, setTickRate } from './liveFixture.js';

export const SERVER_TICK_MS = 300;
export const DART_SUPPLY = 80;
export const DART = { id: 806, name: 'Bronze dart', debug: 'bronze_dart' } as const;
export const WRONG_AMMO = 'Rune arrow';

export type Tile = { x: number; z: number; level: number };
type ItemView = { id: number; name: string | null; count: number };
type LogLine = { time: number; level: string; msg: string };
type NpcView = {
    id: number;
    index: number;
    name: string | null;
    health: number;
    totalHealth: number;
    tile: Tile;
};
type GroundItemView = { id: number; name: string | null; count: number; tile: Tile };

interface NpcHandle {
    readonly id: number;
    readonly index: number;
    readonly name: string | null;
    tile(): Tile;
}

interface GroundItemHandle {
    readonly id: number;
    readonly name: string | null;
    readonly count: number;
    tile(): Tile;
}

interface AttackEvent {
    at: number;
    id: number;
    index: number;
    name: string | null;
    tile: Tile;
    rangedXp: number;
    worn: ItemView[];
}

interface TakeEvent {
    at: number;
    id: number;
    name: string | null;
    count: number;
    tile: Tile;
    packBefore: number;
    wornBefore: number;
}

interface BrowserProbe {
    attacks: AttackEvent[];
    takes: TakeEvent[];
}

interface BankAudit {
    ok: boolean;
    items: ItemView[];
    error?: string;
}

type BrowserGlobal = {
    __rs2b0t: {
        Bank: {
            openNearest(name: string, action: string): Promise<boolean>;
            close(): Promise<boolean>;
            depositInventory(): Promise<void>;
            items(): ItemView[];
        };
        Equipment: { items(): ItemView[] };
        Execution: { delayTicks(ticks: number): Promise<void> };
        Game: { inCombat(): boolean };
        GroundItem: {
            prototype: {
                interact(this: GroundItemHandle, action: string): boolean | Promise<boolean>;
            };
        };
        Inventory: { count(name: string): number; items(): ItemView[]; used(): number };
        LoopingBot: new () => { loop(): void | Promise<void> };
        Npc: {
            prototype: {
                interact(this: NpcHandle, action: string): boolean | Promise<boolean>;
            };
        };
        Skills: { level(name: string): number; xp(name: string): number };
        reader: {
            groundItems(): GroundItemView[];
            npcs(): NpcView[];
            worldTile(): Tile | null;
        };
        registerScript(manifest: { name: string; create(): unknown }): unknown;
    };
    rs2b0t: {
        client: {
            ingame: boolean;
        };
        host: { tickCount: number };
        runner: {
            state: string;
            bot: { status?: string } | null;
            ctx: { crashError?: Error | null; log: LogLine[]; loopCount: number; loopInFlight: boolean; waiters: unknown[] } | null;
            start(meta: unknown): void;
            stop(reason: string): void;
        };
    };
    __dartBankAudit?: BankAudit;
    __dartProbe?: BrowserProbe;
    __dartSockets?: string[];
    __dartRecovery?: boolean;
};

export interface DartFixture {
    script: 'MossGiant' | 'RockCrab';
    bank: Tile;
    bankName: string;
    foodSupply: number;
    settings: Record<string, string>;
}

export type Snapshot = Awaited<ReturnType<typeof snapshot>>;

export function assertIsolatedBase(base: string, minutes: number): URL {
    let url: URL;
    try {
        url = new URL(base);
    } catch {
        fail(`invalid base URL '${base}'`);
    }
    const loopback = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
    if (!loopback.has(url.hostname)) fail(`refusing non-loopback server ${url.origin}`);
    if (!['http:', 'https:'].includes(url.protocol)) fail(`unsupported base protocol '${url.protocol}'`);
    if (url.port === '8081') fail("refusing port 8081: that is the user's live multibox proxy");
    if (url.port === '' || Number(url.port) < 1024) fail(`isolated E2E requires an explicit unprivileged port, got '${url.port || '(default)'}'`);
    if (!Number.isFinite(minutes) || minutes <= 0) fail(`invalid minute budget '${minutes}'`);
    return url;
}

export function count(items: readonly ItemView[], name: string): number {
    const wanted = name.toLowerCase();
    return items.filter(item => item.name?.toLowerCase() === wanted).reduce((sum, item) => sum + item.count, 0);
}

function chebyshev(a: Tile, b: Tile): number {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
}

export function near(actual: Tile | null, expected: Tile, radius: number): boolean {
    return actual !== null && actual.level === expected.level && chebyshev(actual, expected) <= radius;
}

async function teleport(page: Page, tile: Tile, radius = 2): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt++) {
        await command(page, teleCheat(tile), 1200);
        const here = await page.evaluate(() => (globalThis as typeof globalThis & BrowserGlobal).__rs2b0t.reader.worldTile());
        if (near(here, tile, radius)) return;
    }
    fail(`teleport did not reach ${tile.x},${tile.z}: ${JSON.stringify(await snapshot(page))}`);
}

async function waitRunnerStopped(page: Page): Promise<void> {
    await page.waitForFunction(
        () => {
            const state = (globalThis as typeof globalThis & BrowserGlobal).rs2b0t.runner.state;
            return state === 'stopped' || state === 'crashed';
        },
        undefined,
        { timeout: 20_000 }
    );
    const state = await page.evaluate(() => (globalThis as typeof globalThis & BrowserGlobal).rs2b0t.runner.state);
    if (state === 'crashed') fail('temporary bank audit crashed');
}

async function runBankProbe(page: Page, script: DartFixture['script'], mode: 'audit' | 'seed'): Promise<BankAudit> {
    const action = script === 'RockCrab' ? (mode === 'seed' ? 'Seed' : 'Audit') : mode;
    const scriptName = `${script}DartBank${action}${Date.now().toString(36)}`;
    await page.evaluate(
        ([name, deposit]) => {
            const g: BrowserGlobal = globalThis as typeof globalThis & BrowserGlobal;
            const api = g.__rs2b0t;
            class BankProbe extends api.LoopingBot {
                override async loop(): Promise<void> {
                    try {
                        if (!(await api.Bank.openNearest('Bank booth', 'Use-quickly'))) throw new Error('bank did not open');
                        await api.Execution.delayTicks(2);
                        if (deposit) {
                            await api.Bank.depositInventory();
                            await api.Execution.delayTicks(2);
                        }
                        g.__dartBankAudit = {
                            ok: true,
                            items: api.Bank.items().map(item => ({ id: item.id, name: item.name, count: item.count }))
                        };
                        await api.Bank.close();
                    } catch (error) {
                        g.__dartBankAudit = { ok: false, items: [], error: String(error) };
                    } finally {
                        g.rs2b0t.runner.stop('harness stop');
                    }
                }
            }
            g.__dartBankAudit = undefined;
            g.rs2b0t.runner.start(api.registerScript({ name, create: () => new BankProbe() }));
        },
        [scriptName, mode === 'seed'] as const
    );
    await waitRunnerStopped(page);
    const result = await page.evaluate(() => (globalThis as typeof globalThis & BrowserGlobal).__dartBankAudit);
    if (!result?.ok) fail(`bank ${mode} failed: ${JSON.stringify(result)}`);
    return result;
}

async function clearFixture(page: Page, script: DartFixture['script']): Promise<void> {
    await clearSupplies(page);
    const empty = await snapshot(page);
    if (empty.inventory.length !== 0 || empty.worn.length !== 0) {
        fail(`inventory/equipment clear did not stick: ${JSON.stringify({ inventory: empty.inventory, worn: empty.worn })}`);
    }
    const bank = await runBankProbe(page, script, 'audit');
    if (bank.items.length !== 0) fail(`bank clear did not stick: ${JSON.stringify(bank.items)}`);
}

async function seedExactBank(page: Page, { script, foodSupply }: DartFixture): Promise<BankAudit> {
    const give = async (debugName: string, displayName: string, quantity: number): Promise<void> => {
        for (let attempt = 0; attempt < 6; attempt++) {
            await command(page, `give ${debugName} ${quantity}`);
            const held = count((await snapshot(page)).inventory, displayName);
            if (held >= quantity) return;
        }
        fail(`could not seed ${quantity} ${displayName} into the pack`);
    };

    await give(DART.debug, DART.name, DART_SUPPLY);
    await give('lobster', 'Lobster', foodSupply);
    const bank = await runBankProbe(page, script, 'seed');
    const after = await snapshot(page);
    if (after.inventory.length !== 0) fail(`fixture remained in the pack after deposit: ${JSON.stringify(after.inventory)}`);
    if (count(bank.items, DART.name) !== DART_SUPPLY || count(bank.items, 'Lobster') !== foodSupply || bank.items.length !== 2) {
        fail(`bad exact bank fixture: ${JSON.stringify(bank.items)}`);
    }
    return bank;
}

async function installInteractionProbe(page: Page): Promise<void> {
    await page.evaluate(() => {
        const g: BrowserGlobal = globalThis as typeof globalThis & BrowserGlobal;
        const api = g.__rs2b0t;
        const npcInteract = api.Npc.prototype.interact;
        g.__dartProbe = { attacks: [], takes: [] };

        api.Npc.prototype.interact = function (this: NpcHandle, action: string): boolean | Promise<boolean> {
            if (action.toLowerCase() === 'attack') {
                g.__dartProbe!.attacks.push({
                    at: Date.now(),
                    id: this.id,
                    index: this.index,
                    name: this.name,
                    tile: this.tile(),
                    rangedXp: api.Skills.xp('ranged'),
                    worn: api.Equipment.items().map(item => ({ id: item.id, name: item.name, count: item.count }))
                });
            }
            return npcInteract.call(this, action);
        };

        if (!g.__dartRecovery) return;
        const groundInteract = api.GroundItem.prototype.interact;
        api.GroundItem.prototype.interact = function (this: GroundItemHandle, action: string): boolean | Promise<boolean> {
            if (action.toLowerCase() === 'take' && this.id === 806) {
                g.__dartProbe!.takes.push({
                    at: Date.now(),
                    id: this.id,
                    name: this.name,
                    count: this.count,
                    tile: this.tile(),
                    packBefore: api.Inventory.count('Bronze dart'),
                    wornBefore: api.Equipment.items()
                        .filter(item => item.name?.toLowerCase() === 'bronze dart')
                        .reduce((sum, item) => sum + item.count, 0)
                });
            }
            return groundInteract.call(this, action);
        };
    });
}

export async function snapshot(page: Page) {
    return page.evaluate(() => {
        const g: BrowserGlobal = globalThis as typeof globalThis & BrowserGlobal;
        const api = g.__rs2b0t;
        const crash = g.rs2b0t.runner.ctx?.crashError;
        return {
            at: Date.now(),
            tick: g.rs2b0t.host.tickCount,
            tile: api.reader.worldTile(),
            inventory: api.Inventory.items().map(item => ({ id: item.id, name: item.name, count: item.count })),
            worn: api.Equipment.items().map(item => ({ id: item.id, name: item.name, count: item.count })),
            rangedLevel: api.Skills.level('ranged'),
            rangedXp: api.Skills.xp('ranged'),
            npcs: api.reader.npcs(),
            ...(g.__dartRecovery ? { groundItems: api.reader.groundItems() } : {}),
            runner: g.rs2b0t.runner.state,
            crash: crash?.stack ?? crash?.message ?? null,
            logs: (g.rs2b0t.runner.ctx?.log ?? []).slice(-500),
            attacks: [...(g.__dartProbe?.attacks ?? [])],
            ...(g.__dartRecovery ? { takes: [...(g.__dartProbe?.takes ?? [])] } : {}),
            status: g.rs2b0t.runner.bot?.status ?? null,
            inCombat: api.Game.inCombat(),
            loopCount: g.rs2b0t.runner.ctx?.loopCount ?? 0,
            loopInFlight: g.rs2b0t.runner.ctx?.loopInFlight ?? false,
            waiters: g.rs2b0t.runner.ctx?.waiters.length ?? 0
        };
    });
}

async function installNetworkGuard(page: Page, expectedHost: string, script: string): Promise<void> {
    await page.route('**/*', async route => {
        const requestUrl = new URL(route.request().url());
        if (['http:', 'https:'].includes(requestUrl.protocol)) {
            const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(requestUrl.hostname);
            if (!loopback || requestUrl.port === '8081') {
                await route.abort('blockedbyclient');
                return;
            }
        }
        await route.continue();
    });
    await page.addInitScript(
        ({ host, name }) => {
            (globalThis as typeof globalThis & BrowserGlobal).__dartRecovery = name === 'RockCrab';
            const NativeWebSocket = window.WebSocket;
            const GuardedWebSocket = class extends NativeWebSocket {
                constructor(url: string | URL, protocols?: string | string[]) {
                    const parsed = new URL(String(url), window.location.href);
                    const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname);
                    if (!loopback || parsed.port === '8081' || parsed.host !== host) {
                        throw new Error(`${name} dart E2E blocked non-isolated WebSocket ${parsed.href}`);
                    }
                    if (protocols === undefined) super(url);
                    else super(url, protocols);
                    const g: BrowserGlobal = globalThis as typeof globalThis & BrowserGlobal;
                    g.__dartSockets ??= [];
                    g.__dartSockets.push(parsed.href);
                }
            };
            Object.defineProperty(window, 'WebSocket', {
                configurable: true,
                writable: true,
                value: GuardedWebSocket
            });
        },
        { host: expectedHost, name: script }
    );
}

export async function startDartFixture(page: Page, baseUrl: URL, username: string, fixture: DartFixture) {
    const { script, bank, bankName, settings } = fixture;
    await installNetworkGuard(page, baseUrl.host, script);
    await mainlandAccount(page, baseUrl.origin, username);
    const socketUrls = await page.evaluate(() => (globalThis as typeof globalThis & BrowserGlobal).__dartSockets ?? []);
    if (socketUrls.length === 0) fail('no guarded local game WebSocket was observed');
    if (socketUrls.some(socket => new URL(socket).host !== baseUrl.host)) {
        fail(`game socket escaped the isolated origin: ${JSON.stringify(socketUrls)}`);
    }

    await setTickRate(page, SERVER_TICK_MS, 12);
    await teleport(page, bank);
    await clearFixture(page, script);
    await setLevel(page, 'ranged', 50);
    await setLevel(page, 'hitpoints', 40);
    await setLevel(page, 'defence', 40);
    await dismissDebugOverlay(page, 8, 250);

    const bankBefore = await seedExactBank(page, fixture);
    await teleport(page, bank);
    const initial = await snapshot(page);
    if (!near(initial.tile, bank, 2)) fail(`fixture is not at ${bankName} bank: ${JSON.stringify(initial.tile)}`);
    if (initial.inventory.length !== 0 || initial.worn.length !== 0) {
        fail(`darts must start bank-only: ${JSON.stringify({ inventory: initial.inventory, worn: initial.worn })}`);
    }
    if (count(bankBefore.items, DART.name) !== DART_SUPPLY || count(bankBefore.items, WRONG_AMMO) !== 0) {
        fail(`bad bank-only dart fixture: ${JSON.stringify(bankBefore.items)}`);
    }
    console.log(`PRECONDITION PASS: ${username} at ${bankName.replace('North', 'N')}; pack/worn empty; bank=${DART_SUPPLY} ${DART.name}; ` + `${WRONG_AMMO}=0; Ranged ${initial.rangedLevel}; tick=${SERVER_TICK_MS}ms`);

    const values = {
        combatStyle: 'range',
        bow: DART.name,
        ammo: WRONG_AMMO,
        ammoWithdraw: String(DART_SUPPLY),
        rangeStyle: 'rapid',
        food: 'Lobster',
        foodWithdraw: '10',
        ...settings
    };
    await page.evaluate(
        ({ name, entries }) => {
            for (const [key, value] of Object.entries(entries)) sessionStorage.setItem(`rs2b0t:set:${name}:${key}`, value);
        },
        { name: script, entries: values }
    );
    await installInteractionProbe(page);
    await startFromLibrary(page, 'Combat', script);
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    return { initial, bankBefore, socketUrls };
}

export async function resetDartWorld(page: Page): Promise<void> {
    const ingame = await page.evaluate(() => (globalThis as typeof globalThis & BrowserGlobal).rs2b0t?.client.ingame ?? false).catch(() => false);
    if (ingame) {
        await page.evaluate(() => (globalThis as typeof globalThis & BrowserGlobal).rs2b0t.runner.stop('harness stop')).catch(() => undefined);
        await command(page, 'speed 600', 300).catch(() => undefined);
    }
    await page.close();
}

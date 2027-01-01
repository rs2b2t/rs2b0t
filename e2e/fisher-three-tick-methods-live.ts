/**
 * Fisher 3-tick multi-method comparison.
 *
 * Runs each scenario with threeTickFly off and on for the same account and
 * measures fishing XP/hr after the first catch in each window. Also proves an
 * incompatible spot falls back to normal fishing when threeTickFly is on.
 *
 *   ENGINE_DIR=/home/shonc/rs2bot/Server/engine bun e2e/fisher-three-tick-methods-live.ts
 *
 * Env: BASE, FISH_3T_MS (window ms, default 45000), FISH_3T_ONLY (comma list of scenario ids).
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { deployIsolatedClient, launchBrowser, logout, setSettings, stopScript } from './lib/harness.js';
import { cheatQuiet, clearChatDialogs, mainlandAccount, startScript, teleTo } from './tutorial/harness.js';
import { cadence } from './fisher-shilo/cadence.js';

type Api = {
    __rs2b0t: {
        Skills: { xp(skill: string): number; level(skill: string): number };
        Inventory: { count(name: string): number };
        Game: { tick(): number };
    };
    rs2b0t: {
        runner: {
            state: string;
            bot?: { status?: string; threeTickDebug?(): { batches: number[]; landings: number[]; rollGaps: number[]; fallbacks: number } | null };
            ctx: { log: { msg: string }[] } | null;
        };
    };
};

interface Scenario {
    id: string;
    method: string;
    location: string;
    spot: { x: number; z: number; level: number };
    gear: string[];
    /** True when the server attempt script can hold the knife + log cycle. */
    threeTickWorks: boolean;
}

const SCENARIOS: Scenario[] = [
    {
        id: 'fly',
        method: 'Fly fishing — trout/salmon',
        location: 'Seers (fly fishing)',
        spot: { x: 2716, z: 3532, level: 0 },
        gear: ['fly_fishing_rod 1', 'feather 5000'],
        threeTickWorks: true
    },
    {
        id: 'pike',
        method: 'Bait rod — pike',
        location: 'Barbarian Village',
        spot: { x: 3104, z: 3430, level: 0 },
        gear: ['fishing_rod 1', 'fishing_bait 5000'],
        threeTickWorks: true
    },
    {
        id: 'lava',
        method: 'Oily rod — lava eel',
        location: 'Taverley Dungeon (lava eels)',
        spot: { x: 2884, z: 9767, level: 0 },
        gear: ['oily_fishing_rod 1', 'fishing_bait 5000'],
        threeTickWorks: true
    },
    {
        id: 'lobster',
        method: 'Lobster cage — lobster',
        location: 'Catherby',
        spot: { x: 2845, z: 3431, level: 0 },
        gear: ['lobster_pot 1'],
        threeTickWorks: false
    }
];

const base = process.env.BASE ?? 'http://localhost:8888';
const RUN_MS = Number(process.env.FISH_3T_MS ?? 45_000);
const only = (process.env.FISH_3T_ONLY ?? '').split(',').map(s => s.trim()).filter(Boolean);
const scenarios = only.length > 0 ? SCENARIOS.filter(s => only.includes(s.id)) : SCENARIOS;
const tag = `f3t-${Date.now().toString(36).slice(-6)}`;
const directory = `out/e2e/${tag}`;

const xpNow = (page: import('playwright-core').Page): Promise<number> =>
    page.evaluate(() => (globalThis as never as Api).__rs2b0t.Skills.xp('fishing'));
const stateNow = (page: import('playwright-core').Page) => page.evaluate(() => {
    const g = globalThis as never as Api;
    return {
        state: g.rs2b0t.runner.state,
        status: g.rs2b0t.runner.bot?.status,
        tick: g.__rs2b0t.Game.tick(),
        logs: g.rs2b0t.runner.ctx?.log.slice(-20).map(l => l.msg) ?? []
    };
});

async function giveGear(page: import('playwright-core').Page, scenario: Scenario, threeTick: boolean): Promise<void> {
    assert(await cheatQuiet(page, '~clearinv', 800), 'clear inventory');
    const gear = [...scenario.gear];
    if (threeTick) {
        gear.push('knife 1', 'logs 1');
    }
    for (const item of gear) {
        assert(await cheatQuiet(page, `give ${item}`, 800), `give ${item}`);
    }
}

async function runWindow(
    page: import('playwright-core').Page,
    scenario: Scenario,
    threeTick: boolean
): Promise<{ xpPerHour: number; gained: number; elapsedMs: number; batches: number[]; fallbacks: number; rollGaps: number[]; logs: string[] }> {
    await teleTo(page, scenario.spot, 0, 25_000);
    await giveGear(page, scenario, threeTick);
    await clearChatDialogs(page, 'pre-run dialogs');
    await setSettings(page, 'Fisher', {
        fishMethod: scenario.method,
        location: scenario.location,
        bank: false,
        cookMode: 'Off',
        toolAcquire: 'Off',
        muleMode: 'Off',
        tickManip: 'Off',
        threeTickFly: threeTick,
        leashRadius: 18
    });
    await startScript(page, 'Fisher');
    const startDeadline = Date.now() + 90_000;
    let running = false;
    while (Date.now() < startDeadline) {
        const st = await stateNow(page);
        if (st.state === 'running') {
            running = true;
            break;
        }
        if (st.state === 'stopped' || st.state === 'finished') {
            throw new Error(`${scenario.id} ${threeTick ? '3t' : 'native'} ended early: ${st.logs.join(' | ')}`);
        }
        await page.waitForTimeout(250);
    }
    assert(running, `${scenario.id} script entered running`);

    const startXp = await xpNow(page);
    const firstDeadline = Date.now() + 90_000;
    let xp = startXp;
    while (Date.now() < firstDeadline) {
        xp = await xpNow(page);
        if (xp > startXp) break;
        await page.waitForTimeout(250);
    }
    const stBefore = await stateNow(page);
    assert(xp > startXp, `${scenario.id} ${threeTick ? '3t' : 'native'} got its first catch: ${stBefore.status} | ${stBefore.logs.join(' | ')}`);

    const from = Date.now();
    const xpStart = xp;
    await page.waitForTimeout(RUN_MS);
    const xpEnd = await xpNow(page);
    const elapsedMs = Date.now() - from;
    const endState = await stateNow(page);
    assert(endState.state === 'running', `${scenario.id} stayed running (${endState.state}: ${endState.logs.join(' | ')})`);
    const debug = threeTick
        ? await page.evaluate(() => {
            const b = (globalThis as never as Api).rs2b0t.runner.bot;
            return b?.threeTickDebug?.() ?? null;
        })
        : null;
    await stopScript(page);
    const gained = xpEnd - xpStart;
    return {
        xpPerHour: elapsedMs > 0 ? Math.round(gained / (elapsedMs / 3_600_000)) : 0,
        gained,
        elapsedMs,
        batches: debug?.batches ?? [],
        fallbacks: debug?.fallbacks ?? 0,
        rollGaps: debug?.rollGaps ?? [],
        logs: endState.logs
    };
}

function median(values: readonly number[]): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
}

const client = deployIsolatedClient(tag);
const browser = await launchBrowser();
const page = await browser.newPage();
const results: Array<Record<string, unknown>> = [];
try {
    page.on('pageerror', error => console.log(`pageerror: ${error}`));
    await mainlandAccount(page, base, tag, client.page);
    assert(await cheatQuiet(page, 'setstat fishing 99'), 'fishing fixture');
    const timing = await cadence(page, false);
    assert(timing.after >= 550 && timing.after <= 650, `600ms server required (measured ${timing.after}ms)`);

    for (const scenario of scenarios) {
        console.log(`\n== ${scenario.id}: ${scenario.method} @ ${scenario.location}`);
        const native = await runWindow(page, scenario, false);
        console.log(`  native ${native.xpPerHour.toLocaleString()} xp/hr (${native.gained} xp / ${Math.round(native.elapsedMs / 1000)}s)`);
        const tick = await runWindow(page, scenario, true);
        console.log(`  3-tick ${tick.xpPerHour.toLocaleString()} xp/hr (${tick.gained} xp / ${Math.round(tick.elapsedMs / 1000)}s) batches=${tick.batches.length} fallbacks=${tick.fallbacks} medianGap=${median(tick.rollGaps)}`);
        const ratio = native.xpPerHour > 0 ? Number((tick.xpPerHour / native.xpPerHour).toFixed(2)) : 0;
        console.log(`  ratio ${ratio}x`);

        if (scenario.threeTickWorks) {
            assert(tick.batches.length >= Math.max(2, Math.floor(RUN_MS / 2000)), `${scenario.id} ran 3-tick batches`);
            assert(median(tick.rollGaps) > 0 && median(tick.rollGaps) <= 3, `${scenario.id} median batch gap ${median(tick.rollGaps)} should be 3 ticks`);
            assert(tick.fallbacks <= Math.max(2, Math.floor(tick.batches.length / 4)), `${scenario.id} 3-tick fallbacks too high (${tick.fallbacks}/${tick.batches.length})`);
            assert(tick.xpPerHour > 0 && native.xpPerHour > 0, `${scenario.id} measured xp/hr in both modes`);
        } else {
            assert(tick.batches.length === 0, `${scenario.id} incompatible method did not start the 3-tick controller`);
            assert(tick.logs.some(line => line.includes('cannot hold the knife + log cycle')), `${scenario.id} logged the 3-tick fallback`);
        }
        results.push({
            id: scenario.id,
            method: scenario.method,
            location: scenario.location,
            spot: scenario.spot,
            threeTickWorks: scenario.threeTickWorks,
            native: { xpPerHour: native.xpPerHour, gained: native.gained, elapsedMs: native.elapsedMs },
            threeTick: {
                xpPerHour: tick.xpPerHour,
                gained: tick.gained,
                elapsedMs: tick.elapsedMs,
                batches: tick.batches.length,
                fallbacks: tick.fallbacks,
                medianGap: median(tick.rollGaps)
            },
            ratio
        });
    }

    const supportedResults = results.filter(r => r.threeTickWorks);
    assert.deepEqual(
        supportedResults.map(r => r.id),
        scenarios.filter(s => s.threeTickWorks).map(s => s.id)
    );
    if (supportedResults.length > 0) {
        const avgNative = supportedResults.reduce((sum, r) => sum + Number((r.native as { xpPerHour: number }).xpPerHour), 0) / supportedResults.length;
        const avgTick = supportedResults.reduce((sum, r) => sum + Number((r.threeTick as { xpPerHour: number }).xpPerHour), 0) / supportedResults.length;
        console.log(`average supported xp/hr: native ${Math.round(avgNative).toLocaleString()} → 3-tick ${Math.round(avgTick).toLocaleString()} (${(avgTick / avgNative).toFixed(2)}x)`);
        assert(avgTick > avgNative, `average 3-tick xp/hr ${Math.round(avgTick)} should beat native ${Math.round(avgNative)}`);
    }
    await mkdir(directory, { recursive: true });
    await page.screenshot({ path: `${directory}/fisher-three-tick-methods.png` });
    await writeFile(`${directory}/evidence.json`, JSON.stringify({
        status: 'pass',
        tickMs: timing.after,
        windowMs: RUN_MS,
        scenarios: results
    }, null, 2) + '\n');
    console.log('\nPASS', JSON.stringify({ tickMs: timing.after, scenarios: results.map(r => `${r.id}: ${r.ratio}x`) }));
} finally {
    await stopScript(page).catch(() => undefined);
    await logout(page).catch(() => undefined);
    await browser.close();
    client.cleanup();
}

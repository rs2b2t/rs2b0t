import type { Page } from 'playwright-core';

import { fail, setSettings } from './harness.js';
import type { PackApi } from './packFixture.js';

const WANT_BARS = 3;
const RUN_MS = 480_000;

export async function verifySuperheater(page: Page, staff: 'Fire battlestaff' | 'Staff of fire', screenshot: string): Promise<void> {
    const battlestaff = staff === 'Fire battlestaff';
    await setSettings(page, 'Superheater', { bar: 'Steel', natures: 50 });

    const before = await page.evaluate(() => {
        const s = (globalThis as typeof globalThis & PackApi).__rs2b0t.Skills;
        return { magic: s.xp('magic'), smithing: s.xp('smithing') };
    });
    await page.evaluate(() => {
        const g = globalThis as typeof globalThis & PackApi;
        const meta = g.rs2b0t.registry.get('Superheater');
        if (!meta) {
            throw new Error('Superheater not registered');
        }
        g.rs2b0t.runner.start(meta);
    });
    console.log(battlestaff
        ? 'Superheater started on Steel with a Fire battlestaff in the bank'
        : 'Superheater started on Steel with ore, coal, natures and a staff of fire banked');

    const deadline = Date.now() + RUN_MS;
    let bars = 0;
    let magicXp = 0;
    let smithXp = 0;
    let logs: string[] = [];
    while (Date.now() < deadline) {
        const snap = await page.evaluate(() => {
            const g = globalThis as typeof globalThis & PackApi;
            const s = g.__rs2b0t.Skills;
            return {
                logs: (g.rs2b0t.runner.ctx?.log ?? []).map(l => l.msg),
                state: g.rs2b0t.runner.state,
                bars: g.__rs2b0t.Inventory.items()
                    .filter(i => (i.name ?? '').toLowerCase() === 'steel bar')
                    .reduce((n, i) => n + Math.max(1, i.count), 0),
                magic: s.xp('magic'),
                smithing: s.xp('smithing')
            };
        });
        logs = snap.logs;
        bars = Math.max(bars, snap.bars);
        magicXp = snap.magic - before.magic;
        smithXp = snap.smithing - before.smithing;
        if (snap.state !== 'running') {
            if (battlestaff) await page.screenshot({ path: screenshot });
            fail(`script stopped early: ${logs.slice(-6).join(' | ')}`);
        }
        if (bars >= WANT_BARS && magicXp > 0 && smithXp > 0 && (!battlestaff || logs.some(msg => /wore Fire battlestaff/i.test(msg)))) {
            break;
        }
        await page.waitForTimeout(2000);
    }

    console.log('--- recent logs ---');
    for (const m of logs.slice(-20)) {
        console.log(`  ${m}`);
    }
    await page.screenshot({ path: screenshot });
    await page.evaluate(() => (globalThis as typeof globalThis & PackApi).rs2b0t.runner.stop('harness stop'));

    if (battlestaff && !logs.some(msg => /withdrawing Fire battlestaff/i.test(msg))) {
        fail('never logged withdrawing Fire battlestaff');
    }
    if (battlestaff && !logs.some(msg => /wore Fire battlestaff/i.test(msg))) {
        fail('never wielded the Fire battlestaff');
    }
    if (magicXp <= 0) {
        fail(`no magic XP in ${RUN_MS / 1000}s — Superheat Item never went off`);
    }
    if (smithXp <= 0) {
        fail('magic XP without smithing XP — the cast landed on nothing smeltable');
    }
    if (bars < WANT_BARS) {
        fail(`only ${bars} steel bar(s) made`);
    }
    console.log(battlestaff
        ? `PASS, Fire battlestaff wielded, ${bars} steel bars: magic +${magicXp}, smithing +${smithXp}`
        : `PASS, ${bars} steel bars from banked ore: magic +${magicXp}, smithing +${smithXp}`);
}

/**
 * East-Yanille magic axe XP bench.
 *
 * One login, maxed melee/prayer, the strength gear, super attack/strength and
 * AutoFighter. Each variant runs in the same camp, then prints a VARIANT line.
 *
 *   ENGINE_DIR=/home/shonc/rs2bot/Server/engine SECONDS=120 bun e2e/magic-axe-hut/bench.ts
 */
import assert from 'node:assert/strict';
import { deployIsolatedClient, launchBrowser, logout, setSettings, stopScript } from '../lib/harness.js';
import { cheatQuiet, clearChatDialogs, mainlandAccount, startScript, teleTo } from '../tutorial/harness.js';

const BASE = process.env.BASE ?? 'http://localhost:8888';
const SECONDS = Number(process.env.SECONDS ?? 120);
const SCRIPT = process.env.SCRIPT ?? 'MagicAxeHut';
const VARIANT_NAMES = (process.env.VARIANTS ?? 'same').split(',').map(s => s.trim()).filter(Boolean);
const SITE = process.env.SITE ?? 'Fire giant dungeon';
const SITES: Record<string, { spot: { x: number; z: number; level: number }; target: string }> = {
    'Fire giant dungeon': { spot: { x: 2578, z: 9896, level: 0 }, target: 'Fire giant' },
    'Magic axe hut': { spot: { x: 3191, z: 3960, level: 0 }, target: 'Magic axe' },
    'Taverley dungeon': { spot: { x: 2960, z: 9785, level: 0 }, target: 'Magic axe' }
};
const CAMP = SITES[SITE] ?? SITES['Magic axe hut'];
const SPOT = CAMP.spot;
const TARGET_NAME = CAMP.target;
const GEAR: readonly [string, string][] = [
    ['rune_scimitar', 'Rune scimitar'],
    ['amulet_of_strength', 'Amulet of strength'],
    ['viking_helmet_crush', 'Berserker helm'],
    ['death_climbingboots', 'Climbing boots'],
    ['klanks_gauntlets', "Klank's gauntlets"],
    ['monkrobetop', "Monk's robe"],
    ['monkrobebottom', "Monk's robe"]
];
const POTIONS: readonly [string, string][] = [
    ['4dose2attack', 'Super attack(4)'],
    ['4dose2strength', 'Super strength(4)']
];
const PRAYER_POTS: readonly [string, string][] = [
    ['4doseprayerrestore', 'Prayer potion(4)'],
    ['3doseprayerrestore', 'Prayer potion(3)'],
    ['2doseprayerrestore', 'Prayer potion(2)'],
    ['1doseprayerrestore', 'Prayer potion(1)']
];
const PRAYERS = ['Ultimate Strength', 'Incredible Reflexes', 'Protect from Melee'] as const;

type Sample = {
    tick: number;
    at: number;
    xp: number;
    prayer: number;
    hp: number;
    attack: number;
    strength: number;
    defence: number;
    kills: number;
    targets: number;
    nearest: number;
    tile: { x: number; z: number } | null;
    anim: number;
    inCombat: boolean;
    target: { index: number; health: number } | null;
};
type Proof = { samples: Sample[]; kills: number; stop(): void };

type Api = {
    __rs2b0t: {
        Skills: { xp(name: string): number; level(name: string): number; effective(name: string): number };
        Prayer: { points(): number; max(): number; active(name: string): boolean; set(name: string, on: boolean): Promise<boolean> };
        Inventory: {
            count(name: string): number;
            items(): Array<{ id: number; name: string | null; actions(): string[]; interact(op: string): unknown }>;
        };
        Game: { tick(): number; inCombat(): boolean };
        Npcs: { all(): Array<{ index: number; health: number; targetsMe(): boolean }> };
        Equipment: { equip(name: string): Promise<boolean>; items(): Array<{ name: string | null }> };
        Bank: {
            depositAllMatching(match: (name: string, id: number) => boolean): Promise<void>;
            close(): Promise<boolean>;
            count(name: string): number;
        };
    };
    rs2b0t: {
        host: { addTickListener(cb: () => void): () => void };
        reader: {
            npcs(): Array<{ index: number; name: string | null; health: number; distance: number }>;
            equipment(): Array<{ name: string | null }>;
            chat(count: number): Array<{ text: string }>;
            worldTile(): { x: number; z: number } | null;
            selfAnim(): number;
            selfFaceEntity(): number;
        };
    };
    __jsProof?: Proof;
};

async function installProbe(page: import('playwright-core').Page, targetName: string): Promise<void> {
    await page.evaluate(name => {
        const g = globalThis as never as Api;
        g.__jsProof?.stop();
        const proof: Proof = { samples: [], kills: 0, stop: () => {} };
        g.__jsProof = proof;
        let lastTick = -1;
        let live = new Set<number>();
        const observe = () => {
            const serverTick = g.__rs2b0t.Game.tick();
            const now = g.rs2b0t.reader.npcs().filter(n => n.name === name);
            const alive = new Set(now.map(n => n.index));
            for (const index of live) {
                if (!alive.has(index)) {
                    proof.kills++;
                }
            }
            live = alive;
            const mine = g.__rs2b0t.Skills.xp('attack') + g.__rs2b0t.Skills.xp('strength') + g.__rs2b0t.Skills.xp('defence');
            if (serverTick === lastTick) return;
            lastTick = serverTick;
            proof.samples.push({
                tick: serverTick,
                at: performance.now(),
                xp: mine,
                prayer: g.__rs2b0t.Prayer.points(),
                hp: g.__rs2b0t.Skills.effective('hitpoints'),
                attack: g.__rs2b0t.Skills.effective('attack'),
                strength: g.__rs2b0t.Skills.effective('strength'),
                defence: g.__rs2b0t.Skills.effective('defence'),
                kills: proof.kills,
                targets: now.length,
                nearest: now.length > 0 ? Math.min(...now.map(n => n.distance)) : -1,
                tile: g.rs2b0t.reader.worldTile(),
                anim: g.rs2b0t.reader.selfAnim(),
                inCombat: g.__rs2b0t.Game.inCombat(),
                target: (() => {
                    const face = g.rs2b0t.reader.selfFaceEntity();
                    const engaged = face >= 0 && face < 32768
                        ? g.__rs2b0t.Npcs.all().find(n => n.index === face)
                        : undefined;
                    return engaged ? { index: engaged.index, health: engaged.health } : null;
                })()
            });
        };
        const unsubscribe = g.rs2b0t.host.addTickListener(observe);
        proof.stop = () => unsubscribe();
        observe();
    }, targetName);
}

function summarize(proof: Proof) {
    const samples = proof.samples;
    const first = samples[0];
    const end = samples.at(-1);
    if (!first || !end) throw new Error('no samples');
    const ticks = end.tick - first.tick;
    const seconds = (end.at - first.at) / 1000;
    const gained = end.xp - first.xp;
    const xpPerTick = ticks > 0 ? gained / ticks : 0;
    const prayerDrops: Array<{ tick: number; from: number; to: number }> = [];
    for (let i = 1; i < samples.length; i++) {
        if (samples[i]!.prayer < samples[i - 1]!.prayer) {
            prayerDrops.push({ tick: samples[i]!.tick, from: samples[i - 1]!.prayer, to: samples[i]!.prayer });
        }
    }
    const kills = end.kills - first.kills;
    const deltas: number[] = [];
    for (let i = 1; i < samples.length; i++) {
        const delta = samples[i]!.xp - samples[i - 1]!.xp;
        if (delta > 0) {
            deltas.push(delta);
        }
    }
    const maxHit = deltas.length > 0 ? Math.max(...deltas) / 4 : 0;
    const meanHit = deltas.length > 0 ? deltas.reduce((n, d) => n + d, 0) / deltas.length / 4 : 0;
    const hitTicks: number[] = [];
    for (let i = 1; i < samples.length; i++) {
        if (samples[i]!.xp > samples[i - 1]!.xp) {
            hitTicks.push(samples[i]!.tick);
        }
    }
    const hitGaps = hitTicks.slice(1).map((tick, i) => tick - hitTicks[i]!);
    const worstGaps = hitTicks.slice(1).map((tick, i) => {
        const startTick = hitTicks[i]!;
        const window = samples.filter(s => s.tick >= startTick && s.tick <= tick);
        let walks = 0;
        let swings = 0;
        let noCombat = 0;
        for (let j = 1; j < window.length; j++) {
            const a = window[j - 1]!;
            const b = window[j]!;
            if (a.tile && b.tile && (a.tile.x !== b.tile.x || a.tile.z !== b.tile.z)) walks++;
            if (b.anim !== -1) swings++;
            if (!b.inCombat) noCombat++;
        }
        return {
            from: startTick,
            to: tick,
            ticks: tick - startTick,
            walks,
            swings,
            noCombat,
            minNearest: Math.min(...window.map(s => s.nearest)),
            maxNearest: Math.max(...window.map(s => s.nearest)),
            samples: window.map(s => ({
                tick: s.tick,
                xp: s.xp,
                thp: s.target?.health ?? -1,
                tile: s.tile,
                anim: s.anim === -1 ? 0 : 1,
                combat: s.inCombat ? 1 : 0
            }))
        };
    }).sort((a, b) => b.ticks - a.ticks).slice(0, 8);
    const walkTicks = samples.reduce((n, s, i) => {
        if (i === 0) return n;
        const p = samples[i - 1]!;
        return n + (p.tile && s.tile && (p.tile.x !== s.tile.x || p.tile.z !== s.tile.z) ? 1 : 0);
    }, 0);
    const swingTicks = samples.filter(s => s.anim !== -1).length;
    const noCombatTicks = samples.filter(s => !s.inCombat).length;
    let hpLost = 0;
    const hpDrops: Array<{ tick: number; from: number; to: number }> = [];
    for (let i = 1; i < samples.length; i++) {
        const before = samples[i - 1]!.hp;
        const after = samples[i]!.hp;
        if (after < before) {
            hpLost += before - after;
            hpDrops.push({ tick: samples[i]!.tick, from: before, to: after });
        }
    }
    return {
        ticks,
        seconds: Math.round(seconds),
        xpGained: gained,
        xpPerTick: Number(xpPerTick.toFixed(3)),
        idealXpHr: Math.round(xpPerTick * 6000),
        wallXpHr: seconds > 0 ? Math.round(gained / (seconds / 3600)) : 0,
        kills,
        xpKills: Number((gained / 200).toFixed(2)),
        hits: deltas.length,
        maxHit,
        meanHit: Number(meanHit.toFixed(2)),
        killsPerHour: seconds > 0 ? Number(((kills / seconds) * 3600).toFixed(1)) : 0,
        prayerStart: first.prayer,
        prayerEnd: end.prayer,
        prayerDrops,
        hpStart: first.hp,
        hpEnd: end.hp,
        hpMin: Math.min(...samples.map(s => s.hp)),
        hpLost,
        hpDrops,
        maxAttack: Math.max(...samples.map(s => s.attack)),
        maxStrength: Math.max(...samples.map(s => s.strength)),
        meanTargets: Number((samples.reduce((n, s) => n + s.targets, 0) / samples.length).toFixed(2)),
        meanNearest: Number((samples.reduce((n, s) => n + s.nearest, 0) / samples.length).toFixed(2)),
        walkTicks,
        swingTicks,
        noCombatTicks,
        hitGaps,
        worstGaps
    };
}

async function equipGear(page: import('playwright-core').Page): Promise<void> {
    for (const [debug] of GEAR) {
        await cheatQuiet(page, `give ${debug} 1`, 800);
    }
    await page.waitForTimeout(1000);
    const equipOne = async (name: string, count = 1): Promise<boolean> => {
        for (let attempt = 0; attempt < 4; attempt++) {
            const worn = await page.evaluate(() => {
                const g = globalThis as never as Api;
                return g.rs2b0t.reader.equipment().map(item => item.name);
            });
            if (worn.filter(n => n === name).length >= count) {
                return true;
            }
            const queued = await page.evaluate(n => {
                const g = globalThis as never as Api;
                const item = g.__rs2b0t.Inventory.items().find(entry => entry.name === n);
                if (!item) {
                    return false;
                }
                const op = item.actions().find(action => /wield|wear/i.test(action));
                if (!op) {
                    return false;
                }
                void item.interact(op);
                return true;
            }, name);
            if (!queued) {
                console.log('NOITEM', name);
                return false;
            }
            await page.waitForTimeout(1000);
        }
        return false;
    };
    for (const name of ['Rune scimitar', 'Amulet of strength', 'Berserker helm', 'Climbing boots', "Klank's gauntlets"]) {
        await equipOne(name);
    }
    await equipOne("Monk's robe", 1);
    await equipOne("Monk's robe", 2);
}

async function givePotions(page: import('playwright-core').Page): Promise<void> {
    // Why: a long run needs the boosts for the whole duration, not just the first 30 minutes.
    for (const [debug] of POTIONS) {
        await cheatQuiet(page, `give ${debug} 8`, 800);
    }
}

async function givePrayerPotions(page: import('playwright-core').Page): Promise<void> {
    for (const [debug] of PRAYER_POTS.slice(0, 1)) {
        await cheatQuiet(page, `give ${debug} 2`, 800);
    }
}

/** Seed the bank by giving to the pack, opening a booth and depositing. */
async function seedBank(
    page: import('playwright-core').Page,
    items: readonly (readonly [string, number])[]
): Promise<void> {
    for (const [item, count] of items) {
        await cheatQuiet(page, `give ${item} ${count}`, 300);
    }
    await cheatQuiet(page, '~bank', 1200);
    await page.evaluate(async () => {
        const g = globalThis as never as Api;
        await g.__rs2b0t.Bank.depositAllMatching(() => true);
        await g.__rs2b0t.Bank.close();
    });
    await page.waitForTimeout(800);
}

async function setPrayers(page: import('playwright-core').Page, on: boolean): Promise<void> {
    await page.evaluate(async ([names, want]) => {
        const g = globalThis as never as Api;
        for (const name of names) {
            if (g.__rs2b0t.Prayer.active(name) !== want) {
                await g.__rs2b0t.Prayer.set(name, want);
            }
        }
    }, [[...PRAYERS], on] as const);
}

async function main(): Promise<void> {
    const tag = `jsb-${Date.now().toString(36).slice(-5)}`;
    const client = deployIsolatedClient(tag);
    const browser = await launchBrowser();
    const page = await browser.newPage();
    try {
        await mainlandAccount(page, BASE, tag, client.page);
        for (const stat of ['attack', 'strength', 'defence', 'hitpoints', 'prayer']) {
            await cheatQuiet(page, `setstat ${stat} 99`, 400);
        }
        await clearChatDialogs(page, 'stat fixture');
        await cheatQuiet(page, '~completequests', 800);
        for (const [varp, value] of [['zanaris', 6], ['viking', 10], ['death_equiproom', 80]] as const) {
            await cheatQuiet(page, `setvar ${varp} ${value}`, 600);
        }
        for (const stat of ['attack', 'strength', 'defence', 'hitpoints', 'prayer']) {
            await cheatQuiet(page, `setstat ${stat} 99`, 300);
        }
        await cheatQuiet(page, '~clearinv', 800);
        await equipGear(page);
        await givePotions(page);
        const worn = await page.evaluate(() => {
            const g = globalThis as never as Api;
            return g.rs2b0t.reader.equipment().map(item => item.name);
        });
        console.log('GEAR', JSON.stringify(worn));
        for (const [name, count] of [['Rune scimitar', 1], ['Amulet of strength', 1], ['Berserker helm', 1], ['Climbing boots', 1], ["Klank's gauntlets", 1], ["Monk's robe", 2]] as const) {
            assert.equal(worn.filter(item => item === name).length, count, `missing ${name}`);
        }
        assert(await teleTo(page, SPOT, 2, 30_000), 'teleport to the magic axe hut');

        for (const variant of VARIANT_NAMES) {
            const start = Date.now();
            await stopScript(page).catch(() => undefined);
            for (const stat of ['attack', 'strength', 'defence', 'hitpoints', 'prayer']) {
                await cheatQuiet(page, `setstat ${stat} 99`, 300);
            }
            await cheatQuiet(page, '~clearinv', 800);
            const isBank = variant === 'bank';
            if (isBank) {
                await seedBank(page, [
                    ['3dose2attack', 2],
                    ['3dose2strength', 2],
                    ['4doseprayerrestore', 2],
                    ['shark', 8]
                ]);
            } else {
                await givePotions(page);
                if (variant === 'always') {
                    await givePrayerPotions(page);
                }
            }
            await setPrayers(page, false);
            const flick = variant === 'same' || variant === 'spec'
                ? 'Same tick'
                : variant === 'two'
                    ? 'Two-tick'
                    : variant === 'protect'
                        ? 'Protect'
                        : variant === 'always' || variant === 'bank'
                            ? 'Always'
                            : 'Off';
            const isBankVariant = variant === 'bank';
            if (SCRIPT === 'MagicAxeHut') {
                await setSettings(page, 'MagicAxeHut', {
                    spot: SITE,
                    leashRadius: 6,
                    roamRadius: 12,
                    meleeStyle: 'minimum',
                    useSpecial: variant === 'spec',
                    usePotions: variant !== 'none',
                    prayerFlick: isBankVariant ? 'Always' : flick,
                    banking: isBankVariant ? 'Ardougne' : 'Off',
                    food: isBankVariant ? 'Shark' : 'Off',
                    foodWithdraw: 6,
                    eatAtHp: 50,
                    superWithdraw: 2,
                    prayerWithdraw: 1,
                    diagnostics: variant === 'protect' && process.env.DIAG === '1'
                });
            } else {
                await setSettings(page, 'AutoFighter', {
                    target: TARGET_NAME,
                    spot: 'Start position',
                    leashRadius: 12,
                    combatStyle: 'melee',
                    meleeStyle: 'minimum',
                    useSpecial: variant === 'spec',
                    usePotions: variant !== 'none',
                    prayerFlick: flick,
                    food: '',
                    foodWithdraw: 0,
                    panicHp: 0,
                    banking: 'None',
                    buryBones: false,
                    buryBigBones: false,
                    solveClues: false
                });
            }
            if (variant === 'always') {
                await setPrayers(page, true);
            }
            await installProbe(page, TARGET_NAME);
            await startScript(page, SCRIPT);
            await page.waitForTimeout(SECONDS * 1000);
            const proof = await page.evaluate(() => {
                const g = globalThis as never as Api;
                g.__jsProof!.stop();
                return { samples: g.__jsProof!.samples, kills: g.__jsProof!.kills };
            });
            const summary = summarize({ ...proof, stop: () => {} });
            console.log('VARIANT', JSON.stringify({ script: SCRIPT, variant, flick, elapsed: Math.round((Date.now() - start) / 1000), ...summary }));
            if (process.env.LOG === '1') {
                const log = await page.evaluate(() => {
                    const g = globalThis as never as { rs2b0t: { runner: { ctx?: { log: { msg: string }[] } } } };
                    return (g.rs2b0t.runner.ctx?.log ?? []).slice(-400).map(entry => entry.msg);
                });
                console.log('LOG', JSON.stringify(log));
            }
        }
    } finally {
        await stopScript(page).catch(() => undefined);
        await setPrayers(page, false).catch(() => undefined);
        await logout(page).catch(() => undefined);
        await browser.close();
        client.cleanup();
    }
}

if (import.meta.main) {
    main().catch(error => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    });
}

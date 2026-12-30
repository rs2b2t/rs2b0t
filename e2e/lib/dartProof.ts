import { mkdir } from 'node:fs/promises';
import type { Page } from 'playwright-core';

import { assertIsolatedBase, count, DART, resetDartWorld, SERVER_TICK_MS, snapshot, startDartFixture, WRONG_AMMO, type DartFixture, type Snapshot, type Tile } from './dartFixture.js';
import { launchBrowser, parseArgs } from './harness.js';
import { attestServedBundle, fail } from './liveFixture.js';

interface BankRestock {
    at: number;
    withdrawnLog: string;
    equippedLog?: string;
    worn: number;
    tile: Tile | null;
}

interface FieldCombat {
    at: number;
    tile: Tile;
    wornDarts: number;
    rangedXp: number;
    targets: Snapshot['npcs'];
}

interface Evidence {
    initial: Snapshot;
    final: Snapshot;
    bundleSha256: string;
    username: string;
    bankRestock: BankRestock;
    fieldCombat: FieldCombat | null;
    validAttacks: Snapshot['attacks'];
    reachedField: boolean;
    sawWornDecrease: boolean;
}

interface DartScenario extends DartFixture {
    base: string;
    minutes: number;
    userPrefix: string;
    target: string;
    inField(tile: Tile | null): boolean;
    observe(state: Snapshot, worn: number, bankRestock: BankRestock | null, sawWornDecrease: boolean): boolean;
    report(evidence: Evidence): { proof: Record<string, unknown>; overlay: string[]; messages?: string[] };
}

async function addProofOverlay(page: Page, script: string, details: string[]): Promise<void> {
    await page.evaluate(
        ({ lines, name }) => {
            const id = `${name.toLowerCase()}-dart-proof`;
            document.querySelector('#' + id)?.remove();
            const frame = document.createElement('div');
            frame.id = id;
            Object.assign(frame.style, {
                position: 'fixed',
                inset: '0',
                border: '6px solid #20d35a',
                boxSizing: 'border-box',
                pointerEvents: 'none',
                zIndex: '2147483647'
            });
            const panel = document.createElement('div');
            Object.assign(panel.style, {
                position: 'absolute',
                left: '18px',
                top: '18px',
                maxWidth: '610px',
                padding: '14px 18px',
                color: '#eaffef',
                background: 'rgba(3, 20, 8, 0.92)',
                border: '2px solid #20d35a',
                borderRadius: '8px',
                font: '16px/1.45 monospace',
                whiteSpace: 'pre-line'
            });
            const title = document.createElement('strong');
            title.textContent = `PASS · ${name} Bronze darts · real local E2E`;
            title.style.color = '#52ff85';
            panel.append(title, document.createElement('br'), document.createTextNode(lines.join('\n')));
            frame.append(panel);
            document.body.append(frame);
        },
        { lines: details, name: script }
    );
}

export function dartRestock(state: Pick<Snapshot, 'logs' | 'tile'>, worn: number, recovery: boolean): BankRestock | null {
    if (worn <= 0) return null;
    const combined = state.logs.find(line => /withdrew \d+ Bronze dart — \d+ equipped/i.test(line.msg));
    const withdrawn = recovery ? state.logs.find(line => /withdrew \d+ Bronze dart/i.test(line.msg)) : combined;
    const equipped = combined ?? state.logs.find(line => /equipped Bronze dart — \d+ ready/i.test(line.msg));
    if (!withdrawn || !equipped) return null;
    if (state.logs.some(line => line.msg.includes(`withdrew and wielded ${DART.name}`))) {
        fail('dart was withdrawn once as a durable weapon before the projectile restock');
    }
    console.log(`BANK PASS: ${withdrawn.msg}${recovery ? '; ' + equipped.msg : ''}`);
    return { at: Date.now(), withdrawnLog: withdrawn.msg, ...(recovery ? { equippedLog: equipped.msg } : {}), worn, tile: state.tile };
}

export async function runDartProof(scenario: DartScenario): Promise<void> {
    const { script, target, inField } = scenario;
    const { base, minutes } = parseArgs(process.argv.slice(2), scenario);
    const baseUrl = assertIsolatedBase(base, minutes);
    const username = `${scenario.userPrefix}${Date.now().toString(36).slice(-7)}`;
    const recovery = script === 'RockCrab';
    const fieldName = recovery ? 'natural Rock Crab' : target;
    const slug = `${script.toLowerCase()}-dart`;
    const screenshotPath = `screenshots/${slug}-e2e.png`;
    const proofPath = `out/${slug}-proof.json`;
    const failurePath = `out/${slug}-failure.png`;
    const bundleSha256 = await attestServedBundle(baseUrl);
    await mkdir('out', { recursive: true });
    await mkdir('screenshots', { recursive: true });

    const browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
    const pageErrors: string[] = [];
    page.on('pageerror', error => {
        pageErrors.push(error.stack ?? error.message);
        console.error(`PAGEERROR: ${error.stack ?? error.message}`);
    });
    page.on('requestfailed', request => {
        console.error(`REQUEST FAILED: ${request.url()} — ${request.failure()?.errorText ?? 'unknown'}`);
    });

    let finalSnapshot: Snapshot | null = null;
    let proofWritten = false;
    try {
        const { initial, bankBefore, socketUrls } = await startDartFixture(page, baseUrl, username, scenario);
        const startedAt = Date.now();
        const deadline = startedAt + minutes * 60_000;
        let lastLogTime = 0;
        let lastSnapshotLog = 0;
        let bankRestock: BankRestock | null = null;
        let fieldCombat: FieldCombat | null = null;
        let reachedField = false;
        let sawWornDecrease = false;

        while (Date.now() < deadline) {
            const state = await snapshot(page);
            finalSnapshot = state;
            for (const line of state.logs) {
                if (line.time > lastLogTime) console.log(`[${line.level}] ${line.msg}`);
                lastLogTime = Math.max(lastLogTime, line.time);
            }
            if (state.runner === 'crashed') fail(`${script} crashed: ${state.crash ?? JSON.stringify(state.logs.slice(-40))}`);
            if (state.runner === 'stopped') fail(`${script} stopped before proof: ${JSON.stringify(state.logs.slice(-40))}`);
            if (Date.now() - lastSnapshotLog >= 10_000) {
                lastSnapshotLog = Date.now();
                console.log(
                    `STATE: ${JSON.stringify({
                        tile: state.tile,
                        status: state.status,
                        inCombat: state.inCombat,
                        worn: count(state.worn, DART.name),
                        rangedXp: state.rangedXp,
                        npcs: state.npcs.filter(npc => recovery || /moss/i.test(npc.name ?? '')).map(npc => ({ name: npc.name, health: npc.health, tile: npc.tile })),
                        loop: `${state.loopCount}/${state.loopInFlight ? 'busy' : 'idle'}/${state.waiters}w`
                    })}`
                );
            }

            const worn = count(state.worn, DART.name);
            const targets = state.npcs.filter(npc => npc.name === target && npc.health > 0 && inField(npc.tile));
            if (!fieldCombat && state.inCombat && state.tile && inField(state.tile) && worn > 0 && targets.length > 0) {
                fieldCombat = { at: state.at, tile: state.tile, wornDarts: worn, rangedXp: state.rangedXp, targets };
                console.log(`COMBAT OBSERVED: ${targets.length} ${fieldName}(s), ${worn} ${DART.name} worn, Ranged XP ${state.rangedXp}`);
            }
            bankRestock ??= dartRestock(state, worn, recovery);
            reachedField ||= inField(state.tile) && state.npcs.some(npc => npc.name === target || (recovery && npc.name === 'Rocks'));
            if (bankRestock && worn < bankRestock.worn) sawWornDecrease = true;
            const ready = scenario.observe(state, worn, bankRestock, sawWornDecrease);
            const validAttack = state.attacks.some(event => event.name === target && count(event.worn, DART.name) > 0 && count(event.worn, WRONG_AMMO) === 0);
            const validCombat = validAttack || fieldCombat !== null;
            const rangedProgress = state.rangedXp > initial.rangedXp;
            const noWrongGear = count(state.inventory, WRONG_AMMO) === 0 && count(state.worn, WRONG_AMMO) === 0;

            if (bankRestock && reachedField && validCombat && rangedProgress && sawWornDecrease && noWrongGear && ready) break;
            await page.waitForTimeout(250);
        }

        const final = finalSnapshot ?? (await snapshot(page));
        const validAttacks = final.attacks.filter(event => event.name === target && count(event.worn, DART.name) > 0);
        if (!bankRestock) fail(`no verified bank restock/equip: ${JSON.stringify(final.logs.slice(-80))}`);
        if (!reachedField) fail(`never reached the ${fieldName} field: ${JSON.stringify(final.tile)}`);
        if (validAttacks.length === 0 && fieldCombat === null) {
            fail(`no ${fieldName} combat was observed with Bronze darts equipped: ${JSON.stringify(final.attacks)}`);
        }
        if (final.rangedXp <= initial.rangedXp) fail(`Ranged XP did not increase (${initial.rangedXp} -> ${final.rangedXp})`);
        if (!sawWornDecrease) fail(`worn Bronze darts never decreased from ${bankRestock.worn}`);

        const report = scenario.report({ initial, final, bundleSha256, username, bankRestock, fieldCombat, validAttacks, reachedField, sawWornDecrease });
        if (count(final.inventory, WRONG_AMMO) > 0 || count(final.worn, WRONG_AMMO) > 0) {
            fail(`${WRONG_AMMO} was used despite the dart loadout`);
        }
        if (pageErrors.length > 0) fail(`${pageErrors.length} browser page error(s): ${pageErrors.join('\n')}`);

        const proof = {
            generatedAt: new Date().toISOString(),
            result: 'PASS',
            base: baseUrl.origin,
            username,
            bundleSha256,
            gameSockets: socketUrls,
            serverTickMs: SERVER_TICK_MS,
            elapsedMs: Date.now() - startedAt,
            fixture: {
                initialTile: initial.tile,
                ...(recovery ? { initialInventory: initial.inventory, initialEquipment: initial.worn } : {}),
                bank: bankBefore.items,
                configuredWeapon: DART.name,
                deliberatelyMismatchedBowAmmo: WRONG_AMMO
            },
            bankRestock,
            ...report.proof
        };
        const save = async () => {
            await Bun.write(proofPath, JSON.stringify(proof, null, 2));
            proofWritten = true;
        };
        if (!recovery) await save();
        await addProofOverlay(page, script, report.overlay);
        await page.screenshot({ path: screenshotPath, fullPage: true });
        if (recovery) {
            await save();
            for (const line of report.messages ?? []) console.log(line);
            console.log(`PASS: proof=${proofPath}; screenshot=${screenshotPath}`);
        } else {
            console.log(`PASS: ${script} Bronze darts E2E (${Math.round((Date.now() - startedAt) / 1000)}s)`);
            console.log(`  proof: ${proofPath}`);
            console.log(`  screenshot: ${screenshotPath}`);
        }
    } catch (error) {
        await page
            .screenshot({ path: failurePath, fullPage: true })
            .then(() => {
                if (!recovery) console.error(`failure screenshot: ${failurePath}`);
            })
            .catch(() => undefined);
        if (!proofWritten && (recovery || finalSnapshot)) {
            const failed = recovery ? { base: baseUrl.origin, username, bundleSha256, error: error instanceof Error ? (error.stack ?? error.message) : String(error), finalSnapshot } : { error: String(error), final: finalSnapshot };
            const write = Bun.write(proofPath, JSON.stringify({ generatedAt: new Date().toISOString(), result: 'FAIL', ...failed }, null, 2));
            if (recovery) await write.catch(() => undefined);
            else await write;
        }
        throw error;
    } finally {
        try {
            if (recovery) await resetDartWorld(page);
        } finally {
            await browser.close();
        }
    }
}

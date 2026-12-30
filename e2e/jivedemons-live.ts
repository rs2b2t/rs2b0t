/** Live proof for JiveDemons at the Taverley Dungeon black demons: --style --minutes --dusty --tick --no-starve.
 *  Why: combat.ts and supply.ts carry no unit tests because every function in them drives a live client, so this run is the only proof either of them holds in the pocket past the blue lair. */

// Usage: HEADED=1 bun e2e/jivedemons-live.ts [--base url] [--style mage|range] [--minutes n] [--tick ms] [--dusty] [--no-starve]
import type { BankSeedItem } from './tutorial/harness.js';
import { finalState, openJiveRun, seedCombat, startCombat, type RunArgs } from './lib/jiveHarness.js';
import { assertRunning, BANK_READ_LINE, checkBudget, checkpoints, StarveCheck, verifyDustyKey } from './lib/jiveMilestones.js';
import { inBox, samePoint, sample, type Box, type DemonProbe as Probe, type DemonSample as Sample, type Point } from './lib/jiveSample.js';
import { fail } from './lib/liveFixture.js';
import { demonExposure, type NonTargetAttacker } from './jivedemons-exposure.js';

type Style = 'mage' | 'range';
const STYLES: Style[] = ['mage', 'range'];

interface Args extends RunArgs {
    style: Style;
    dusty: boolean;
}

function parse(argv: readonly string[]): Args {
    const out: Args = {
        base: process.env.BASE ?? 'http://localhost:8890',
        user: `jm${Date.now().toString(36).slice(-6)}`,
        style: 'range',
        minutes: 20,
        tickMs: 0,
        dusty: false,
        starve: true,
        deploy: true
    };
    for (let i = 0; i < argv.length; i++) {
        const flag = argv[i];
        if (flag === '--no-deploy') { out.deploy = false; continue; }
        if (flag === '--no-starve') { out.starve = false; continue; }
        if (flag === '--dusty') { out.dusty = true; continue; }
        const value = argv[++i];
        if (value === undefined) { break; }
        if (flag === '--base') { out.base = value; }
        else if (flag === '--user') { out.user = value; }
        else if (flag === '--style') { out.style = value as Style; }
        else if (flag === '--minutes') { out.minutes = Number(value); }
        else if (flag === '--tick') { out.tickMs = Number(value); }
    }
    if (!STYLES.includes(out.style)) { fail(`--style takes ${STYLES.join(', ')}, got '${out.style}'`); }
    if (!Number.isFinite(out.minutes) || out.minutes <= 0) { fail(`--minutes takes a positive number, got '${out.minutes}'`); }
    return out;
}

const args = parse(process.argv.slice(2));

// Why: sites.ts is not on the harness ABI, so the three area boxes and the safespots are mirrored here and a drift in either copy shows up as a failed milestone rather than a silent pass.
const BLUE: Box = { minX: 2888, maxX: 2923, minZ: 9769, maxZ: 9816, level: 0 };
const POCKET: Box = { minX: 2850, maxX: 2880, minZ: 9762, maxZ: 9797, level: 0 };
const CORRIDOR: Box = { minX: 2874, maxX: 2899, minZ: 9762, maxZ: 9775, level: 0 };
const AREA: Box[] = [BLUE, POCKET, CORRIDOR];
const SAFESPOTS: Point[] = [{ x: 2856, z: 9786, level: 0 }, { x: 2857, z: 9786, level: 0 }, { x: 2855, z: 9786, level: 0 }];
const BANK: Point = { x: 2946, z: 3369, level: 0 };

const DUSTY_ID = 1590;
const JAIL_KEY_ID = 1591;
const TARGET = 'Black Demon';
const BLUE_DRAGON = 'Blue dragon';
const FOOD = { debug: 'lobster', name: 'Lobster' };
const LOBSTER_HEAL = 12;
const PACK_FOOD = 20;
const PANIC_PCT = 30;

const LEVELS: [string, number][] = [['attack', 75], ['strength', 75], ['defence', 75], ['hitpoints', 99], ['ranged', 85], ['magic', 80]];

const POLL_MS = 750;
const KEY_MS = 900_000;
const GATE_MS = 480_000;
const POCKET_MS = 300_000;
const SPOT_MS = 300_000;
const KILL_MS = 600_000;
const BANK_MS = 900_000;
const SOAK_MS = 120_000;

const PROOF_PATH = 'out/jivedemons-proof.json';
const SHOT_PATH = 'out/jivedemons-live.png';

interface Kit {
    pack: readonly (readonly [string, string, number])[];
    bank: readonly BankSeedItem[];
    settings: Record<string, string | number | boolean>;
}

const LOOT = ['Coins', 'Rune chainbody', 'Rune med helm', 'Blood rune', 'Law rune', 'Chaos rune', 'Herb', 'Uncut diamond', 'Uncut ruby', 'Uncut emerald', 'Uncut sapphire'];

const COMMON_BANK: BankSeedItem[] = [
    { debugName: FOOD.debug, displayName: FOOD.name, qty: 400 },
    { debugName: 'lawrune', displayName: 'Law rune', qty: 200 },
    { debugName: 'airrune', displayName: 'Air rune', qty: 20_000 },
    { debugName: 'waterrune', displayName: 'Water rune', qty: 200 }
];

// Why: the pack starts stocked so the first task is the key leg rather than a restock, which is what makes "one bank stop for a cold key" a number worth counting.
// Why: it starts with no escape runes and the demon table carries no Water rune, so the first exit out of the lair is the gate walk-out assertion rather than a teleport paid for with a looted Law rune.
function kitFor(style: Style): Kit {
    const common = { foodWithdraw: PACK_FOOD, panicHp: PANIC_PCT, foodReserve: 4, healTo: 90, site: 'taverley-black-demon', teleStock: 2, bankCommonJunk: false, loot: LOOT.join(', '), logDetail: 'Verbose' };
    if (style === 'mage') {
        return {
            pack: [['staff_of_fire', 'Staff of fire', 1], ['airrune', 'Air rune', 600], ['chaosrune', 'Chaos rune', 300], [FOOD.debug, FOOD.name, PACK_FOOD]],
            bank: [...COMMON_BANK, { debugName: 'staff_of_fire', displayName: 'Staff of fire', qty: 1 }, { debugName: 'chaosrune', displayName: 'Chaos rune', qty: 5000 }],
            settings: { ...common, combatStyle: 'mage', staff: 'Staff of fire', spell: 'Fire Bolt', runesWithdraw: 150, runeBuffer: 300 }
        };
    }
    return {
        pack: [['magic_shortbow', 'Magic shortbow', 1], ['rune_arrow', 'Rune arrow', 500], [FOOD.debug, FOOD.name, PACK_FOOD]],
        bank: [...COMMON_BANK, { debugName: 'magic_shortbow', displayName: 'Magic shortbow', qty: 1 }, { debugName: 'rune_arrow', displayName: 'Rune arrow', qty: 5000 }],
        settings: { ...common, combatStyle: 'range', bow: 'Magic shortbow', ammo: 'Rune arrow', rangeStyle: 'rapid', ammoWithdraw: 500 }
    };
}

const kit = kitFor(args.style);
const WIELDED = String(kit.settings['bow'] ?? kit.settings['staff'] ?? '');
const bankSeed: BankSeedItem[] = args.dusty
    ? [...kit.bank, { debugName: 'dusty_key', displayName: 'Dusty key', qty: 1 }]
    : [...kit.bank];

function inLair(t: Point | null): boolean {
    return AREA.some(b => inBox(t, b));
}

function inPocket(t: Point | null): boolean {
    return inBox(t, POCKET);
}

function onSafespot(t: Point | null): boolean {
    return SAFESPOTS.some(spot => samePoint(t, spot));
}

interface HpDrop { at: number; from: number; to: number; adults: number; tile: Point | null; was: Point | null; bothEnds: boolean; eitherEnd: boolean; harness: boolean; explained: number; unexplained: number; cleanInterval: boolean; reasons: string[]; nonTargetAttackers: NonTargetAttacker[] }
interface ExcludedInterval { fromMs: number; toMs: number; reasons: string[]; nonTargetAttackers: NonTargetAttacker[]; bothEnds: boolean }
interface BlueRoll { seen: number; nearest: number; offPocket: number }

const run = await openJiveRun('jm', args, PROOF_PATH, SHOT_PATH);
const { page, t0, bundleSha256, pageErrors } = run;
const { met, stamp, mark, freshLogs, verify } = checkpoints(t0);
const starve = new StarveCheck(t0, LOBSTER_HEAL, PANIC_PCT, run.send);
const hpDrops: HpDrop[] = [];
const violations: HpDrop[] = [];
const excludedIntervals: ExcludedInterval[] = [];
const blueRoll = new Map<number, BlueRoll>();

let last: Sample | null = null;
let finalSample: Sample | null = null;
let bankOpens = 0;
let bankReads = 0;
let jailerFights = 0;
let jailKeyPickups = 0;
let deaths = 0;
let bothEndsDrops = 0;
let engagingLines = 0;
let coinLoots = 0;
let ashLoots = 0;
let arrowLoots = 0;
let waitingPolls = 0;
let safespotMs = 0;
let lairMs = 0;
let tripsAtKill = -1;
let tripsAtWalkOut = -1;
let walkOutTile: Point | null = null;
let walkOutSaid = false;
let outOfLairSaid = false;
let stopRequested = false;
const requestStop = (): void => { stopRequested = true; };
process.on('SIGUSR2', requestStop);
console.log(`harness pid ${process.pid}: SIGUSR2 stops with proof and logout`);

const blueFacing = (): { index: number; seen: number; nearest: number; offPocket: number }[] =>
    [...blueRoll.entries()].map(([index, roll]) => ({ index, ...roll }));

try {
    await run.login(`a ${args.style} run of ${args.minutes} minutes${args.dusty ? ' with a banked Dusty key' : ''}`);

    await seedCombat(page, BANK, bankSeed, kit.pack, LEVELS);
    await startCombat(page, 'JiveDemons', kit.settings, BANK, 'Falador bank');
    console.log(`JiveDemons started; watching the key, the gate, the pocket, the safespot at ${SAFESPOTS[0].x},${SAFESPOTS[0].z}, a kill and a bank trip`);

    const probe: Probe = { dustyId: DUSTY_ID, jailKeyId: JAIL_KEY_ID, food: FOOD.name, law: 'Law rune', target: TARGET, blue: BLUE_DRAGON };
    const chain: [string, number][] = [['key', KEY_MS], ['gate', GATE_MS], ['pocket', POCKET_MS], ['safespot', SPOT_MS], ['kill', KILL_MS], ['banktrip', BANK_MS]];
    // Why: the dragons harness once passed a run of 2 kills and 0 pickups because the drops rotted inside the fight call, so a pickup reaching the pack is required here too.
    const required = ['key', 'gate', 'pocket', 'safespot', 'kill', 'banktrip', 'walkout', 'wielded', 'loot', args.dusty ? 'bankedkey' : 'coldkey', 'hpheld'];
    // Why: only the bow leaves anything of its own on the floor, so the arrows-come-home claim is a range claim.
    if (args.style === 'range') { required.push('arrows'); }
    if (args.starve) { required.push('starvebank'); }

    const deadline = t0 + args.minutes * 60_000;
    let lastState = 0;

    while (Date.now() < deadline) {
        if (stopRequested) { fail('stopped by harness SIGUSR2'); }
        const s = await sample(page, probe);
        finalSample = s;
        const elapsed = Date.now() - t0;

        for (const line of freshLogs(s.logs)) {
            if (/^engaging black demon /i.test(line.msg)) { engagingLines++; }
            if (/^looted Coins$/i.test(line.msg)) { coinLoots++; }
            if (/^looted Ashes$/i.test(line.msg)) { ashLoots++; }
            if (/^looted Rune arrow$/i.test(line.msg)) { arrowLoots++; mark('arrows', 'the arrows it fired came home'); }
            if (line.msg.includes(BANK_READ_LINE)) { bankReads++; }
            if (/Walking out through the gate instead/i.test(line.msg)) { walkOutSaid = true; }
            if (/^out of the dragon lair/i.test(line.msg)) { outOfLairSaid = true; }
        }

        assertRunning(s);
        if (s.bankOpen && !(last?.bankOpen ?? false)) { bankOpens++; }
        if (/fighting the Jailer/i.test(s.status) && !/fighting the Jailer/i.test(last?.status ?? '')) { jailerFights++; }
        if (s.jailKey > 0 && (last?.jailKey ?? 0) === 0) { jailKeyPickups++; }
        if (s.died && !(last?.died ?? false)) { deaths++; fail(`the bot died at ${s.tile?.x},${s.tile?.z}, on ${last?.hp ?? s.hp}/${s.maxHp} hp the poll before`); }
        if (/waiting for black demon \d+ to close/i.test(s.status)) { waitingPolls++; }

        if (last !== null) {
            const step = s.at - last.at;
            if (inLair(s.tile)) { lairMs += step; }
            const fell = Math.max(0, last.hp - s.hp);
            const explained = starve.explain(fell, elapsed);
            const exposure = demonExposure(last, s, SAFESPOTS, fell - explained);
            safespotMs += exposure.heldMs;
            if (!exposure.clean) {
                excludedIntervals.push({ fromMs: last.at - t0, toMs: s.at - t0, reasons: exposure.reasons, nonTargetAttackers: exposure.attackers, bothEnds: exposure.bothEnds });
                if (last.nonTargetAttackers.length === 0 && s.nonTargetAttackers.length > 0) {
                    console.log(`${stamp()} EXPOSURE EXCLUDED: ${JSON.stringify(s.nonTargetAttackers)}`);
                }
            }
            if (s.hp < last.hp) {
                const drop: HpDrop = {
                    at: elapsed, from: last.hp, to: s.hp, adults: s.adults, tile: s.tile, was: last.tile,
                    bothEnds: exposure.bothEnds,
                    eitherEnd: exposure.eitherEnd,
                    harness: explained > 0, explained, unexplained: fell - explained,
                    cleanInterval: exposure.clean,
                    reasons: [...exposure.reasons, ...(explained > 0 ? ['harness-hit'] : []),
                        ...(exposure.clean && fell > explained ? [exposure.bothEnds ? 'unexplained-safespot' : 'travel'] : [])],
                    nonTargetAttackers: exposure.attackers
                };
                hpDrops.push(drop);
                if (drop.bothEnds) { bothEndsDrops++; }
                // Why: only a safespot at both ends says the tile failed; either-end fires on every hit taken walking off to loot or to bank, which the run has to do, and nothing in the sample tells that apart from a hit that landed on the tile.
                if (exposure.violation) {
                    violations.push(drop);
                    fail(`HP FELL ON A CLEAN SAFESPOT: ${JSON.stringify(drop)}`);
                }
                if (!exposure.clean) { console.log(`${stamp()} HP DROP EXCLUDED: ${JSON.stringify(drop)}`); }
                if (drop.harness) { console.log(`${stamp()} the harness's own ~hit accounts for ${explained} of the ${fell} hp drop at ${s.tile?.x},${s.tile?.z}, leaving ${drop.unexplained}`); }
            }
        }

        // Why: the walk in crosses the blue lair and a three-tile passage at 2893..2896,9792..9794 an adult can stand in, and blues aggress within four tiles, so a blue facing us is recorded as the hazard the walk is expected to survive rather than asserted on.
        for (const blue of s.blues.filter(b => b.aims)) {
            const roll = blueRoll.get(blue.index) ?? { seen: 0, nearest: 99, offPocket: 0 };
            roll.seen++;
            roll.nearest = Math.min(roll.nearest, blue.dist);
            if (!inPocket(s.tile)) { roll.offPocket++; }
            if (roll.seen === 1) { console.log(`${stamp()} WARNING: ${BLUE_DRAGON} ${blue.index} is facing us at d=${blue.dist} from ${s.tile?.x},${s.tile?.z}${inPocket(s.tile) ? ' inside the pocket' : ''}`); }
            blueRoll.set(blue.index, roll);
        }

        // Why: killJailer is skipped whenever the Jail key is already held, so a Jail key arriving twice is what a per-retry re-kill looks like from out here, and the status transition alone would miss a retry that never changed it.
        // Why: Bank.isOpen() is sampled every 750ms and the booth the harness starts on opens and shuts inside one interval, so the bank stop is proved by the line acquireKey logs rather than by a counted transition.
        if (s.dusty > 0 && !met['key']) {
            verifyDustyKey(args.dusty, s.keyState, { bankReads, bankOpens, jailerFights, jailKeyPickups }, mark);
        }
        if (inLair(s.tile)) { mark('gate', `inside the lair at ${s.tile?.x},${s.tile?.z}`); }
        if (inPocket(s.tile)) { mark('pocket', `inside the demon pocket at ${s.tile?.x},${s.tile?.z}`); }
        if (samePoint(s.tile, SAFESPOTS[0])) { mark('safespot', `standing on safespot 0 itself at ${SAFESPOTS[0].x},${SAFESPOTS[0].z}`); }
        if (WIELDED !== '' && s.worn.includes(WIELDED)) { mark('wielded', `${WIELDED} is worn`); }
        if (s.kills > 0 && met['wielded'] === undefined) { fail(`a kill landed with no ${WIELDED} worn, only ${s.worn.filter(w => w !== '?').join('/') || 'nothing'}`); }
        if (s.looted > 0) { mark('loot', `${s.looted} pickup(s) reached the pack after ${s.kills} kill(s)`); }
        if (s.kills > 0) {
            if (tripsAtKill < 0) { tripsAtKill = s.trips; }
            mark('kill', `${s.kills} black demon(s) down after ${engagingLines} engage line(s) and ${waitingPolls} leash poll(s)`);
        }
        if (tripsAtKill >= 0 && s.trips > tripsAtKill) { mark('banktrip', `bank trip ${s.trips} finished after the first kill`); }
        // Why: countBankTrip fires at the end of bankRoutine and leaveLair gates its start, so a trip that lands after the gate walk-out is the only proof from out here that leaveLair returned true.
        if (walkOutSaid && outOfLairSaid && tripsAtWalkOut < 0 && !inLair(s.tile) && s.tile !== null) {
            tripsAtWalkOut = s.trips;
            walkOutTile = s.tile;
        }
        if (tripsAtWalkOut >= 0 && s.trips > tripsAtWalkOut) {
            mark('walkout', `the gate walk-out landed outside the lair at ${walkOutTile?.x},${walkOutTile?.z} with no teleport, and trip ${s.trips} completed`);
        }
        if (violations.length === 0 && safespotMs >= SOAK_MS) {
            mark('hpheld', `no unexplained hp lost across ${Math.round(safespotMs / 1000)}s of clean demon exposure on a safespot`);
        }

        if (args.starve && !starve.record && met['kill'] && lairMs >= SOAK_MS) {
            const clean = !onSafespot(s.tile) && !onSafespot(last?.tile ?? null);
            await starve.trigger(s, elapsed, {
                inside: inLair(s.tile),
                clean,
                restore: ['dusty_key 1'],
                announce: () => console.log(`${stamp()} STARVE: emptying the pack (food ${s.food}, Law rune ${s.law}) at ${s.tile?.x},${s.tile?.z}`)
            });
        }
        starve.check(s, elapsed, met, mark);
        checkBudget(chain, met, elapsed, s);

        if (Date.now() - lastState >= 15_000) {
            lastState = Date.now();
            const aims = [...blueRoll.entries()].map(([index, roll]) => `${index}@${roll.nearest}x${roll.seen}`).join(' ') || 'none';
            console.log(`${stamp()} STATE ${JSON.stringify({ tile: s.tile, hp: `${s.hp}/${s.maxHp}`, status: s.status, runner: s.runner, randomEvent: s.randomEvent, nonTargetAttackers: s.nonTargetAttackers, cleanExposureMs: safespotMs, kills: s.kills, trips: s.trips, food: s.food, law: s.law, spot: s.spotIdx, adults: s.adults, worn: s.worn.filter(w => w !== '?').join('/'), blues: aims })}`);
        }

        if (required.every(id => met[id] !== undefined)) { break; }
        last = s;
        await page.waitForTimeout(POLL_MS);
    }

    const final = finalSample ?? (await sample(page, probe));
    const blueLine = [...blueRoll.entries()].map(([index, roll]) => `${index} nearest ${roll.nearest} over ${roll.seen} poll(s), ${roll.offPocket} of them outside the pocket`).join('; ') || 'none';
    console.log(`BLUES facing us: ${blueLine}`);
    const oneEndDrops = hpDrops.filter(d => d.eitherEnd && !d.bothEnds).length;
    console.log(`HP: ${hpDrops.length} drop(s), ${bothEndsDrops} with a safespot at both ends, ${oneEndDrops} taken walking on or off one, ${violations.length} counted as violations, ${Math.round(safespotMs / 1000)}s parked on a safespot with a demon up of ${Math.round(lairMs / 1000)}s in the lair`);
    console.log(`LOOT: ${final.looted} pickup(s), ${arrowLoots} of them Rune arrow, ${coinLoots} of them Coins, ${ashLoots} of them Ashes`);
    if (violations.length > 0) { fail(`hp fell ${violations.length} time(s) while standing on a safespot: ${JSON.stringify(violations)}`); }
    if (ashLoots > 0) { fail(`it picked up Ashes ${ashLoots} time(s) with Ashes left unticked`); }
    verify(required, final, pageErrors);

    const proof = {
        generatedAt: new Date().toISOString(),
        result: 'PASS',
        base: args.base,
        username: args.user,
        style: args.style,
        dusty: args.dusty,
        tickMs: args.tickMs,
        minutes: args.minutes,
        bundleSha256,
        elapsedMs: Date.now() - t0,
        fixture: { levels: LEVELS, pack: kit.pack, bank: bankSeed, settings: kit.settings, start: BANK, area: AREA },
        assertions: met,
        required,
        counters: { kills: final.kills, bankTrips: final.trips, bankReads, bankOpens, jailerFights, jailKeyPickups, deaths, engagingLines, waitingPolls, looted: final.looted, arrowLoots, coinLoots, ashLoots },
        safespot: { spots: SAFESPOTS, heldMs: safespotMs, cleanExposureMs: safespotMs, requiredCleanMs: SOAK_MS, excludedIntervals, lairMs, drops: hpDrops.length, bothEndsDrops, oneEndDrops, violations: violations.length, hpDrops, violationDrops: violations },
        blues: { facing: blueFacing() },
        walkOut: { sawTeleportRefused: walkOutSaid, sawGateExit: outOfLairSaid, endedOutside: walkOutTile, tripsAtWalkOut },
        starve: starve.record,
        final: finalState(final)
    };
    await run.pass(proof);
} catch (error) {
    await run.failure(error, {
        style: args.style,
        assertions: met,
        counters: { bankReads, bankOpens, jailerFights, jailKeyPickups, deaths, engagingLines, waitingPolls, arrowLoots, coinLoots, ashLoots },
        safespot: { heldMs: safespotMs, cleanExposureMs: safespotMs, requiredCleanMs: SOAK_MS, excludedIntervals, lairMs, drops: hpDrops.length, bothEndsDrops, violations: violations.length, hpDrops, violationDrops: violations },
        blues: { facing: blueFacing() },
        walkOut: { sawTeleportRefused: walkOutSaid, sawGateExit: outOfLairSaid, endedOutside: walkOutTile, tripsAtWalkOut },
        starve: starve.record,
        final: finalSample
    });
} finally {
    process.off('SIGUSR2', requestStop);
    await run.close();
}

import { fail } from './liveFixture.js';
import type { CombatSample, Point } from './jiveSample.js';

type Milestones = Record<string, { atMs: number; note: string }>;
type Stage = readonly [string, number];
type Position = Pick<CombatSample, 'tile' | 'status'>;

export const BANK_READ_LINE = 'in the bank or in the pack';

export function checkBudget(chain: readonly Stage[], met: Milestones, elapsed: number, s: Position): void {
    let from = 0;
    for (const [id, budget] of chain) {
        const hit = met[id];
        if (hit) {
            from = hit.atMs;
            continue;
        }
        if (elapsed > from + budget) fail(`milestone '${id}' missed its ${Math.round(budget / 1000)}s budget, status '${s.status}' at ${s.tile?.x},${s.tile?.z}`);
        break;
    }
}

export function assertRunning(s: CombatSample): void {
    if (s.runner === 'crashed') fail(`the runner crashed: ${s.logs.slice(-8).map(l => l.msg).join(' | ')}`);
    if (s.runner === 'stopped') fail(`the runner stopped before the run finished: ${s.logs.slice(-8).map(l => l.msg).join(' | ')}`);
    if (s.parked) fail(`the bot parked: ${s.parkReason}`);
}

export function checkpoints(t0: number) {
    const met: Milestones = {};
    const printed = new Set<string>();
    const stamp = () => `[${Math.round((Date.now() - t0) / 1000)}s]`;
    function mark(id: string, note: string): void {
        if (met[id]) return;
        met[id] = { atMs: Date.now() - t0, note };
        console.log(`${stamp()} PASS(${id}) ${note}`);
    }

    function* freshLogs(logs: CombatSample['logs']) {
        for (const line of logs) {
            const key = `${line.time}|${line.msg}`;
            if (printed.has(key)) continue;
            printed.add(key);
            console.log(`${stamp()} [${line.level}] ${line.msg.slice(0, 300)}`);
            yield line;
        }
    }

    function verify(required: string[], final: Position, pageErrors: string[]): void {
        const missing = required.filter(id => met[id] === undefined);
        if (missing.length > 0) fail(`the budget ran out with these unproven: ${missing.join(', ')} (status '${final.status}' at ${final.tile?.x},${final.tile?.z})`);
        if (pageErrors.length > 0) fail(`${pageErrors.length} browser page error(s): ${pageErrors.join('\n')}`);
    }

    return { met, stamp, mark, freshLogs, verify };
}

type Mark = ReturnType<typeof checkpoints>['mark'];

export function verifyDustyKey(banked: boolean, keyState: string, counters: { bankOpens: number; bankReads: number; jailerFights: number; jailKeyPickups: number }, mark: Mark) {
    const { bankOpens, bankReads, jailerFights, jailKeyPickups } = counters;
    const cost = `${jailerFights} Jailer fight(s), ${jailKeyPickups} Jail key pickup(s), ${bankReads} bank read line(s), ${bankOpens} sampled bank open(s)`;
    mark('key', `holding the Dusty key after ${cost}, keyState=${keyState}`);
    if (banked) {
        if (jailerFights > 0 || jailKeyPickups > 0) fail(`a banked Dusty key still cost ${cost}`);
        mark('bankedkey', 'the banked key cost no Jailer kill');
        return;
    }
    const wrong: string[] = [];
    if (jailerFights !== 1) wrong.push(`${jailerFights} Jailer fight(s), expected 1`);
    if (jailKeyPickups !== 1) wrong.push(`${jailKeyPickups} Jail key pickup(s), expected 1`);
    if (bankReads < 1) wrong.push(`no log line containing '${BANK_READ_LINE}', expected the bank read that comes before the fetch`);
    if (wrong.length > 0) fail(`a cold key run went wrong on ${wrong.length} clause(s): ${wrong.join('; ')}. Observed ${cost}`);
    mark('coldkey', `the cold key cost one Jailer fight and one Jail key pickup, after ${bankReads} bank read(s) that found no key`);
}

const STARVE_WAIT_MS = 180_000;
const STARVE_BANK_MS = 900_000;
const HARNESS_HIT_GRACE_MS = 2500;

interface StarveRecord {
    at: number;
    hitAt: number | null;
    hp: number;
    maxHp: number;
    food: number;
    law: number;
    damage: number | null;
    hitTile: Point | null;
    tripsBefore: number;
}

type StarveSample = Position & Pick<CombatSample, 'hp' | 'maxHp' | 'food' | 'law' | 'trips' | 'bankOpen'>;

interface Trigger {
    inside: boolean;
    clean: boolean;
    restore: readonly string[];
    announce(): void;
}

export class StarveCheck {
    record: StarveRecord | null = null;
    private due = 0;
    private credit = 0;

    constructor(private readonly t0: number, private readonly heal: number, private readonly panicPct: number, private readonly send: (value: string) => Promise<void>) {}

    explain(fell: number, elapsed: number): number {
        const hitAt = this.record?.hitAt;
        if (hitAt == null || elapsed - hitAt > HARNESS_HIT_GRACE_MS) return 0;
        const explained = Math.min(fell, this.credit);
        this.credit -= explained;
        return explained;
    }

    async trigger(s: StarveSample, elapsed: number, { inside, clean, announce, restore }: Trigger) {
        if (this.record) return;
        if (this.due === 0) this.due = Date.now();
        if (!inside || s.bankOpen || (!clean && Date.now() - this.due <= STARVE_WAIT_MS)) return;
        this.record = { at: elapsed, hitAt: null, hp: s.hp, maxHp: s.maxHp, food: s.food, law: s.law, damage: null, hitTile: s.tile, tripsBefore: s.trips };
        announce();
        await this.send('~clearinv inv');
        for (const item of restore) await this.send(`give ${item}`);
        const want = Math.round(s.maxHp * 0.55);
        const damage = s.hp - want;
        if (clean && damage >= this.heal + 1 && want > Math.ceil((s.maxHp * this.panicPct) / 100)) {
            await this.send(`~hit ${damage}`);
            this.record.damage = damage;
            this.record.hitAt = Date.now() - this.t0;
            this.credit = damage;
        }
    }

    check(s: StarveSample, elapsed: number, met: Milestones, mark: Mark) {
        const record = this.record;
        if (!record) return;
        if (s.trips > record.tripsBefore) mark('starvebank', `the emptied pack reached the bank, trip ${s.trips} from ${record.hp}/${record.maxHp} hp`);
        if (!met['starvebank'] && elapsed - record.at > STARVE_BANK_MS) fail(`the emptied pack never reached the bank within ${STARVE_BANK_MS / 1000}s, status '${s.status}'`);
    }
}

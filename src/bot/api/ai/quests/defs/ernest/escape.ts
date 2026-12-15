// Why: a restarted process, or a chain that stalled mid-maze, stands in a room with no record of the levers, and the ladder that resets them is behind doors those levers lock.
// Why: Inspect reads a lever without moving it and a locked door changes nothing, so the search narrows the 64 lever states by what the server says.

export type Room = 'entry' | 'r1r4' | 'r2' | 'r5' | 'r3' | 'r6' | 'r9';
export type LeverName = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

const BIT: Record<LeverName, number> = { A: 1 << 0, B: 1 << 1, C: 1 << 2, D: 1 << 3, E: 1 << 4, F: 1 << 5 };
const { A, B, C, D, E, F } = BIT;

/** A set bit means the lever is down. Transcribed from [oploc1,_haunted_door]. */
export const DOOR_OPEN: Record<string, (bits: number) => boolean> = {
    '1to2': b => !(b & A) && !(b & B) && !!(b & D) && !!(b & E) && !!(b & F),
    '2to3': b => !(b & B) && !!(b & D) && !!(b & F),
    '4to5': b => !!(b & A) && !!(b & B) && !!(b & D),
    '5to6': b => !!(b & D),
    '8to9': b => !(b & E) && !!(b & F),
    '2to5': b => !(b & A) && !(b & B) && !!(b & C) && !!(b & D) && !(b & E) && !!(b & F),
    '3to6': b => !(b & B) && !!(b & D) && !(b & F),
    '4to7': b => !!(b & A) && !!(b & B) && !(b & C) && !(b & D) && !(b & E) && !(b & F),
    '5to8': b => (!(b & C) && !!(b & D)) || (!(b & A) && !(b & B) && !!(b & C) && !!(b & D) && !(b & E) && !!(b & F))
};

/** The two rooms each puzzle door joins; the rule is the same from either side. */
export const DOOR_ROOMS: Record<string, readonly [Room, Room]> = {
    '1to2': ['r1r4', 'r2'],
    '2to3': ['r2', 'r3'],
    '4to5': ['r1r4', 'r5'],
    '5to6': ['r5', 'r6'],
    '8to9': ['entry', 'r9'],
    '2to5': ['r2', 'r5'],
    '3to6': ['r3', 'r6'],
    '4to7': ['r1r4', 'entry'],
    '5to8': ['r5', 'entry']
};

/** The room each lever is pulled and inspected from. */
export const LEVER_ROOM: Record<LeverName, Room> = { A: 'entry', B: 'entry', C: 'r1r4', D: 'r1r4', E: 'r3', F: 'r3' };

const ROOMS: readonly Room[] = ['entry', 'r1r4', 'r2', 'r5', 'r3', 'r6', 'r9'];
const LEVERS = Object.keys(BIT) as LeverName[];
const STATES = 64;

type EscapeMove =
    | { kind: 'climb' }
    | { kind: 'inspect'; lever: LeverName }
    | { kind: 'pull'; lever: LeverName }
    | { kind: 'door'; door: string; to: Room }
    | { kind: 'stuck'; reason: string };

function leversIn(room: Room): LeverName[] {
    return LEVERS.filter(l => LEVER_ROOM[l] === room);
}

function doorsFrom(room: Room): { door: string; to: Room }[] {
    const out: { door: string; to: Room }[] = [];
    for (const [door, [a, b]] of Object.entries(DOOR_ROOMS)) {
        if (a === room) out.push({ door, to: b });
        else if (b === room) out.push({ door, to: a });
    }
    return out;
}

let distCache: Map<Room, number[]> | null = null;

/** Fewest pulls and crossings from (room, levers) to the ladder's room; Infinity where none leads there. */
export function exitDistance(room: Room, bits: number): number {
    if (!distCache) {
        const dist = new Map<Room, number[]>(ROOMS.map(r => [r, new Array<number>(STATES).fill(r === 'entry' ? 0 : Infinity)]));
        for (let changed = true; changed;) {
            changed = false;
            for (const r of ROOMS) {
                const row = dist.get(r)!;
                for (let s = 0; s < STATES; s++) {
                    let best = row[s]!;
                    for (const l of leversIn(r)) best = Math.min(best, 1 + row[s ^ BIT[l]]!);
                    for (const d of doorsFrom(r)) if (DOOR_OPEN[d.door]!(s)) best = Math.min(best, 1 + dist.get(d.to)![s]!);
                    if (best < row[s]!) {
                        row[s] = best;
                        changed = true;
                    }
                }
            }
        }
        distCache = dist;
    }
    return distCache.get(room)![bits]!;
}

export function allLeverStates(): number[] {
    return Array.from({ length: STATES }, (_, s) => s);
}

export function beliefKey(room: Room, states: readonly number[]): string {
    return `${room}:${states.join(',')}`;
}

/** Keep the states that agree with "The lever is up/down." */
export function observeLever(states: readonly number[], lever: LeverName, down: boolean): number[] {
    return states.filter(s => ((s & BIT[lever]) !== 0) === down);
}

/** Keep the states that agree with a door that opened or answered "This door is locked." */
export function observeDoor(states: readonly number[], door: string, opened: boolean): number[] {
    return states.filter(s => DOOR_OPEN[door]!(s) === opened);
}

/** Every state with this lever flipped; a pull whose message never came gets the union of both. */
export function flipLever(states: readonly number[], lever: LeverName): number[] {
    return states.map(s => s ^ BIT[lever]);
}

function mean(values: number[]): number {
    return values.reduce((a, b) => a + b, 0) / values.length;
}

/** The next probe or move out of the basement: inspect what is unknown here, then the move whose outcomes are nearest the ladder on average. */
export function nextEscapeMove(room: Room, states: readonly number[], seen: ReadonlySet<string> = new Set()): EscapeMove {
    if (room === 'entry') {
        return { kind: 'climb' };
    }
    if (states.length === 0) {
        return { kind: 'stuck', reason: `no lever state fits what the doors and levers of ${room} said` };
    }
    const live = states.filter(s => exitDistance(room, s) !== Infinity);
    if (live.length === 0) {
        return { kind: 'stuck', reason: `no lever setting leads from ${room} back to the ladder` };
    }
    for (const lever of leversIn(room)) {
        const downs = live.filter(s => (s & BIT[lever]) !== 0).length;
        if (downs > 0 && downs < live.length) {
            return { kind: 'inspect', lever };
        }
    }
    let best: { move: EscapeMove; score: number } | null = null;
    for (const { door, to } of doorsFrom(room)) {
        const open = observeDoor(live, door, true);
        if (open.length === 0) continue;
        const locked = observeDoor(live, door, false);
        if (seen.has(beliefKey(to, open)) && (locked.length === 0 || seen.has(beliefKey(room, locked)))) continue;
        const score = mean(live.map(s => 1 + (DOOR_OPEN[door]!(s) ? exitDistance(to, s) : exitDistance(room, s))));
        if (!best || score < best.score) best = { move: { kind: 'door', door, to }, score };
    }
    for (const lever of leversIn(room)) {
        const after = flipLever(live, lever);
        if (seen.has(beliefKey(room, after))) continue;
        const score = mean(after.map(s => 1 + exitDistance(room, s)));
        if (!best || score < best.score) best = { move: { kind: 'pull', lever }, score };
    }
    return best?.move ?? { kind: 'stuck', reason: `every probe from ${room} repeats one already made` };
}

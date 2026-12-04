// docs/reference/quest-kits-and-room.md
import { waitStep } from './questSteps.js';
import type { RoomKeep } from './room.js';
import type { QuestSnapshot, QuestStep } from './types.js';

/** One object that serves a kit line in place of its id. */
export interface KitAlt { id: number; name: string }

/** One item a step needs in the pack, or worn, by exact object id. */
export interface KitLine {
    id: number;
    name: string;
    qty: number;
    /** Takes one pack slot whatever the quantity. */
    stackable?: boolean;
    /** A worn copy counts as held. */
    worn?: boolean;
    /** Drawn when the bank has it, never waited for. */
    optional?: boolean;
    /** Other objects that serve as well, best first; the first held, else the first banked, is the one drawn. */
    alts?: readonly KitAlt[];
}

export function kitLineHeld(line: KitLine, snap: QuestSnapshot): number {
    const worn = line.worn && snap.wornIds?.has(line.id) ? 1 : 0;
    return (snap.invIds?.get(line.id) ?? 0) + worn;
}

/** Settles every line with alternates on the one object it will use, so the rest of the kit sees plain lines. */
export function resolveKitAlts(lines: readonly KitLine[], snap: QuestSnapshot): KitLine[] {
    return lines.map(line => {
        if (!line.alts?.length) return line;
        const options = [{ id: line.id, name: line.name }, ...line.alts];
        const pick = options.find(alt => kitLineHeld({ ...line, ...alt }, snap) > 0)
            ?? (snap.bankKnown ? options.find(alt => (snap.bankIds?.get(alt.id) ?? 0) > 0) : undefined)
            ?? options[0];
        return { ...line, id: pick.id, name: pick.name, alts: undefined };
    });
}

export function kitSatisfied(lines: readonly KitLine[], snap: QuestSnapshot): boolean {
    return resolveKitAlts(lines, snap).every(line => line.optional || kitLineHeld(line, snap) >= line.qty);
}

/** Pack slots the kit takes when full, worn lines left out. */
export function kitSlots(lines: readonly KitLine[]): number {
    return lines.reduce((sum, line) => sum + (line.worn || line.qty <= 0 ? 0 : line.stackable ? 1 : line.qty), 0);
}

export interface KitPlan {
    withdraw: { name: string; id: number; qty: number; stackable?: boolean }[];
    /** Required lines the cached bank cannot cover. */
    missing: string[];
    satisfied: boolean;
}

/** What to draw from the cached bank by id; an unread bank covers nothing, so a caller reads it first. */
export function planKit(lines: readonly KitLine[], snap: QuestSnapshot): KitPlan {
    const plan: KitPlan = { withdraw: [], missing: [], satisfied: true };
    for (const line of resolveKitAlts(lines, snap)) {
        const short = line.qty - kitLineHeld(line, snap);
        if (short <= 0) continue;
        if (!line.optional) plan.satisfied = false;
        const banked = snap.bankKnown ? snap.bankIds?.get(line.id) ?? 0 : 0;
        const take = Math.min(short, banked);
        if (take > 0) plan.withdraw.push({ name: line.name, id: line.id, qty: take, ...(line.stackable ? { stackable: true } : {}) });
        if (take < short && !line.optional) plan.missing.push(`${short - take} ${line.name}`);
    }
    return plan;
}

/**
 * The step that fills a kit: null once it is held, a bank read while the bank is unread, a wait naming what no bank holds, else one withdrawal.
 * Why: the withdrawal carries `room`, so a pack full of kept items banks its surplus instead of failing as an item nobody supplies.
 */
export function kitStep(
    kit: string,
    lines: readonly KitLine[],
    snap: QuestSnapshot,
    options: { bank?: Extract<QuestStep, { kind: 'withdraw' }>['bank']; room?: RoomKeep } = {}
): QuestStep | null {
    const plan = planKit(lines, snap);
    if (plan.satisfied && plan.withdraw.length === 0) return null;
    if (!snap.bankKnown) return { kind: 'scanBank', bank: options.bank };
    if (plan.withdraw.length === 0) {
        return plan.satisfied ? null : waitStep(`${kit}: the bank holds no ${plan.missing.join(', ')}`);
    }
    return { kind: 'withdraw', kit, items: plan.withdraw, bank: options.bank, room: options.room ?? {} };
}

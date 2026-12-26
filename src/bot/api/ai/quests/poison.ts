// docs/reference/quest-provisioning.md
import type Tile from '../../../geometry/Tile.js';
import { GameMessages } from '../../chatbox/gameMessages.js';
import { Execution } from '../../execution/Execution.js';
import { Inventory } from '../../inventory/Inventory.js';
import type { QuestSnapshot, QuestStep } from './engine/types.js';

const POISONED = /you have been poisoned/i;
const DEAD = /oh dear.*you are dead/i;

/** Why: the strongest poison a quest meets, a tribesman's, starts at 55 and loses 1 a hit, a hit every 30 ticks. */
export const POISON_MS = 17 * 60_000;
/** Why: a dose that would not go down (a window is open) is tried again, but not on every pass. */
const DRINK_GAP_MS = 5_000;
/** Why: a bank trip that brought no dose is not made again for the same poison at once. */
export const DRAW_GAP_MS = 10 * 60_000;

/** Quests that carry antipoison for a purpose of their own and drink it themselves. */
const OWN_CURE: readonly string[] = ['crest', 'scorpcatcher'];

/** What cures poison, in the order it is drawn: the cheap one first, full flasks first. */
export const CURES: readonly { id: number; name: string }[] = [
    { id: 2446, name: 'Antipoison(4)' },
    { id: 175, name: 'Antipoison(3)' },
    { id: 177, name: 'Antipoison(2)' },
    { id: 179, name: 'Antipoison(1)' },
    { id: 2448, name: 'Superantipoison(4)' },
    { id: 181, name: 'Superantipoison(3)' },
    { id: 183, name: 'Superantipoison(2)' },
    { id: 185, name: 'Superantipoison(1)' }
];

export function curesItself(quest: string | null): boolean {
    return quest !== null && OWN_CURE.includes(quest);
}

/** Why: the client is never sent the poison itself, only the line that opens it, so it is remembered until a dose, a death or its longest run ends it. */
export const QuestPoison = {
    since: null as number | null,
    read: 0,
    drankAt: -Infinity,
    drewAt: -Infinity,

    start(): void {
        this.since = null;
        this.read = GameMessages.mark();
        this.drankAt = -Infinity;
        this.drewAt = -Infinity;
    },

    active(now: number): boolean {
        if (GameMessages.mark() < this.read) this.read = 0;
        for (const message of GameMessages.since(this.read)) {
            if (POISONED.test(message.text)) this.since = now;
            else if (DEAD.test(message.text)) this.since = null;
            this.read = message.seq;
        }
        if (this.since !== null && now - this.since >= POISON_MS) this.since = null;
        return this.since !== null;
    }
};

/** Drink a held dose while poisoned. True when a tick was spent. */
export async function poisonUpkeep(quest: string | null, log: (m: string) => void, now = performance.now()): Promise<boolean> {
    if (!QuestPoison.active(now) || curesItself(quest) || now - QuestPoison.drankAt < DRINK_GAP_MS) return false;
    // Why: the smallest flask first, so a part-used one goes before a full one.
    const dose = [...CURES].reverse().map(cure => Inventory.items().find(item => item.id === cure.id)).find(item => item !== undefined);
    if (!dose) return false;
    QuestPoison.drankAt = now;
    const before = Inventory.countById(dose.id);
    if (!(await dose.interact('Drink'))) return false;
    if (await Execution.delayUntil(() => Inventory.countById(dose.id) < before, 3000)) {
        QuestPoison.since = null;
        log(`poisoned: drank ${dose.name}`);
    }
    return true;
}

/** Why: an errand walks past a bank while the poison goes on hitting, so the cure is drawn before the errand; a step at the quest's own place is not left for one. */
export function cureDraw(snap: QuestSnapshot, step: QuestStep, bank?: Tile): Extract<QuestStep, { kind: 'withdraw' }> | null {
    if (step.kind !== 'withdraw' && step.kind !== 'buy') return null;
    if (!snap.bankKnown || (snap.freeSlots ?? 0) < 1 || CURES.some(cure => (snap.invIds?.get(cure.id) ?? 0) > 0)) return null;
    const cure = CURES.find(item => (snap.bankIds?.get(item.id) ?? 0) > 0);
    return cure ? { kind: 'withdraw', items: [{ name: cure.name, qty: 1, id: cure.id }], bank } : null;
}

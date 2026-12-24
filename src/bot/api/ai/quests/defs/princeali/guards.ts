import Tile from '../../../../../geometry/Tile.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Locs } from '../../../../locs/Locs.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { runFightStep } from '../../exec/fight.js';
import { gotoNpc, talkThrough, type NpcStop } from '../../exec/primitives.js';
import { carriedRations, drawQuestRations, FOOD_FLOAT } from '../../food.js';
import { PA_TILE } from './areas.js';

// Why: four level-26 jail guards hunt round the house Lady Keli and Joe stand in, 5 tiles from their posts, and a blow shuts the talk or the box of whoever they hit.

// Why: the guards hunt every level (`check_nottoostrong=off`), so the line is a choice: it is the one under which the walker keeps off them, and above it the quest keeps the steps it had.

/** The highest combat level that shuts itself in; the `draynor-jail-guards` danger zone ends at the same one. */
const COVER_LEVEL = 50;
const JAIL_GUARD = { npc: 'Jail guard', npcId: 917 } as const;

// Why: the map gives the house one door and puts no guard's post inside, and no npc opens a door, so a shut one leaves at most the guard who came in with the account.
const HOUSE = { minX: 3121, maxX: 3130, minZ: 3240, maxZ: 3246 };
/** The tile inside the house's door. */
const DOOR_INSIDE = new Tile(3128, 3246, 0);
/** The road outside it. */
export const DOOR_OUTSIDE = new Tile(3128, 3247, 0);

const SHUT_TRIES = 2;
const TALK_ROUNDS = 3;
/** Food under which a low account draws some more before it goes in. */
const ENOUGH_FOOD = 3;

/** True for an account that meets the jail guards behind a shut door; an unread level counts as a strong one. */
export function needsCover(combatLevel: number | undefined): boolean {
    return combatLevel !== undefined && combatLevel <= COVER_LEVEL;
}

/** Food for the guards, or null for a strong account, one with enough, a full pack and a bank without any. */
export function guardRations(snap: QuestSnapshot): QuestStep | null {
    const carried = carriedRations(snap);
    const room = (snap.freeSlots ?? 28) - 1;
    if (!needsCover(snap.combatLevel) || carried >= ENOUGH_FOOD || room <= 0) {
        return null;
    }
    return drawQuestRations(snap, Math.min(FOOD_FLOAT, carried + room), PA_TILE.DRAYNOR_BANK);
}

function inHouse(t: { x: number; z: number; level: number } | null): boolean {
    return t !== null && t.level === 0 && t.x >= HOUSE.minX && t.x <= HOUSE.maxX && t.z >= HOUSE.minZ && t.z <= HOUSE.maxZ;
}

async function shutDoor(log: (m: string) => void): Promise<void> {
    const open = () => Locs.query().name('Door').action('Close').where(l => DOOR_INSIDE.distanceTo(l.tile()) <= 1).nearest();
    for (let i = 0; i < SHUT_TRIES && open() !== null; i++) {
        if (!(await Traversal.walkResilient(DOOR_INSIDE, { radius: 0, attempts: 2, timeoutMs: 20_000, log }))) {
            return;
        }
        const door = open();
        if (door && await door.interact('Close')) {
            await Execution.delayUntil(() => open() === null, 3000);
        }
    }
}

/** The jail guard who has the account in sight inside the house; those outside the shut door reach nobody. */
function guardInside() {
    return Npcs.query().where(n => n.id === JAIL_GUARD.npcId && n.targetsMe() && inHouse(n.tile())).nearest();
}

async function eatUp(): Promise<void> {
    for (let i = 0; i < FOOD_FLOAT; i++) {
        const before = Skills.effective('hitpoints');
        await Sustain.run();
        if (Skills.effective('hitpoints') <= before) {
            return;
        }
    }
}

/** Go into the jail house, shut its door, beat the guard who came in too and eat; false when the account is not inside at the end. */
export async function enterHouse(log: (m: string) => void): Promise<boolean> {
    if (!inHouse(Game.tile()) && !(await Traversal.walkResilient(DOOR_INSIDE, { radius: 0, attempts: 3, timeoutMs: 90_000, log }))) {
        return false;
    }
    await shutDoor(log);
    if (guardInside()) {
        log('a jail guard came in too: he goes first, his blows would cut the talk short');
        await runFightStep({ kind: 'fight', ...JAIL_GUARD, anchor: DOOR_INSIDE, radius: 10, budgetMs: 120_000 }, log);
    }
    await eatUp();
    return inHouse(Game.tile());
}

/** Talk inside the shut house, again when a blow cut the talk short; `done` tells whether it gave what it is for. */
export async function talkInHouse(stop: NpcStop, done: () => boolean, log: (m: string) => void): Promise<boolean> {
    for (let round = 0; round < TALK_ROUNDS && !EventSignal.pending(); round++) {
        if (!(await enterHouse(log))) {
            return false;
        }
        if (await gotoNpc(stop, [], log)) {
            await talkThrough(stop.npc, stop.prefer, log, stop.gapMs);
        }
        if (done()) {
            return true;
        }
    }
    return false;
}

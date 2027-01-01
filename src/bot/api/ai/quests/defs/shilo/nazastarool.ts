// docs/reference/quest-fight-model.md
import type { Npc } from '../../../../model/Npc.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { flagValue, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { fightByHand, outOfFood } from '../../exec/openFight.js';
import { foeByNpc } from '../../fight/melee.js';
import { fightAccount, packWins, rationStep, winsUnfed, type PlannedFight } from '../../fight/plan.js';
import { QuestLoadout } from '../../gear.js';
import { SV_ITEM, SV_NPC, SV_TILE } from './areas.js';
import { foodNames } from './supplies.js';

/** Ticks a body stands before it crumbles and the dolmen has to call it up again. */
const BODY_TICKS = 500;
const BODY_IDS = [507, 508, 509];
/** His zombie, skeleton and ghost, in the order the dolmen calls them up. */
const BODIES: readonly PlannedFight[] = BODY_IDS.map(id => ({ foe: foeByNpc(id)!, flick: true, lasts: BODY_TICKS }));

/** One of the Undead Ones that get their blows in on the way down. */
const UNDEAD: PlannedFight = { foe: foeByNpc(505)!, flick: true };

/** Attack, Strength and Defence at which rune armour and one pack of food take all three bodies. */
export const BODIES_BY_FOOD = 40;

const TOMB_KEEP: readonly string[] = [SV_ITEM.COINS, SV_ITEM.BONES, SV_ITEM.DEAD_BEADS].map(item => item.name);
const BODY_REACH = 14;

const fallen = (snap: QuestSnapshot): number => flagValue(snap.progress, 'naza') ?? 0;

// Why: the server forgets the kills once the remains are taken and the journal does not, so an account that lost the remains meets all three again.
const bodiesLeft = (snap: QuestSnapshot): readonly PlannedFight[] => BODIES.slice(fallen(snap) % BODIES.length);

/** The step that packs the food for the tomb: for every body still to fall, or for the next alone where no pack lasts for them all. */
export function tombRations(snap: QuestSnapshot): QuestStep | null {
    const foods = foodNames();
    let step: QuestStep | null = null;
    // Why: a body that falls stays down for the next visit, so three fights that one pack cannot feed are taken one a trip.
    for (const bodies of [bodiesLeft(snap), bodiesLeft(snap).slice(0, 1)]) {
        step = rationStep(snap, [UNDEAD, ...bodies], foods, SV_TILE.ARDOUGNE_BANK);
        if (step?.kind !== 'wait' || step.prepareFood) break;
    }
    if (step?.kind !== 'withdraw' && step?.kind !== 'wait') return step;
    const keep = [...TOMB_KEEP, ...foods, ...(QuestLoadout.current?.carry ?? []).map(({ item }) => item)].map(name => name.toLowerCase());
    const clutter = [...snap.inv.keys()].some(name => !keep.includes(name));
    return clutter ? { kind: 'deposit', exactKeep: true, keep, bank: SV_TILE.ARDOUGNE_BANK } : step;
}

// Why: with all three down the dolmen has the remains to give, and the food they took is no reason to leave without them.
/** Whether the account may search the dolmen: the next body falls on the food in the pack, or none is left. */
export const readyForDolmen = (snap: QuestSnapshot): boolean => fallen(snap) >= BODIES.length || packWins(snap, bodiesLeft(snap).slice(0, 1), foodNames());

/** Whether a level the fights are judged by is still unread. */
export const unjudged = (snap: QuestSnapshot): boolean => fightAccount(snap, BODIES[0]!.foe) === null;

/** Whether the next body falls without a bite of food. */
export const bodyFallsUnfed = (snap: QuestSnapshot): boolean => winsUnfed(snap, bodiesLeft(snap).slice(0, 1));

/** The body that is up, if any. */
export const standingBody = (): Npc | null => Npcs.query().name(SV_NPC.NAZASTAROOL).action('Attack').within(BODY_REACH).nearest();

/** Fights a body, and breaks off once the food is gone unless the account wins without it. */
export function fightBody(body: Npc, unfed: boolean, log: (m: string) => void): Promise<boolean> {
    const plan = BODIES[Math.max(0, BODY_IDS.indexOf(body.id))]!;
    return fightByHand(plan, body.id, { anchor: SV_TILE.RASH_DOLMEN, guard: BODY_TICKS, retreat: SV_TILE.TOMB_DOORS_INSIDE, leave: unfed ? undefined : outOfFood }, log);
}

import { afterDialogueAction } from '../../exec/primitives.js';
import { foodCount } from '../../../../combat/food.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems, type GroundItem } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Skills } from '../../../../skills/Skills.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { FoodTrips, upkeepAte } from '../../exec/npcFight.js';
import { heldId, settleScene } from '../../exec/prompts.js';
import { QuestFood } from '../../food.js';
import { TG_ITEM, TG_TILE } from './areas.js';

const WARLORD_ID = 477;
const COMMANDER_ID = 478;

const PROTECT_MELEE = 'protect from melee';
const PROTECT_LEVEL = 43;

/** A lobster's worth of damage is enough to eat on; waiting spends the margin. */
const EAT_AT_MISSING = 15;
const SEARCH_RADIUS = 16;
const REPORT_TICKS = 40;

function hungry(): boolean {
    const max = Skills.level('hitpoints');
    return max > 0 && Skills.effective('hitpoints') <= max - EAT_AT_MISSING;
}

function hasWarlordFood(): boolean {
    const pack = Inventory.items();
    return foodCount(pack, 'Cake') > 0 || (QuestFood.name !== null && foodCount(pack, QuestFood.name) > 0);
}

async function retreatFromWarlord(log: (m: string) => void): Promise<false> {
    log('out of food without melee protection, leaving the warlord to restock');
    if (Game.autoRetaliateOn()) Game.setAutoRetaliate(false);
    await Traversal.walkResilient(TG_TILE.BANK, { radius: 3, attempts: 3, timeoutMs: 240_000, log });
    return false;
}

function target(npcId: number, radius: number): Npc | null {
    return Npcs.query()
        .where(n => n.id === npcId)
        .action('Attack')
        .where(n => !n.targetsAnotherPlayer())
        .within(radius)
        .nearest();
}

async function drainDialogue(): Promise<void> {
    for (let i = 0; i < 30; i++) {
        if (ChatDialog.canContinue()) {
            await afterDialogueAction(await ChatDialog.continue(), 1);
            continue;
        }
        if (!ChatDialog.isOpen()) {
            return;
        }
        await Execution.delayTicks(1);
    }
}

async function dropPrayer(): Promise<void> {
    if (Prayer.active(PROTECT_MELEE)) {
        await Prayer.set(PROTECT_MELEE, false);
    }
}

const ORBS_RADIUS = 8;

export type OrbsErrand = 'drop food' | 'take' | null;

// Why: `defeat_warlord` runs inv_add, which puts the orbs on the ground underfoot when the pack is full. Live, a full pack left them there and the fight went on to its guard against a warlord who was already beaten.
export function orbsErrand(full: boolean, food: number, onGround: boolean): OrbsErrand {
    if (full) {
        return food > 0 ? 'drop food' : null;
    }
    return onGround ? 'take' : null;
}

/** The orbs lying on the ground within reach of the account. */
export function fallenOrbs(): GroundItem | null {
    return GroundItems.query().where(item => item.id === TG_ITEM.ORBS.id).within(ORBS_RADIUS).nearest();
}

/** Keep a slot free for the orbs and pick them up off the ground; true when it spent the pass. */
async function mindTheOrbs(log: (m: string) => void): Promise<boolean> {
    const name = QuestFood.name?.trim() ?? '';
    const food = name ? Inventory.first(name) : null;
    const orbs = fallenOrbs();
    switch (orbsErrand(Inventory.isFull(), food ? 1 : 0, orbs !== null)) {
        case 'drop food':
            log(`the pack is full: dropping a ${name} to leave room for the orbs`);
            return (await food?.interact('Drop')) === true
                && Execution.delayUntilTicks(() => !Inventory.isFull(), 3);
        case 'take':
            log('the orbs fell to the ground: picking them up');
            return (await orbs?.interact('Take')) === true
                && Execution.delayUntil(() => heldId(TG_ITEM.ORBS.id) > 0, 6000);
        default:
            return false;
    }
}

/** True with the orbs in the pack, after picking up any that lie here already. */
async function takeFallenOrbs(log: (m: string) => void): Promise<boolean> {
    while (heldId(TG_ITEM.ORBS.id) === 0 && fallenOrbs() && (await mindTheOrbs(log))) {
        await Execution.delayTicks(1);
    }
    return heldId(TG_ITEM.ORBS.id) > 0;
}

interface MeleeFight {
    what: string;
    npcId: number;
    radius: number;
    won: () => boolean;
    /** An errand that comes before the next swing; true when it spent the pass. */
    errand?: (log: (m: string) => void) => Promise<boolean>;
    /** True once the account has to go back to the bank for food. */
    outOfFood?: () => boolean;
    /** Ticks before the fight is declared stuck. */
    guard: number;
}

// Why: the server decodes 1 player op per tick and drops the rest, so a pass that prays, eats and swings loses 2 of the 3.
async function meleeFight(fight: MeleeFight, log: (m: string) => void): Promise<boolean> {
    const canPray = Skills.level('prayer') >= PROTECT_LEVEL;
    if (!canPray) {
        log(`prayer below ${PROTECT_LEVEL} — ${fight.what} will land every hit this fight`);
    }
    Game.setAutoRetaliate(true);
    let lastTick = -1;
    let reported = -1;
    let swings = 0;
    let attacking = -1;
    try {
        for (let i = 0; i < fight.guard; i++) {
            if (fight.won()) {
                log(`${fight.what}: down after ${swings} attacks`);
                await drainDialogue();
                return true;
            }
            if (EventSignal.pending()) {
                log(`${fight.what}: yielding to a random event`);
                return false;
            }
            const now = Game.tick();
            if (now === lastTick) {
                await Execution.delayTicks(1);
                continue;
            }
            lastTick = now;

            if (ChatDialog.isOpen() || ChatDialog.canContinue()) {
                await drainDialogue();
                continue;
            }
            if (await fight.errand?.(log)) {
                continue;
            }
            const outOfFood = fight.npcId === WARLORD_ID && !hasWarlordFood();
            if (!Prayer.active(PROTECT_MELEE)) {
                if (canPray && Prayer.points() > 0) {
                    const raised = await Prayer.set(PROTECT_MELEE, true);
                    if (raised || !outOfFood) continue;
                }
                if (outOfFood) return await retreatFromWarlord(log);
            }
            // Why: food that would overheal is not eaten, so only a bite takes this tick from the attack.
            if (!outOfFood && hungry() && (await upkeepAte())) {
                continue;
            }
            if (fight.outOfFood?.()) {
                log(`${fight.what}: out of food at ${Skills.effective('hitpoints')} hitpoints, leaving for the bank`);
                return false;
            }

            const npc = target(fight.npcId, fight.radius);
            if (!npc) {
                attacking = -1;
                await Execution.delayTicks(2);
                continue;
            }
            if (now - reported >= REPORT_TICKS) {
                reported = now;
                log(`${fight.what}: hp=${Skills.effective('hitpoints')}/${Skills.level('hitpoints')}`
                    + ` prayer=${Prayer.points()} attacks=${swings}`);
            }
            // Why: melee keeps swinging on its own, so re-clicking the same target spends the tick's one action on re-targeting.
            if (npc.index === attacking && Game.inCombat()) {
                await Execution.delayTicks(1);
                continue;
            }
            if (await npc.interact('Attack')) {
                attacking = npc.index;
                swings++;
            }
            await Execution.delayTicks(1);
        }
        log(`${fight.what}: gave up after ${fight.guard} ticks (${swings} attacks)`);
        return false;
    } finally {
        // Why: left on, Protect from Melee burns the bar flat over the walk to the next fight; the loop re-arms in a tick if this one isn't over.
        await dropPrayer();
    }
}

const WARLORD_GUARD = 1500;
const COMMANDER_GUARD = 200;

/** The food `topUpFood` banks for. */
const foodLeft = (): number => foodCount(Inventory.items(), QuestFood.name?.trim() ?? '');

const warlordTrips = new FoodTrips(WARLORD_ID);

/** Count the warlord's food trips from none again, for the quest's `onStart`. */
export const forgetWarlordTrips = (): void => warlordTrips.forget();

// Why: `defeat_warlord` hands the orbs over on his death, so the pack is the oracle; `mindTheOrbs` covers a full one.

/** Kill the warlord for the last two orbs; `canRestock` when the bank holds more food for the next step to fetch. */
export async function killTheWarlord(log: (m: string) => void, canRestock = false): Promise<boolean> {
    if (await takeFallenOrbs(log)) {
        return true;
    }
    if (!hasWarlordFood() && !Prayer.available(PROTECT_MELEE)) {
        return Game.inCombat() ? retreatFromWarlord(log) : false;
    }
    if (!(await Traversal.walkResilient(TG_TILE.WARLORD, { radius: 4, attempts: 3, timeoutMs: 240_000, log }))) {
        return false;
    }
    await settleScene();
    const won = await meleeFight({
        what: 'Khazard warlord',
        npcId: WARLORD_ID,
        radius: SEARCH_RADIUS,
        guard: WARLORD_GUARD,
        errand: mindTheOrbs,
        // Why: with no food banked, leaving would only bring the same fight back on fewer hitpoints.
        outOfFood: () => canRestock && warlordTrips.start(log, foodLeft()),
        won: () => heldId(TG_ITEM.ORBS.id) > 0
    }, log);
    if (won) {
        forgetWarlordTrips();
    }
    return won;
}

// Why: opening the chest and climbing the wall both run `~npc_retaliate`, and a commander swinging at the bot walks it off every stand the leg depends on.
export async function clearCommander(log: (m: string) => void): Promise<boolean> {
    if (target(COMMANDER_ID, 6) === null) {
        return true;
    }
    log('a Khazard commander is in the way — clearing it');
    return meleeFight({
        what: 'Khazard commander',
        npcId: COMMANDER_ID,
        radius: 6,
        guard: COMMANDER_GUARD,
        won: () => target(COMMANDER_ID, 6) === null
    }, log);
}

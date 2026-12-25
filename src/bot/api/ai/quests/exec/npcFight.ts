import { MIN_EAT_HP } from '../../../combat/food.js';
import { EventSignal } from '../../../execution/EventSignal.js';
import { Execution } from '../../../execution/Execution.js';
import { Game } from '../../../game/Game.js';
import { Inventory } from '../../../inventory/Inventory.js';
import { Npcs, type Npc } from '../../../npcs/Npcs.js';
import { Prayer } from '../../../prayer/Prayer.js';
import { Skills } from '../../../skills/Skills.js';
import { Sustain } from '../../../sustain/Sustain.js';
import { ChatDialog } from '../../../ui/dialogue/ChatDialog.js';
import { foeByNpc, foePeakHit } from '../fight/melee.js';
import { foeEatLine } from '../fight/model.js';
import { QUEST_FOOD_ITEMS } from '../food.js';
import { PRAYER_FLOOR, PRAYER_POTION_IDS, PROTECTION_NAME } from '../prayer.js';
import { driveChoice } from './prompts.js';

const RATION_IDS = new Set(QUEST_FOOD_ITEMS.map(item => item.id));

/** Everything in the pack that a module eating `QUEST_RATIONS` can eat. */
export const rationsHeld = (): number => Inventory.items().filter(item => RATION_IDS.has(item.id)).length;

const packStamp = (): string => Inventory.items().map(item => `${item.slot}:${item.id}:${item.count}`).join();

/** Run the host's eating and prayer for this tick; true when it ate or drank, which also drops the attack. */
export async function upkeepAte(): Promise<boolean> {
    const tick = Game.tick();
    const pack = packStamp();
    const dosing = Prayer.points() <= PRAYER_FLOOR && Inventory.items().some(item => PRAYER_POTION_IDS.includes(item.id));
    await Sustain.run();
    // Why: the upkeep sends a prayer dose without waiting for it, and the server drops a second op in the same tick.
    if (dosing && Game.tick() === tick) {
        await Execution.delayTicks(1);
    }
    return packStamp() !== pack;
}

/** The food is gone, there is no melee protection and its next two hits could kill. */
function mustLeave(npcId: number, food: number): boolean {
    const max = Skills.level('hitpoints');
    const foe = foeByNpc(npcId);
    if (food > 0 || max <= 0 || !foe || Prayer.available(PROTECTION_NAME.melee)) {
        return false;
    }
    return Skills.effective('hitpoints') <= Math.min(max - 1, foeEatLine(MIN_EAT_HP, foePeakHit(foe), max));
}

/** Wins that need more are rare in the fight model, even at 30 Attack and Strength against 170 hitpoints. */
const MAX_FOOD_TRIPS = 15;
/** The first can be bad luck; an account the npc heals back from is out after the second. */
const MAX_WASTED_TRIPS = 2;

// Why: the npc heals while the account is at the bank, and a trip changes the pack and the xp, so the engine takes a fight that gets nowhere for progress.

/** The trips to the bank a fight with one npc has cost; they stop for good once they no longer wear it down. */
export class FoodTrips {
    private taken = 0;
    private wasted = 0;
    /** The npc's fewest hitpoints at the start of a trip; Infinity when nothing has shown them. */
    private lowest = Infinity;
    private over = false;

    constructor(private readonly npcId: number) {}

    /** Start again at none: the npc is dead, or the quest begins anew. */
    forget(): void {
        this.taken = 0;
        this.wasted = 0;
        this.lowest = Infinity;
        this.over = false;
    }

    /** True when it is time to go for food and going still pays, which counts the trip; only for a fight with a bank to go back to. */
    start(log: (m: string) => void, food = rationsHeld()): boolean {
        if (this.over || !mustLeave(this.npcId, food)) {
            return false;
        }
        const npc = Npcs.query().where(n => n.id === this.npcId).nearest();
        if (npc?.health === 0 && npc.snap.totalHealth > 0) {
            return false;
        }
        // Why: an npc nothing has hit yet reads 0 too, without a total.
        const left = npc?.health || Infinity;
        if (this.taken > 0 && left >= this.lowest) {
            this.wasted++;
        }
        this.over = this.taken >= MAX_FOOD_TRIPS || this.wasted >= MAX_WASTED_TRIPS;
        if (this.over) {
            log(`${this.taken} trips for food, and going again no longer pays: fighting on without`);
            return false;
        }
        this.taken++;
        this.lowest = Math.min(this.lowest, left);
        return true;
    }
}

/** 90 seconds, as long as the monster hunt gives a target that takes no damage. */
const STALL_TICKS = 150;
/** Three minutes: the damage already done is worth waiting out a run of misses. */
const WOUNDED_STALL_TICKS = 300;
/** Ten minutes. */
const CAP_TICKS = 1000;
/** Ticks an Attack click gets before it is sent again: out of combat, and while something is still hitting the account. */
const RECLICK_TICKS = 5;
const RECLICK_FIGHTING_TICKS = 13;
// Why: the npcs wander, so one empty look can be a walk out of the query.
const GONE_LOOKS = 4;

/** `stalled` covers an npc that refused the attack, one the account cannot hurt, and the hard cap. */
export type NpcFightEnd = 'won' | 'stalled' | 'stopped';

export interface NpcFight {
    name: string;
    /** The npc being fought; null once it is gone from the scene. */
    find: () => Npc | null;
    log: (m: string) => void;
    /** Ticks an npc not wounded yet is given. */
    stallTicks?: number;
}

// Why: these fights have no bank behind them, so with the food gone the account's best chance is to finish what it started.

/** Fight one npc to its death, eating and praying through the host's hook, one action a tick. */
export async function fightNpc({ name, find, log, stallTicks = STALL_TICKS }: NpcFight): Promise<NpcFightEnd> {
    const started = Game.tick();
    let hurtAt = started;
    let hurtIt = false;
    let xp = Skills.xp('hitpoints');
    let clicked = -1;
    let clickedAt = started;
    let gone = 0;
    for (;;) {
        if (EventSignal.pending()) {
            return 'stopped';
        }
        if (ChatDialog.isOpen() || ChatDialog.canContinue()) {
            await driveChoice([], log);
        }
        const ate = await upkeepAte();
        const now = Game.tick();
        // Why: every point of damage pays Hitpoints xp, and another player's hits on the same npc pay none.
        if (Skills.xp('hitpoints') > xp) {
            xp = Skills.xp('hitpoints');
            hurtAt = now;
            hurtIt = true;
        }
        const npc = find();
        if (!npc) {
            if (++gone >= GONE_LOOKS) {
                return hurtIt ? 'won' : 'stalled';
            }
            clicked = -1;
            await Execution.delayTicks(1);
            continue;
        }
        gone = 0;
        if (now - hurtAt >= (hurtIt ? WOUNDED_STALL_TICKS : stallTicks) || now - started >= CAP_TICKS) {
            log(`${name}: no damage for ${now - hurtAt} ticks, ${now - started} in the fight, giving it up`);
            return 'stalled';
        }
        if (ate || npc.index !== clicked || now - clickedAt >= (Game.inCombat() ? RECLICK_FIGHTING_TICKS : RECLICK_TICKS)) {
            if (await npc.interact('Attack')) {
                clicked = npc.index;
                clickedAt = now;
            } else if (!hurtIt) {
                log(`could not attack ${name}`);
                return 'stalled';
            }
        }
        await Execution.delayTicks(1);
    }
}

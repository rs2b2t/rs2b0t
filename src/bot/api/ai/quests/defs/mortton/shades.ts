import { Reachability } from '../../../../../event/webwalk/geometry/Reachability.js';
import { foodHealAmount, MIN_EAT_HP } from '../../../../combat/food.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { findSceneTarget } from '../../exec/prompts.js';
import { SM_ID, SM_NPC_ID, SM_TILE } from './areas.js';
import { castsAtShades, CRUMBLE_UNDEAD, liveCrumbleCasts } from './shadeFight.js';

const SEARCH_RADIUS = 15;
const LOOT_RADIUS = 12;
const EAT_AT_MISSING = 12;
/** Ticks a single shade is given before the loop gives the step back. */
const FIGHT_GUARD = 220;
const REACH_STEPS = 4096;
const CAST_EVERY_TICKS = 5;

// Why: a Loar Shadow becomes a Loar Shade once attacked, keeping its index, so the pair is one target.
const SHADE_IDS: readonly number[] = [SM_NPC_ID.SHADOW, SM_NPC_ID.SHADE];

// Why: the host eats nothing that overheals, so waiting on a Shark at 12 missing hitpoints spent the fight neither eating nor attacking.
function hungry(): boolean {
    const max = Skills.level('hitpoints');
    const hp = Skills.effective('hitpoints');
    if (max <= 0 || hp > max - EAT_AT_MISSING) {
        return false;
    }
    const heals = Inventory.items()
        .filter(i => !i.noted && i.actions().some(op => /^eat$/i.test(op)))
        .map(i => foodHealAmount(i.name ?? ''));
    return heals.some(heal => hp + heal <= max) || (heals.length > 0 && hp <= MIN_EAT_HP);
}

// Why: a shade 15 tiles off can stand behind a house wall, and one seen from inside a shut house is out of reach, so only a reachable one counts.
function target(): Npc | null {
    return Npcs.query()
        .where(n => SHADE_IDS.includes(n.id))
        .action('Attack')
        .where(n => !n.targetsAnotherPlayer())
        .within(SEARCH_RADIUS)
        .where(n => Reachability.canReach(n.tile(), { adjacentOk: true, maxSteps: REACH_STEPS }))
        .nearest();
}

const remainsOnFloor = () =>
    GroundItems.query().where(g => g.id === SM_ID.REMAINS).within(LOOT_RADIUS).nearest();

/** Take one set of remains off the floor. */
async function loot(): Promise<boolean> {
    const drop = remainsOnFloor();
    if (!drop) {
        return false;
    }
    const before = Inventory.countById(SM_ID.REMAINS);
    if (!(await drop.interact('Take'))) {
        return false;
    }
    return Execution.delayUntil(() => Inventory.countById(SM_ID.REMAINS) > before, 6000);
}

// Why: the kill and the loot are one step, since `decide` cannot see the floor and a set of remains left there is a sixth shade to kill.

/** Kill one shade and pocket what it leaves. */
export async function huntShade(log: (m: string) => void): Promise<boolean> {
    if (await loot()) {
        return true;
    }
    let shade = target();
    for (const site of [SM_TILE.TOWN, SM_TILE.TEMPLE_DOOR]) {
        if (shade) break;
        if (!(await Traversal.walkResilient(site, { radius: 4, attempts: 3, timeoutMs: 180_000, log }))) {
            return false;
        }
        shade = await findSceneTarget(target, 6);
    }
    if (!shade) {
        log('no reachable Loar Shadow in town or by the temple');
        return false;
    }
    return fightShade(shade, log);
}

// Why: a swing between two casts puts the next one off, so an account that casts does not strike back until its runes are gone.

/** Fight one shade to its end, by Crumble Undead where the weapon would lose, and take its remains. */
export async function fightShade(shade: Npc, log: (m: string) => void): Promise<boolean> {
    let casting = castsAtShades();
    if (casting) {
        log(`casting ${CRUMBLE_UNDEAD.name}: the weapon alone would lose to the shades`);
    }
    Game.setAutoRetaliate(!casting);
    let nextCast = 0;
    const index = shade.index;
    let swings = 0;
    let lastTick = -1;
    for (let i = 0; i < FIGHT_GUARD; i++) {
        if (EventSignal.pending()) {
            log('yielding to a random event mid-shade');
            return false;
        }
        const now = Game.tick();
        if (now === lastTick) {
            await Execution.delayTicks(1);
            continue;
        }
        lastTick = now;
        if (!Npcs.all().some(n => n.index === index)) {
            // The corpse drops on the tile it sank on; give the server a tick to place it.
            await Execution.delayTicks(1);
            return (await loot()) || swings > 0;
        }
        if (hungry()) {
            await Sustain.run();
            continue;
        }
        if (casting && liveCrumbleCasts() === 0) {
            log('out of runes: finishing the shade by hand');
            casting = false;
            Game.setAutoRetaliate(true);
        }
        if (casting) {
            const undead = Npcs.all().find(n => n.index === index);
            if (now >= nextCast && undead && (await Game.castOnNpc(CRUMBLE_UNDEAD.name, undead))) {
                nextCast = now + CAST_EVERY_TICKS;
                swings++;
            }
            await Execution.delayTicks(1);
            continue;
        }
        if (Game.inCombat()) {
            await Execution.delayTicks(1);
            continue;
        }
        const live = Npcs.all().find(n => n.index === index);
        if (live && (await live.interact('Attack'))) {
            swings++;
        }
        await Execution.delayTicks(1);
    }
    log(`gave up on Loar Shadow ${index} after ${swings} attacks`);
    return false;
}

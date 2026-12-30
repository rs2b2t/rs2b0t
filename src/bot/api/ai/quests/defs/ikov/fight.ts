// docs/QUESTS.md
import { afterDialogueAction } from '../../exec/primitives.js';
import { DirectNavigator } from '../../../../../event/webwalk/DirectNavigator.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { GroundItems } from '../../../../grounditems/GroundItems.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs } from '../../../../locs/Locs.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Players } from '../../../../players/Players.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Modals } from '../../../../ui/widgets/Modals.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { IKOV_BOWS, IKOV_FOODS, IKOV_LOC, IKOV_NAME, IKOV_NPC, IKOV_TILE, LAVA_BRIDGE_ZONE } from './areas.js';
import { escapePocket, pullTrapLever, templeWalk, wearFearPendant } from './dungeon.js';
import { starving } from './supplies.js';

/** Ticks the Fire Warrior is given before the leg hands the tick back to the engine. */
const WARRIOR_GUARD = 900;
/** The bow's second combat-tab style. */
const RAPID_MODE = 1;
/** Ticks with no target and no shot taken before the summon counts as failed. */
const NEVER_APPEARED = 30;
const LUCIEN_GUARD = 400;
const EAT_AT_MISSING = 18;
const ARROW_RADIUS = 12;
const WALK_MS = 300_000;
/** Ticks between progress lines while a fight is running. */
const REPORT_TICKS = 40;
// Why: one fight at him runs about five minutes, and the supervisor reads ten quiet minutes as a wedge.
const OTHERS_WAIT_MS = 300_000;
const RAISE_RECHECK_TICKS = 5;

function hungry(): boolean {
    const max = Skills.level('hitpoints');
    return max > 0 && Skills.effective('hitpoints') <= max - EAT_AT_MISSING;
}

// Why: `Sustain.run()` does not report whether it ate, so an empty pack cannot drive the loop condition.
function canEat(): boolean {
    return IKOV_FOODS.some(food => Inventory.contains(food, 'unnoted'));
}

/** Every ice-arrow stack size renders under one display name, so the pack is counted by name. */
function iceArrowsHeld(): number {
    return Inventory.count(IKOV_NAME.ICE_ARROWS) + (Equipment.contains(IKOV_NAME.ICE_ARROWS) ? wornArrows() : 0);
}

/** The quiver alone, which is all a bow can shoot. */
function wornArrows(): number {
    return Equipment.items()
        .filter(i => (i.name ?? '').toLowerCase() === IKOV_NAME.ICE_ARROWS.toLowerCase())
        .reduce((sum, i) => sum + i.count, 0);
}

// Why: Recovered arrows land in inventory, but only equipped arrows can fire; track total and equipped counts separately.

/** What a fight should do next, given what is nocked and what is packed. */
export type ArrowAction = 'shoot' | 'nock' | 'sweep' | 'spent';

/** Decide between shooting, nocking, sweeping and giving up. Pure, so the empty-quiver case is testable. */
export function arrowAction(quiver: number, pack: number, sweepable: boolean): ArrowAction {
    if (quiver > 0) {
        return 'shoot';
    }
    if (pack > 0) {
        return 'nock';
    }
    return sweepable ? 'sweep' : 'spent';
}

/** Move a pack stack into the quiver; true once there is something nocked to shoot. */
async function nockArrows(): Promise<boolean> {
    if (wornArrows() > 0) {
        return true;
    }
    if (Inventory.count(IKOV_NAME.ICE_ARROWS) === 0) {
        return false;
    }
    return Equipment.equip(IKOV_NAME.ICE_ARROWS);
}

/** The Fire Warrior refuses anything but ranged, and only with ice arrows in the quiver. */
async function armForTheWarrior(log: (m: string) => void, bowId: number): Promise<boolean> {
    if (!(await Equipment.equipById(bowId))) {
        log('ikov: could not wield the bow for the Fire Warrior');
        return false;
    }
    if (!(await nockArrows())) {
        log('ikov: no ice arrows to nock');
        return false;
    }
    // Why: the warrior refuses any `%damagetype` but ranged, and rapid is the fastest of the bow's 3.
    Game.setCombatMode(RAPID_MODE);
    return true;
}

function shouldRetreat(npc: Npc | null): boolean {
    return npc !== null && !(npc.snap.totalHealth > 0 && npc.health === 0) && starving();
}

async function pickUpArrows(log: (m: string) => void): Promise<void> {
    for (let sweep = 0; sweep < 12; sweep++) {
        const drop = GroundItems.query()
            .where(g => (g.name ?? '').toLowerCase() === IKOV_NAME.ICE_ARROWS.toLowerCase())
            .action('Take')
            .within(ARROW_RADIUS)
            .nearest();
        if (!drop) {
            return;
        }
        const where = drop.tile();
        if (drop.distance() > 1) {
            await DirectNavigator.walkTo(where, 0, 6000);
            if (shouldRetreat(warrior())) return;
        }
        const still = GroundItems.query()
            .where(g => (g.name ?? '').toLowerCase() === IKOV_NAME.ICE_ARROWS.toLowerCase())
            .action('Take')
            .within(ARROW_RADIUS)
            .nearest();
        if (!still || !(await still.interact('Take'))) {
            return;
        }
        await Execution.delayTicks(2);
        await Sustain.run();
        if (shouldRetreat(warrior())) return;
    }
    log(`ikov: recovered arrows, ${iceArrowsHeld()} held`);
}

// Why: an empty bow answers every later Attack click with "There is no ammo left in your quiver", which the hobgoblin farm 2 legs on pays for.
/** Take the bow off once the quiver behind it is empty. */
async function stowSpentBow(log: (m: string) => void): Promise<void> {
    const bow = IKOV_BOWS.find(bow => Equipment.contains(bow.name));
    if (!bow || iceArrowsHeld() > 0) {
        return;
    }
    log(`ikov: stowing ${bow.name} with the quiver empty`);
    await Equipment.unequip(bow.name);
}

function walkToFireDoor(log: (m: string) => void): Promise<boolean> {
    return Traversal.walkResilient(IKOV_TILE.FIRE_DOOR_SOUTH, {
        radius: 2,
        attempts: 3,
        timeoutMs: WALK_MS,
        avoidZones: [LAVA_BRIDGE_ZONE],
        log
    });
}

function warrior(): Npc | null {
    return Npcs.query().where(n => n.id === IKOV_NPC.FIRE_WARRIOR).action('Attack').within(15).nearest();
}

/** One Fire Warrior in view, read before the first shot. */
export interface WarriorSighting {
    index: number;
    health: number;
    totalHealth: number;
    inCombat: boolean;
    targetsAnother: boolean;
    /** Other players in view whose face entity is this warrior. */
    aimedAt: number;
}

export type WarriorMove = { kind: 'raise' } | { kind: 'shoot'; index: number } | { kind: 'wait'; why: string };

// Why: his death moves only the player with the most hero points (`npc_findhero`) from stage 30 to 40, so a warrior someone else has hit is a kill that may not count.

/** Why the warrior is another player's fight, or null when he is free to shoot. */
export function warriorTaken(s: WarriorSighting): string | null {
    if (s.aimedAt > 0) {
        return `${s.aimedAt} other player(s) attacking him`;
    }
    if (s.targetsAnother && s.inCombat) {
        return 'he is fighting another player';
    }
    if (s.totalHealth > 0 && s.health < s.totalHealth) {
        return `he is hurt (${s.health}/${s.totalHealth}) by someone else's hits`;
    }
    return null;
}

/** Shoot our own warrior or a free one, raise one when none is up, else wait for the other fights to end. */
export function pickWarrior(seen: readonly WarriorSighting[], ours: number): WarriorMove {
    if (seen.length === 0) {
        return { kind: 'raise' };
    }
    if (ours >= 0 && seen.some(s => s.index === ours)) {
        return { kind: 'shoot', index: ours };
    }
    const whys: string[] = [];
    for (const s of seen) {
        const why = warriorTaken(s);
        if (why === null) {
            return { kind: 'shoot', index: s.index };
        }
        whys.push(why);
    }
    return { kind: 'wait', why: whys.join('; ') };
}

function sightings(): WarriorSighting[] {
    const others = Players.query().results();
    return Npcs.query().where(n => n.id === IKOV_NPC.FIRE_WARRIOR).within(15).results().map(n => ({
        index: n.index,
        health: n.health,
        totalHealth: n.snap.totalHealth,
        inCombat: n.inCombat,
        targetsAnother: n.targetsAnotherPlayer(),
        aimedAt: others.filter(p => p.snap.faceEntity === n.index).length
    }));
}

function ownWarrior(index: number): Npc | null {
    return Npcs.query().where(n => n.id === IKOV_NPC.FIRE_WARRIOR && n.index === index).action('Attack').within(15).nearest();
}

/** Stand back at the trap-lever door until no warrior in view is someone else's fight. */
async function waitOutOthers(why: string, log: (m: string) => void): Promise<boolean> {
    log(`ikov: the Fire Warrior is someone else's fight (${why}) — waiting by the trap-lever door`);
    await Traversal.walkResilient(IKOV_TILE.TRAPLEVER_DOOR_SOUTH, { radius: 1, attempts: 2, timeoutMs: 30_000, avoidZones: [LAVA_BRIDGE_ZONE], log });
    const free = await Execution.delayUntil(() => pickWarrior(sightings(), -1).kind !== 'wait', OTHERS_WAIT_MS);
    if (!free) {
        log(`ikov: the other fight at the Fire Warrior outlasted ${OTHERS_WAIT_MS / 60_000} minutes`);
        return false;
    }
    return walkToFireDoor(log);
}

/** The index of a warrior this fight may shoot: a free one in view, or one it raised itself. */
async function claimWarrior(log: (m: string) => void): Promise<number> {
    for (let round = 0; round < 3; round++) {
        let move = pickWarrior(sightings(), -1);
        if (move.kind === 'wait') {
            if (!(await waitOutOthers(move.why, log))) {
                return -1;
            }
            move = pickWarrior(sightings(), -1);
        }
        if (move.kind === 'raise') {
            if (!(await summonWarrior(log))) {
                return -1;
            }
            // Why: another player who opened the door on the same tick aims at him a moment later, and two players on one warrior share the kill.
            await Execution.delayTicks(RAISE_RECHECK_TICKS);
            move = pickWarrior(sightings(), -1);
        }
        if (move.kind === 'shoot') {
            return move.index;
        }
    }
    log('ikov: no Fire Warrior of our own after 3 tries');
    return -1;
}

// Why: opening the door below the stage summons the warrior on the near side and blasts you back a tile.
async function summonWarrior(log: (m: string) => void): Promise<boolean> {
    if (warrior()) {
        return true;
    }
    const door = Locs.query().where(l => l.id === IKOV_LOC.FIREWARRIOR_DOOR).within(6).nearest();
    if (!door) {
        log('ikov: no fire warrior door in reach');
        return false;
    }
    log('ikov: opening the fire warrior door');
    if (!(await door.interact('Open'))) {
        log('ikov: the fire warrior door refused the click');
        return false;
    }
    const came = await Execution.delayUntil(() => warrior() !== null, 20_000);
    // Why: "no warrior" reads the same whether the cutscene never fired or the scene is being filtered, and the two have different fixes.
    log(came
        ? 'ikov: the Fire Warrior is up'
        : `ikov: no Fire Warrior after the door — scene holds ${tallyNearby()}`);
    return came;
}

function tallyNearby(): string {
    const names = Npcs.query().within(15).results().map(n => `${n.name ?? '?'}#${n.id}`);
    return names.length === 0 ? 'nothing' : [...new Set(names)].join(', ');
}

// Why: a chat modal with no continue button never drains, and a fight loop that keeps yielding to it spins out the guard in silence.

/** Click through what the last op raised; close it outright if it will not drain. */
async function drainDialogue(log?: (m: string) => void): Promise<void> {
    for (let i = 0; i < 20; i++) {
        if (ChatDialog.canContinue()) {
            await afterDialogueAction(await ChatDialog.continue(), 1);
            continue;
        }
        if (!ChatDialog.isOpen()) {
            return;
        }
        await Execution.delayTicks(1);
    }
    if (ChatDialog.isOpen()) {
        log?.('ikov: a chat modal would not drain — closing it and fighting on');
        await Modals.closeIfOpen();
    }
}

/** Shoot the Fire Warrior down with ice arrows and sweep the spent ones up. */
export async function fightFireWarrior(log: (m: string) => void, bowId: number): Promise<boolean> {
    if (!(await escapePocket(log))) {
        return false;
    }
    if (!(await wearFearPendant(log))) {
        return false;
    }
    if (!(await armForTheWarrior(log, bowId))) {
        return false;
    }
    // Why: the journal renders stages 20 and 30 alike, so a run interrupted between the search and the pull reads as pulled and finds the door shut.
    if (!(await walkToFireDoor(log))) {
        log('ikov: the trap-lever door is shut — pulling the lever again');
        if (!(await pullTrapLever(log)) || !(await walkToFireDoor(log))) {
            return false;
        }
    }
    const chosen = await claimWarrior(log);
    if (chosen < 0) {
        return false;
    }

    Game.setAutoRetaliate(true);
    let attacking = -1;
    let missing = 0;
    let swings = 0;
    let refused = 0;
    // Why: a sweep that recovers nothing mustn't be retried every tick, so the second empty quiver in a row ends the fight.
    let swept = false;
    // Why: auto-retaliate fights the warrior whether or not our Attack clicks land, so "did a shot go out" can't tell whether the fight happened.
    let engaged = false;
    let lastTick = -1;
    let reported = -1;
    for (let i = 0; i < WARRIOR_GUARD; i++) {
        if (EventSignal.pending()) {
            log('ikov: yielding the Fire Warrior to a random event');
            return false;
        }
        const now = Game.tick();
        if (now === lastTick) {
            await Execution.delayTicks(1);
            continue;
        }
        lastTick = now;
        engaged = engaged || Game.inCombat();
        // Why: every branch below can yield the tick, so a report only on the shooting one leaves a stalled fight silent.
        if (now - reported >= REPORT_TICKS) {
            reported = now;
            const target = warrior();
            log(`ikov: warrior fight hp=${Skills.effective('hitpoints')}/${Skills.level('hitpoints')}`
                + ` arrows=${iceArrowsHeld()} shots=${swings} refused=${refused} engaged=${engaged} food=${canEat()}`
                + ` target=${target ? `${target.tile().x},${target.tile().z}` : 'none'}`
                + ` chat=${ChatDialog.isOpen() ? 'open' : 'closed'}`);
        }
        if (ChatDialog.isOpen() || ChatDialog.canContinue()) {
            await drainDialogue(log);
            continue;
        }
        if (hungry() && canEat()) {
            await Sustain.run();
            continue;
        }
        const npc = ownWarrior(chosen);
        if (!npc) {
            attacking = -1;
            missing++;
            if (engaged && missing >= 4) {
                log(`ikov: the Fire Warrior is down after ${swings} shots`);
                await drainDialogue();
                await pickUpArrows(log);
                // Why: the sweep leaves the recovered arrows in the pack, and the next leg reads the quiver, so what was picked up is nocked before the bow comes off.
                await nockArrows();
                await stowSpentBow(log);
                return true;
            }
            // Why: spinning out the full guard on an empty scene costs 3 minutes and says nothing; the tally names what is standing there.
            if (!engaged && missing >= NEVER_APPEARED) {
                log(`ikov: the Fire Warrior never joined the fight — scene holds ${tallyNearby()}`);
                return false;
            }
            await Execution.delayTicks(1);
            continue;
        }
        missing = 0;
        if (shouldRetreat(npc)) {
            log(`ikov: leaving the Fire Warrior at ${Skills.effective('hitpoints')} HP with no food`);
            const disabled = Game.autoRetaliateOn() && Game.setAutoRetaliate(false);
            if (disabled) await Execution.delayTicks(1);
            const left = await templeWalk(IKOV_TILE.TRAPLEVER_DOOR_SOUTH, 0, log);
            if (disabled && left && !Game.inCombat()) Game.setAutoRetaliate(true);
            return false;
        }
        // Why: 80% of shots land on the floor, so an empty quiver mid-fight is a sweep; only the quiver counts here, since `iceArrowsHeld` adds the pack and a swept pack reads as armed.
        const next = arrowAction(wornArrows(), Inventory.count(IKOV_NAME.ICE_ARROWS), !swept);
        if (next !== 'shoot') {
            if (next === 'spent') {
                log('ikov: nothing left to shoot the Fire Warrior with');
                return false;
            }
            if (next === 'sweep') {
                log('ikov: the quiver is empty — sweeping the spent arrows');
                swept = true;
                await pickUpArrows(log);
                continue;
            }
            if (!(await nockArrows())) {
                log('ikov: nothing left to shoot the Fire Warrior with');
                return false;
            }
            log(`ikov: nocked ${wornArrows()} ice arrows`);
            swept = false;
            attacking = -1;
            continue;
        }
        if (npc.index === attacking && Game.inCombat()) {
            await Execution.delayTicks(1);
            continue;
        }
        if (await npc.interact('Attack')) {
            attacking = npc.index;
            swings++;
            engaged = true;
        } else if (refused++ === 0) {
            const at = npc.tile();
            log(`ikov: the Fire Warrior refused an Attack click at (${at.x},${at.z}), ${npc.distance()} away`);
        }
        await Execution.delayTicks(1);
    }
    log(`ikov: the Fire Warrior outlived ${WARRIOR_GUARD} ticks`);
    return false;
}

function lucien(): Npc | null {
    return Npcs.query().where(n => n.id === IKOV_NPC.LUCIEN_HOSTILE).action('Attack').nearest();
}

/**
 * Kill Lucien for the Armadyl ending. He is level 14 and the pendant is what makes him attackable.
 * @see docs/decisions/quest-pitfalls-26.md
 */
export async function killLucien(log: (m: string) => void): Promise<boolean> {
    if (!Equipment.contains(IKOV_NAME.PENDANT_ARMADYL)) {
        if (!(await Equipment.equip(IKOV_NAME.PENDANT_ARMADYL))) {
            log('ikov: no Armadyl pendant to wear — Lucien cannot be attacked without it');
            return false;
        }
    }
    await stowSpentBow(log);
    if (!(await Traversal.walkResilient(IKOV_TILE.LUCIEN_HUT, { radius: 4, attempts: 3, timeoutMs: 600_000, log }))) {
        return false;
    }
    Game.setAutoRetaliate(true);
    let attacking = -1;
    let missing = 0;
    let swings = 0;
    let engaged = false;
    let lastTick = -1;
    for (let i = 0; i < LUCIEN_GUARD; i++) {
        if (EventSignal.pending()) {
            return false;
        }
        const now = Game.tick();
        if (now === lastTick) {
            await Execution.delayTicks(1);
            continue;
        }
        lastTick = now;
        engaged = engaged || Game.inCombat();
        if (ChatDialog.isOpen() || ChatDialog.canContinue()) {
            await drainDialogue(log);
            continue;
        }
        if (hungry() && canEat()) {
            await Sustain.run();
            continue;
        }
        const npc = lucien();
        if (!npc) {
            attacking = -1;
            missing++;
            if (engaged && missing >= 5) {
                log(`ikov: Lucien is banished after ${swings} attacks`);
                await drainDialogue();
                // Why: the completion scroll is a main modal, and one left up stops the retreat to a bank dead.
                await Modals.closeIfOpen();
                return true;
            }
            await Execution.delayTicks(1);
            continue;
        }
        missing = 0;
        if (npc.index === attacking && Game.inCombat()) {
            await Execution.delayTicks(1);
            continue;
        }
        if (await npc.interact('Attack')) {
            attacking = npc.index;
            swings++;
            engaged = true;
        }
        await Execution.delayTicks(1);
    }
    log(`ikov: Lucien outlived ${LUCIEN_GUARD} ticks`);
    return false;
}

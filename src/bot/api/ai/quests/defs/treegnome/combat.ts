import { afterDialogueAction } from '../../exec/primitives.js';
import { foodCount } from '../../../../combat/food.js';
import { reader } from '../../../../../adapter/ClientAdapter.js';
import { DirectNavigator } from '../../../../../event/webwalk/DirectNavigator.js';
import { Reachability } from '../../../../../event/webwalk/geometry/Reachability.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Traversal } from '../../../../walking/Traversal.js';
import type { QuestSnapshot } from '../../engine/types.js';
import { heldId, settleScene } from '../../exec/prompts.js';
import { QuestFood } from '../../food.js';
import { strikeSpell } from '../../strike.js';
import { readyStrikes } from '../../strikeCombat.js';
import { TG_ITEM, TG_TILE } from './areas.js';
import { away, outOfReach, RING_EDGE, RING_OUTSIDE, RingFight, WARLORD_MAX_HIT } from './ring.js';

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

interface MeleeFight {
    what: string;
    npcId: number;
    radius: number;
    won: () => boolean;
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
            const outOfFood = fight.npcId === WARLORD_ID && !hasWarlordFood();
            if (!Prayer.active(PROTECT_MELEE)) {
                if (canPray && Prayer.points() > 0) {
                    const raised = await Prayer.set(PROTECT_MELEE, true);
                    if (raised || !outOfFood) continue;
                }
                if (outOfFood) return await retreatFromWarlord(log);
            }
            if (!outOfFood && hungry()) {
                await Sustain.run();
                continue;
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

/** `defeat_warlord` hands the orbs over on his death, so the pack is the oracle. */
export async function killTheWarlord(log: (m: string) => void): Promise<boolean> {
    if (heldId(TG_ITEM.ORBS.id) > 0) {
        return true;
    }
    if (!hasWarlordFood() && !Prayer.available(PROTECT_MELEE)) {
        return Game.inCombat() ? retreatFromWarlord(log) : false;
    }
    if (!(await Traversal.walkResilient(TG_TILE.WARLORD, { radius: 4, attempts: 3, timeoutMs: 240_000, log }))) {
        return false;
    }
    await settleScene();
    return meleeFight({
        what: 'Khazard warlord',
        npcId: WARLORD_ID,
        radius: SEARCH_RADIUS,
        guard: WARLORD_GUARD,
        won: () => heldId(TG_ITEM.ORBS.id) > 0
    }, log);
}

/** The levels at which rune armour, a rune scimitar and eight lobsters beat him nine times in ten without a prayer, by the server's hit rolls. */
const WARLORD_LEVEL = 40;

/** An account he would kill in melee: it casts at him, and runs past his commanders. */
export function isLow({ attack = 99, defence = 99, hitpoints = 99, prayerLevel = 99 }: QuestSnapshot): boolean {
    return attack < WARLORD_LEVEL || hitpoints < WARLORD_LEVEL || (defence < WARLORD_LEVEL && prayerLevel < PROTECT_LEVEL);
}

/** Twenty minutes; at Magic 13 nine fights in ten take under nine. */
const RING_GUARD = 2000;
/** From the edge to the far side of the ring. */
const RING_RADIUS = 24;
/** Ticks the spent runes' last spell may still need to kill him. */
const LAST_SPELL_TICKS = 6;
const level0 = (spot: { x: number; z: number }) => ({ ...spot, level: 0 });

function bestStrike(): string | null {
    const worn = Equipment.items().flatMap(item => item.name ? [item.name] : []);
    return strikeSpell(Skills.effective('magic'), rune => Inventory.count(rune), worn);
}

/** Cast at the warlord from the edge of his ring until his death hands the orbs over. */
export async function shootTheWarlord(log: (m: string) => void): Promise<boolean> {
    const won = () => heldId(TG_ITEM.ORBS.id) > 0;
    if (won()) return true;
    // Why: the armour it takes off may fill the pack, and a full pack drops the orbs; the next pass banks it.
    if (!(await readyStrikes(log)) || Inventory.isFull()) return false;
    if (!(await Traversal.walkResilient(RING_OUTSIDE, { radius: 0, attempts: 3, timeoutMs: 240_000, log }))) return false;
    await settleScene();
    const fight = new RingFight((from, to) => Reachability.lineOfSight(level0(from), level0(to)));
    const started = Game.tick();
    let last = -1, casts = 0, castAt = started, runes = Inventory.count('Mind rune');
    while (Game.tick() - started < RING_GUARD) {
        const tick = Game.tick();
        if (tick === last) {
            await Execution.delayTicks(1);
            continue;
        }
        last = tick;
        const here = reader.serverTile() ?? Game.tile();
        if (won()) {
            log(`Khazard warlord: down after ${casts} casts`);
            await drainDialogue();
            return true;
        }
        if (!here || away(here, RING_OUTSIDE) > 6) return false;
        const lord = target(WARLORD_ID, RING_RADIUS);
        const left = Inventory.count('Mind rune');
        if (left < runes) {
            casts++;
            castAt = tick;
            if (lord) fight.cast(tick, away(here, lord.networkTile()));
            Execution.noteProgress();
        }
        runes = left;
        const spell = bestStrike();
        // Why: a box, a random event and a bite all cost ticks, and a tick lost inside the ring can be a blow, so they wait for the tile outside.
        if (!lord || !spell || EventSignal.pending() || ChatDialog.isOpen()) {
            if (!outOfReach(here)) await DirectNavigator.walk(RING_OUTSIDE);
            else if (EventSignal.pending()) return false;
            else if (ChatDialog.isOpen()) await drainDialogue();
            else if (!spell && tick - castAt > LAST_SPELL_TICKS) return false;
            continue;
        }
        if (outOfReach(here)) await Sustain.run();
        if (Game.tick() !== tick) continue;
        const hurt = Skills.effective('hitpoints') <= WARLORD_MAX_HIT;
        const move = fight.next({ tick, here, lord: lord.networkTile(), onMe: lord.targetsMe(), hurt });
        if (move === 'cast') await Game.castOnNpc(spell, lord);
        if (move === 'in') await DirectNavigator.walk(RING_EDGE);
        if (move === 'out') await DirectNavigator.walk(RING_OUTSIDE);
    }
    log(`Khazard warlord: gave up after ${casts} casts`);
    return false;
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

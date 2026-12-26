import { actions, reader, type WorldTile } from '../../../../../adapter/ClientAdapter.js';
import { DirectNavigator } from '../../../../../event/webwalk/DirectNavigator.js';
import { Reachability } from '../../../../../event/webwalk/geometry/Reachability.js';
import { AUTO_TOGGLE_COM } from '../../../../combat/CombatStyleLogic.js';
import { foodHealAmount } from '../../../../combat/food.js';
import { bodyOrigin, type Spot } from '../../../../combat/hunting/logic.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Autocast } from '../../../../magic/Autocast.js';
import type { Npc } from '../../../../npcs/Npcs.js';
import { Skills } from '../../../../skills/Skills.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { atCover, castFromCover } from '../../strikeCombat.js';
import { leaveForSupplies } from './dungeon.js';
import {
    bestFood, castingGearReady, fightJunior, fightMother, FORM_ELEMENT, junior, MAGIC_TAB, mother, motherDown, summonBoss
} from './fight.js';
import { isBossFood } from './food.js';
import {
    besideBody, EAT_AT, elementSpell, MotherTurn, nearestBeside, NOOK, NOOK_MOUTH, type Element, type MotherAct, type MotherLook
} from './noPrayer.js';
import { MELEE_PRAYER_LEVEL, MISSILES_PRAYER_LEVEL } from './prayer.js';

type Log = (m: string) => void;

/** `horror_dagannoth_attack` and `horror_dagannoth_rangeattack`; her staggers and steps are other sequences. */
export const BLOW_ANIM = 1341;
export const VOLLEY_ANIM = 1343;
const CAST_TICKS = 5;
/** Ticks without the junior in view before the fight counts as over. */
const GONE_TICKS = 4;
const FIGHT_TICKS = 1000;

const hitpoints = (): number => Skills.effective('hitpoints');
const here = (): WorldTile | null => reader.serverTile() ?? Game.tile();

const spellFor = (element: Element): string | null => elementSpell(
    element, Skills.effective('magic'), rune => Inventory.count(rune),
    Equipment.items().flatMap(item => item.name ? [item.name] : [])
);

/** Any element hurts the junior, so it gets the cheapest one there are runes for. */
const juniorSpell = (): string | null =>
    spellFor('Wind') ?? spellFor('Water') ?? spellFor('Earth') ?? spellFor('Fire');

async function eatOne(): Promise<boolean> {
    const food = bestFood();
    return food !== null && await food.interact('Eat');
}

// Why: an armed autocast turns the Attack that calms the mother into a spell, and auto-retaliate walks the account out of the nook.
async function readyFight(log: Log): Promise<boolean> {
    Game.setAutoRetaliate(false);
    if (!(await Execution.delayUntilTicks(() => !Game.autoRetaliateOn(), 5))) {
        log('auto-retaliate stays on, so the dagannoths are not fought');
        return false;
    }
    if (Autocast.armed()) {
        if (!(await Game.openSideTab(0))) return false;
        actions.ifButton(AUTO_TOGGLE_COM);
        if (!(await Execution.delayUntilTicks(() => !Autocast.armed(), 5))) return false;
    }
    if (!castingGearReady()) {
        log('need a staff and no armour that hinders spells for the dagannoths');
        return false;
    }
    return Game.openSideTab(MAGIC_TAB);
}

/** Cast at the junior from the nook until it is dead. It fights hand to hand only and cannot come beside the tile. */
export async function fightJuniorFromNook(log: Log): Promise<boolean> {
    let casts = 0;
    let lastCast = -CAST_TICKS;
    let seen = false;
    let gone = 0;
    try {
        if (!(await readyFight(log))) return false;
        for (let i = 0; i < FIGHT_TICKS; i++) {
            if (mother()) return true;
            const target = junior();
            if (!target) {
                if (!seen) {
                    if (!(await summonBoss(log)) || !(await Execution.delayUntilTicks(() => junior() !== null, 10))) return false;
                    seen = true;
                    continue;
                }
                if (++gone < GONE_TICKS && !ChatDialog.canContinue()) {
                    await Execution.delayTicks(1);
                    continue;
                }
                // Why: the page `queue_defeat_dagjr` opens brings the mother when it is answered; a step closes it, and the quest's stage has moved already, so she comes when Jossik is asked and the account has eaten.
                await DirectNavigator.walk(NOOK_MOUTH);
                await Execution.delayTicks(2);
                log(`the dagannoth junior is dead (${casts} casts from the nook)`);
                return true;
            }
            seen = true;
            gone = 0;
            if (!atCover(NOOK)) {
                if (!(await Traversal.walkResilient(NOOK, { radius: 0, attempts: 2, timeoutMs: 30_000, log }))) return await leaveForSupplies(log);
                await Execution.delayTicks(1);
                continue;
            }
            if (hitpoints() <= EAT_AT && bestFood()) {
                await eatOne();
            } else if (Game.tick() - lastCast >= CAST_TICKS && castFromCover(NOOK, target)) {
                const spell = juniorSpell();
                if (!spell) {
                    log('out of runes for the dagannoth junior');
                    return await leaveForSupplies(log);
                }
                if (await Game.castOnNpc(spell, target)) {
                    lastCast = Game.tick();
                    casts++;
                }
            }
            await Execution.delayTicks(1);
        }
        log('the dagannoth junior still stands');
        return await leaveForSupplies(log);
    } finally {
        Game.setAutoRetaliate(true);
    }
}

const swOf = (npc: Npc): Spot => bodyOrigin(npc.networkTile(), npc.size);

function look(npc: Npc, spell: string | null, tick: number): MotherLook {
    const at = here();
    return {
        tick,
        hp: hitpoints(),
        maxHp: Skills.level('hitpoints'),
        bites: Inventory.items().filter(item => !item.noted && isBossFood(item.name ?? '')).length,
        bite: foodHealAmount(bestFood()?.name ?? ''),
        castable: spell !== null,
        beside: at !== null && besideBody(at, swOf(npc), npc.size),
        sheltered: atCover(NOOK) || atCover(NOOK_MOUTH)
    };
}

async function walkBeside(npc: Npc): Promise<boolean> {
    const at = here();
    if (!at) return false;
    const { level } = at;
    const to = nearestBeside(at, swOf(npc), npc.size, (a, b) => Reachability.canStep({ ...a, level }, { ...b, level }));
    return to !== null && await DirectNavigator.walk({ ...to, level });
}

async function perform(act: MotherAct, npc: Npc, spell: string | null): Promise<boolean> {
    switch (act) {
        case 'eat': return eatOne();
        case 'cast': return spell !== null && Game.castOnNpc(spell, npc);
        case 'attack': return npc.interact('Attack');
        case 'approach': return walkBeside(npc);
        case 'rest': return DirectNavigator.walk(NOOK_MOUTH);
        case 'hold': {
            const at = here();
            return at !== null && DirectNavigator.walk(at);
        }
        default: return false;
    }
}

/** Kill the mother without Protect from Missiles, from beside her (`noPrayer.ts`). */
export async function fightMotherBeside(log: Log): Promise<boolean> {
    const turn = new MotherTurn();
    const count = { casts: 0, bites: 0, blows: 0, volleys: 0, lost: 0 };
    const tell = (how: string): void => log(`the Dagannoth mother ${how}: ${count.casts} casts, ${count.blows} blows and ${count.volleys} volleys seen, `
        + `${count.lost} hitpoints lost, ${count.bites} eaten, ${hitpoints()}/${Skills.level('hitpoints')} now`);
    let form = 0;
    let anim = -1;
    let hp = hitpoints();
    let seen = false;
    let gone = 0;
    let lastTick = -1;
    try {
        if (!(await readyFight(log))) return false;
        for (let i = 0; i < FIGHT_TICKS; i++) {
            if (motherDown()) {
                tell('is dead');
                return true;
            }
            const npc = mother();
            if (!npc) {
                if (!seen) {
                    if (!(await summonBoss(log)) || !(await Execution.delayUntilTicks(() => mother() !== null, 12))) return false;
                    seen = true;
                    hp = hitpoints();
                    continue;
                }
                if (++gone > 2 * GONE_TICKS) {
                    tell('is out of sight');
                    return false;
                }
                await Execution.delayTicks(1);
                continue;
            }
            seen = true;
            gone = 0;
            const tick = Game.tick();
            if (tick === lastTick) {
                await Execution.delayTicks(1);
                continue;
            }
            lastTick = tick;
            count.lost += Math.max(hp - hitpoints(), 0);
            hp = hitpoints();
            const element = FORM_ELEMENT[npc.id];
            const spell = element ? spellFor(element) : null;
            const now = look(npc, spell, tick);
            const serial = npc.snap.animSerial ?? 0;
            if (serial !== anim) {
                const volley = npc.snap.anim === VOLLEY_ANIM;
                if (anim >= 0 && (volley || npc.snap.anim === BLOW_ANIM)) {
                    turn.struck(tick, volley);
                    count[volley ? 'volleys' : 'blows']++;
                }
                anim = serial;
            }
            if (npc.id !== form) {
                form = npc.id;
                turn.changed(tick, now.sheltered);
            }
            const act = turn.next(now);
            if (act === 'leave') {
                tell('is left, the food is gone');
                return await leaveForSupplies(log);
            }
            if (act !== 'wait' && await perform(act, npc, spell)) {
                turn.did(act, now);
                if (act === 'cast') count.casts++;
                if (act === 'eat') count.bites++;
            }
            await Execution.delayTicks(1);
        }
        tell('still stands');
        return await leaveForSupplies(log);
    } finally {
        Game.setAutoRetaliate(true);
    }
}

export const killJunior = (log: Log): Promise<boolean> =>
    Skills.level('prayer') < MELEE_PRAYER_LEVEL ? fightJuniorFromNook(log) : fightJunior(log);

export const killMother = (log: Log): Promise<boolean> =>
    Skills.level('prayer') < MISSILES_PRAYER_LEVEL ? fightMotherBeside(log) : fightMother(log);

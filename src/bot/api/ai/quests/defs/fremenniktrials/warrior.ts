import { customStep, talkTo } from '../../engine/questSteps.js';
import { reader } from '../../../../../adapter/ClientAdapter.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game, PLAYER_FACE_BASE } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Npcs } from '../../../../npcs/Npcs.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Skills } from '../../../../skills/Skills.js';
import { Reach } from '../../../../walking/Reach.js';
import { hasFlag, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { questFoodNames } from '../../food.js';
import { FT_LOC, FT_TILE, THORVALD, inBattleground } from './areas.js';
import { peerBankStep } from './seer.js';
import { banked, heldCount, walkTo } from './supplies.js';
import { prayerUpkeep } from '../../prayer.js';

const KOSCHEI = 'Koschei the deathless';

// Why: `viking_honour_death` passes the trial on the blow that would have killed you.
// Why: Koschei's 4th form has 255 hitpoints and 255 defence against a strength of 5, so the fight ends in your death.

/** Thorvald's trial: fight Koschei bare-handed until he wins. */
export function warriorStep(snap: QuestSnapshot): QuestStep | null {
    if (hasFlag(snap.progress, 'warrior-done')) {
        return null;
    }
    if (!hasFlag(snap.progress, 'warrior-started')) {
        return talkTo(THORVALD(['Yes']));
    }
    const fight = battlegroundStep(snap);
    if (fight) {
        return fight;
    }
    // Why: the ladder refuses anyone carrying armour, a weapon, runes, logs, arrows or a clue, and Peer's spell is the nearest bank.
    // Why: `can_enter_thorvald_trial` lets food down, so only what is not food goes to Peer.
    const foods = thorvaldFoodNames();
    if (snap.worn.size > 0 || [...snap.inv.keys()].some(name => !foods.some(food => food.toLowerCase() === name))) {
        return peerBankStep(snap);
    }
    const held = foods.reduce((total, name) => total + heldCount(snap, name), 0);
    const draw = thorvaldFoodDraw(held, snap.freeSlots ?? (28 - held), foods.map(name => ({ name, count: banked(snap, name) })));
    if (draw.length > 0) {
        return { kind: 'withdraw', items: draw, bank: FT_TILE.SEERS_BANK };
    }
    return customStep("climb down to Thorvald's battleground", enterBattleground);
}

/** The fight, whatever the journal says, once the account is down in the battleground. */
export function battlegroundStep(snap: QuestSnapshot): QuestStep | null {
    return inBattleground(snap.tile) ? customStep('fight Koschei to the death', fightKoschei) : null;
}

/** Best first; the configured quest food leads. */
function thorvaldFoodNames(): string[] {
    return questFoodNames(['Shark', 'Swordfish', 'Lobster', 'Tuna', 'Salmon', 'Trout']);
}

/** Below this many bites the trial goes back to the bank before the climb, when the bank has food. */
export const THORVALD_FOOD_FLOOR = 10;

// Why: Protect from Melee alone carries the first 3 forms only while prayer lasts, and the content drains it all at the 4th form's change.

/**
 * What to withdraw for Thorvald's battleground: under the floor, fill every free slot with the best food the bank holds.
 * Empty when the pack is fed or the bank has nothing to add, so a thin bank never loops the trial through the bank.
 */
export function thorvaldFoodDraw(
    held: number,
    freeSlots: number,
    bank: readonly { name: string; count: number }[]
): { name: string; qty: number }[] {
    if (held >= THORVALD_FOOD_FLOOR) {
        return [];
    }
    const draw: { name: string; qty: number }[] = [];
    let room = freeSlots;
    for (const food of bank) {
        if (room <= 0) {
            break;
        }
        const qty = Math.min(room, food.count);
        if (qty > 0) {
            draw.push({ name: food.name, qty });
            room -= qty;
        }
    }
    return draw;
}

// Why: the honourable death drops you on Thorvald's loft, which the walker has no baked edge off, so every route out reads unreachable until this ladder is climbed.

/** Where `viking_honour_death` teleports the character, and the only exit that means the trial passed. */
function onLoft(here: { x: number; z: number; level: number } | null | undefined): boolean {
    return !!here && here.level === 1 && FT_TILE.WARRIOR_LOFT.distanceTo(here) <= 6;
}

/** The climb down from the loft, whatever the quest is doing next. */
export function leaveLoftStep(snap: QuestSnapshot): QuestStep | null {
    if (!onLoft(snap.tile)) {
        return null;
    }
    return customStep('climb down from the loft', leaveLoft);
}

async function enterBattleground(log: (m: string) => void): Promise<boolean> {
    const status = await Reach.locOp({
        name: 'Ladder',
        op: 'Climb-down',
        near: FT_TILE.WARRIOR_LADDER,
        id: FT_LOC.WARRIOR_LADDER,
        expect: () => inBattleground(Game.tile()),
        expectMs: 15_000,
        log
    });
    return status === 'done';
}

/** Koschei's forms by npc type (`viking_enemy1..4`): hitpoints, and the hardest hit `npc_melee_maxhit` gives his strength. */
export const KOSCHEI_FORMS: ReadonlyMap<number, { form: number; hitpoints: number; maxHit: number }> = new Map([
    [1290, { form: 1, hitpoints: 30, maxHit: 3 }],
    [1291, { form: 2, hitpoints: 50, maxHit: 5 }],
    [1292, { form: 3, hitpoints: 70, maxHit: 7 }],
    [1293, { form: 4, hitpoints: 255, maxHit: 1 }]
]);

/** One Koschei in view: its npc index and what it faces. */
export interface KoscheiSeen {
    index: number;
    faceEntity: number;
}

// Why: each Koschei is spawned for one player (`%npc_aggressive_player`) and `[opnpc2,viking_enemy1..4]` refuses anyone else with "That is not your opponent!".
// Why: with 2 accounts in the arena the nearest Koschei was often the other's, and the swings went nowhere for minutes while the account's own beat on it.

/**
 * The account's own Koschei among those in view: the one already known as its own, else the one facing the account or that it faces,
 * else the only one facing no other player. Never one an attack was refused on. Null to wait: 2 that face nobody could be either.
 */
export function pickOwnKoschei(
    seen: readonly KoscheiSeen[],
    selfSlot: number,
    selfFace: number,
    own: number,
    refused: ReadonlySet<number>
): number | null {
    if (own >= 0 && seen.some(k => k.index === own)) {
        return own;
    }
    const open = seen.filter(k => !refused.has(k.index));
    const facing = open.find(k => (selfSlot >= 0 && k.faceEntity === PLAYER_FACE_BASE + selfSlot)
        || (selfFace >= 0 && selfFace < PLAYER_FACE_BASE && k.index === selfFace));
    if (facing) {
        return facing.index;
    }
    const free = open.filter(k => k.faceEntity < PLAYER_FACE_BASE);
    return free.length === 1 ? free[0]!.index : null;
}

// Why: `npc_changetype` keeps the npc index through the forms, and the client keeps the bar the old form's killing hit drew (0 of 30) until a hit lands on the new one, which `npc_statheal` has healed to full.

/** Koschei's hitpoints left from his health bar; a bar whose total is not this form's own hitpoints is an older form's, so he is read at full. */
export function koscheiHpLeft(npcId: number, health: number, total: number): number | null {
    const form = KOSCHEI_FORMS.get(npcId);
    if (!form) {
        return null;
    }
    if (total !== form.hitpoints) {
        return form.hitpoints;
    }
    return Math.max(health, 0);
}

export interface KoscheiTurn {
    form: number;
    maxHit: number;
    hp: number;
    maxHp: number;
    food: number;
    protectedNow: boolean;
}

// Why: the 4th form hits at most 1, and its hit landing on exactly 0 is the honour death that passes the trial, so a bite or a retreat there only delays the pass.
// Why: the first 3 forms kill outright (an ordinary death in Lumbridge), so with no food and no prayer the ladder up is the way out of a lost fight.

/** Fight on, eat, or leave by the ladder up, given the form and the account's state. */
export function koscheiTurn(s: KoscheiTurn): 'fight' | 'eat' | 'leave' {
    if (s.form >= 4) {
        return 'fight';
    }
    const danger = s.hp <= 2 * s.maxHit;
    if (s.food > 0 && s.hp < s.maxHp && (danger || s.hp * 2 <= s.maxHp)) {
        return 'eat';
    }
    if (danger && s.food === 0 && !s.protectedNow) {
        return 'leave';
    }
    return 'fight';
}

/** Ticks of swinging before the fight is declared stuck; the 4 forms hold 30, 50, 70 and 255 hitpoints. */
const FIGHT_GUARD = 3000;
const PROTECT_MELEE = 'protect from melee';
export const PROTECT_MELEE_LEVEL = 43;
const NOT_YOURS = /that is not your opponent/i;
const UNDER_ATTACK = /already under attack/i;

// Why: `player_in_combat_check` refuses "I'm already under attack!" while the old form's uid is the player's `%aggressive_npc`, for up to 8 ticks after its last hit.
const REFUSED_RETRY_TICKS = 8;

// Why: only the 4th form is wired to `viking_honour_death`; the first 3 kill an unarmed character outright, even at 70 stats.
// Why: Protect from Melee carries those 3 without costing the trial; `playerhit_n_melee_viking` zeroes damage while it holds, and the lethal blow lands once prayer drains on the 4th form.
// Why: the shared `fight` helper spends every damaged tick calling `Sustain` for food, and stops swinging while it does; this loop eats itself, and never against the 4th form.
// Why: each form change runs `p_stopaction` and opens Koschei's chat, so the attack is clicked again on the new form.

/** Beat Koschei's first 3 forms under prayer, then let the 4th win. */
async function fightKoschei(log: (m: string) => void): Promise<boolean> {
    log('unarmed against Koschei — three forms to beat, then the fourth passes the trial by killing you');
    const canPray = Skills.level('prayer') >= PROTECT_MELEE_LEVEL;
    if (!canPray) {
        log(`prayer below ${PROTECT_MELEE_LEVEL} — the first three forms will land every hit`);
    }
    Game.setAutoRetaliate(true);
    const foods = new Set(thorvaldFoodNames().map(name => name.toLowerCase()));
    const refused = new Set<number>();
    let own = -1;
    let attacking: { index: number; id: number } | null = null;
    let attackMark = GameMessages.mark();
    let retryAt = 0;
    let reported = -1;
    for (let i = 0; i < FIGHT_GUARD; i++) {
        if (!inBattleground(Game.tile())) {
            if (onLoft(Game.tile())) {
                log('Koschei landed the last blow — the trial is passed');
                return true;
            }
            // Why: `combat_viking_damage_player` only calls `viking_honour_death` when the roll lands on the last remaining hitpoint, and an overkill is an ordinary death in Lumbridge.
            log('Koschei overshot the killing blow — that was a real death, walking back for another round');
            return false;
        }
        if (EventSignal.pending()) {
            log('yielding to a random event');
            return false;
        }
        if (canPray && Prayer.points() > 0 && !Prayer.active(PROTECT_MELEE)) {
            await Prayer.set(PROTECT_MELEE, true);
            continue;
        }
        if (attacking && GameMessages.sawSince(attackMark, NOT_YOURS)) {
            log(`Koschei npc ${attacking.index} is another player's ("That is not your opponent!")`);
            refused.add(attacking.index);
            own = -1;
            attacking = null;
        } else if (attacking && GameMessages.sawSince(attackMark, UNDER_ATTACK)) {
            log(`the attack was refused ("I'm already under attack!") — trying again in ${REFUSED_RETRY_TICKS} ticks`);
            retryAt = Game.tick() + REFUSED_RETRY_TICKS;
            attacking = null;
        }
        attackMark = GameMessages.mark();
        const near = Npcs.query().name(KOSCHEI).within(20).results();
        const pick = pickOwnKoschei(
            near.map(n => ({ index: n.index, faceEntity: n.snap.faceEntity })),
            reader.selfSlot(),
            reader.selfFaceEntity(),
            own,
            refused
        );
        const target = near.find(n => n.index === pick);
        if (!target) {
            await Execution.delayTicks(2);
            continue;
        }
        if (own !== target.index) {
            own = target.index;
            log(`Koschei npc ${own} is this account's own (${near.length} in view)`);
        }
        const form = KOSCHEI_FORMS.get(target.id) ?? { form: 1, hitpoints: 70, maxHit: 7 };
        const now = Game.tick();
        if (now - reported >= 40) {
            reported = now;
            const left = koscheiHpLeft(target.id, target.health, target.snap.totalHealth) ?? '?';
            log(`${KOSCHEI} form ${form.form}: ${left}/${form.hitpoints} left; hp=${Skills.effective('hitpoints')}/${Skills.level('hitpoints')} prayer=${Prayer.points()}`);
        }
        const food = Inventory.items().filter(item => foods.has((item.name ?? '').toLowerCase()));
        const turn = koscheiTurn({
            form: form.form,
            maxHit: form.maxHit,
            hp: Skills.effective('hitpoints'),
            maxHp: Skills.level('hitpoints'),
            food: food.length,
            protectedNow: Prayer.active(PROTECT_MELEE)
        });
        if (turn === 'eat') {
            const before = Skills.effective('hitpoints');
            if (await food[0]!.interact('Eat')) {
                await Execution.delayUntil(() => Skills.effective('hitpoints') > before, 3000);
            }
            attacking = null;
            continue;
        }
        if (turn === 'leave') {
            log(`Koschei form ${form.form} is winning (hp ${Skills.effective('hitpoints')}, no food, no prayer) — leaving by the ladder up`);
            await climbOut(log);
            return false;
        }
        const changed = !attacking || attacking.index !== target.index || attacking.id !== target.id;
        if ((changed || !Game.inCombat()) && now >= retryAt) {
            if (attacking && attacking.index === target.index && attacking.id !== target.id) {
                log(`Koschei changed to form ${form.form} — attacking again`);
            }
            if (await target.interact('Attack')) {
                attacking = { index: target.index, id: target.id };
            }
        } else {
            await prayerUpkeep();
        }
        await Execution.delayTicks(1);
    }
    log(`gave up on Koschei after ${FIGHT_GUARD} ticks`);
    return false;
}

// Why: no walker edge leaves the battleground, so a lost fight goes up its own ladder, which also deletes the account's Koschei.

/** Leave the battleground by its ladder up, auto-retaliate off so a hit cannot turn the account back to him. */
async function climbOut(log: (m: string) => void): Promise<boolean> {
    Game.setAutoRetaliate(false);
    const status = await Reach.locOp({
        name: 'Ladder',
        op: 'Climb-up',
        near: FT_TILE.WARRIOR_LADDER_UP,
        id: FT_LOC.WARRIOR_LADDER_UP,
        expect: () => !inBattleground(Game.tile()),
        expectMs: 15_000,
        log
    });
    if (status !== 'done') {
        log("the battleground's ladder up did not take the account out");
    }
    return status === 'done';
}

async function leaveLoft(log: (m: string) => void): Promise<boolean> {
    if (!(await walkTo(FT_TILE.WARRIOR_LOFT_LADDER, 1, log))) {
        return false;
    }
    const status = await Reach.locOp({
        name: 'Ladder',
        op: 'Climb-down',
        near: FT_TILE.WARRIOR_LOFT_LADDER,
        id: FT_LOC.WARRIOR_LADDER_DOWN,
        expect: () => Game.tile()?.level === 0,
        expectMs: 15_000,
        log
    });
    return status === 'done';
}

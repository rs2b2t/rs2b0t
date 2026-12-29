import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { castsAvailable } from '../../../../combat/CombatStyleLogic.js';
import { foodHealAmount } from '../../../../combat/food.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory, type InvItem } from '../../../../inventory/Inventory.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { customStep, waitStep } from '../../engine/questSteps.js';
import { bankedId } from '../../engine/snapshotItems.js';
import type { QuestSnapshot, QuestStep } from '../../engine/types.js';
import { foodPoolHeal } from '../../fight/model.js';
import { QUEST_FOOD_ITEMS, QUEST_RATIONS } from '../../food.js';
import { prepareStrikes, STRIKE_RUNES } from '../../strike.js';
import { readyStrikes } from '../../strikeCombat.js';
import { MY_NPC_ID, MY_TILE, placeOf } from './areas.js';
import { houndAtQuestEnd, type MyEnv } from './hound.js';
import { MY_KEEP_IDS, MY_TOOLS } from './supplies.js';

// Why: the hound has 55 hitpoints, no magic defence and only melee, and it does not follow through the tunnel, so a caster rests in the caves between rounds.

const SPELL = 'Fire Strike';
export const CAST_MAGIC = 13;
/** Two of the hound's hits of 12 and as much again to fight with. */
export const CAST_HITPOINTS = 35;
/** Fire Strikes the hound is met with; about 15 kill it. */
export const CASTS_LEAST = 24;
/** Healing the hound is met with. */
export const CAST_HEAL = 120;
/** Hitpoints at which the account goes out to eat: the hit that takes it there leaves 9 at the worst. */
export const LEAVE_AT = 20;

const HOUND_HIT = 12;
const CAST_TICKS = 5;
const FIGHT_MS = 540_000;
const RISE_MS = 5000;
const GONE_MS = 4000;
const NOT_OURS = /it's not after you|someone else is fighting that/i;
const CAST_WEAR = /staff|amulet|cape|leather gloves|leather boots|robe|wizard/i;

const hp = (): number => Skills.effective('hitpoints');

/** True when the hound is to be cast at: the weapon would lose to it and the account has the levels to cast. */
export function castsAtHound(snap: QuestSnapshot, env: MyEnv): boolean {
    return (snap.magic ?? 1) >= CAST_MAGIC && (snap.hitpoints ?? 0) >= CAST_HITPOINTS && !houndAtQuestEnd(snap, env).ok;
}

const castsHeld = (snap: QuestSnapshot): number => castsAvailable(SPELL, [...snap.worn], rune => snap.inv.get(rune.toLowerCase()) ?? 0);

function castsNow(): number {
    return castsAvailable(SPELL, Equipment.items().flatMap(item => item.name ? [item.name] : []), rune => Inventory.count(rune));
}

/** What a caster still owes before the hound: its metal off, the runes, the food. */
export function castPrep(snap: QuestSnapshot): QuestStep | null {
    // Why: metal armour takes most of a low Magic level's accuracy, and by the hideout the weapons and the food leave no slots to take it off into.
    if ([...snap.worn].some(name => !CAST_WEAR.test(name))) {
        return (snap.freeSlots ?? 28) < snap.worn.size
            ? castRoom(snap.worn.size)
            : customStep('take off what Fire Strike misses in', async log => {
                await readyStrikes(log);
                return !Equipment.items().some(item => item.name && !CAST_WEAR.test(item.name));
            });
    }
    if (castsHeld(snap) < CASTS_LEAST) return prepareStrikes(snap, [...MY_TOOLS, ...QUEST_RATIONS]);
    return castFood(snap);
}

const castRoom = (slots: number): QuestStep => ({
    kind: 'deposit', keep: [...MY_TOOLS, ...STRIKE_RUNES], keepIds: MY_KEEP_IDS, room: slots, reason: 'room for the hound\'s runes and food'
});

function castFood(snap: QuestSnapshot): QuestStep | null {
    let short = CAST_HEAL - foodPoolHeal(snap.inv, QUEST_RATIONS);
    if (short <= 0) return null;
    if (!snap.bankKnown) return { kind: 'scanBank' };
    const items: { name: string; id: number; qty: number }[] = [];
    for (const food of QUEST_FOOD_ITEMS) {
        const heal = foodPoolHeal(new Map([[food.name.toLowerCase(), 1]]), QUEST_RATIONS);
        const qty = Math.min(Math.ceil(short / Math.max(heal, 1)), bankedId(snap, food.id));
        if (qty <= 0) continue;
        items.push({ ...food, qty });
        short -= qty * heal;
        if (short <= 0) break;
    }
    if (short > 0) return waitStep(`need food for ${CAST_HEAL} hitpoints to cast at the Skeleton Hellhound`);
    const slots = items.reduce((sum, item) => sum + item.qty, 0);
    return (snap.freeSlots ?? 28) < slots ? castRoom(slots) : { kind: 'withdraw', items };
}

/** The caster's last look before the hound is brought on. */
export async function readyToCast(log: (m: string) => void): Promise<boolean> {
    if (!(await readyStrikes(log))) return false;
    if (castsNow() < CASTS_LEAST) {
        log(`not bringing the hound on: the runes pay for ${castsNow()} of ${CASTS_LEAST} casts`);
        return false;
    }
    return true;
}

/** The piece that heals most without waste, else the smallest one. */
export function pickBite<T extends { name: string | null }>(items: readonly T[], missing: number): T | null {
    const food = items.filter(item => item.name && QUEST_RATIONS.some(name => name.toLowerCase() === item.name!.toLowerCase()))
        .sort((a, b) => foodHealAmount(b.name!) - foodHealAmount(a.name!));
    return food.find(item => foodHealAmount(item.name!) <= missing) ?? food[food.length - 1] ?? null;
}

/** Eat in the caves until the bar is full; false when the food is gone and the account can't take another round. */
async function rest(log: (m: string) => void): Promise<boolean> {
    const max = Skills.level('hitpoints');
    while (hp() < max - 3) {
        if (EventSignal.pending()) return false;
        const bite: InvItem | null = pickBite(Inventory.items(), max - hp());
        if (!bite) break;
        const before = hp();
        if (!(await bite.interact('Eat'))) return false;
        await Execution.delayUntilTicks(() => hp() > before, 5);
    }
    if (hp() > LEAVE_AT + HOUND_HIT) return true;
    log('no food to go back to the hound on');
    return false;
}

export interface Doorway {
    leave(log: (m: string) => void): Promise<boolean>;
    enter(log: (m: string) => void): Promise<boolean>;
}

type Stay = 'out' | 'won' | 'lost';

/** One stay in the room: casts from beside the tunnel until the hound is dead or the account has to go out. */
async function stay(door: Doorway, run: { struck: boolean; until: number }, log: (m: string) => void): Promise<Stay> {
    const others = new Set<number>();
    const own = (): Npc | null => Npcs.query().where(n => n.id === MY_NPC_ID.HELLHOUND && !others.has(n.index)).within(15).nearest();
    const leave = async (then: Stay): Promise<Stay> => (await door.leave(log)) ? then : 'lost';
    let seen = false;
    let walks = 0;
    let nextCast = 0;
    let since = performance.now();
    while (performance.now() < run.until) {
        const at = placeOf(Game.tile());
        if (at !== 'room') return at === 'cave' ? 'out' : 'lost';
        if (EventSignal.pending() || castsNow() < 1) return leave('lost');
        const hound = own();
        if (!hound) {
            if (seen) {
                if (await Execution.delayUntil(() => own() !== null, GONE_MS)) continue;
                return 'won';
            }
            if (performance.now() - since < RISE_MS) {
                await Execution.delayTicks(1);
                continue;
            }
            // Why: a hound struck on the last stay that does not rise again died of the cast in flight as the account left.
            return run.struck ? 'won' : leave('out');
        }
        seen = true;
        if (hp() <= LEAVE_AT) return leave('out');
        const here = Game.tile();
        // Why: the cutscene ends seven tiles up the room, and the tunnel has to be one click away when the hits come.
        if (here && !MY_TILE.ROOM_LANDING.equals(here) && walks < 4) {
            walks++;
            await Traversal.walkResilient(MY_TILE.ROOM_LANDING, { radius: 0, attempts: 1, timeoutMs: 8000, log });
            continue;
        }
        if (Game.tick() < nextCast) {
            await Execution.delayTicks(1);
            continue;
        }
        const mark = GameMessages.mark();
        const xp = Skills.xp('magic');
        await Game.castOnNpc(SPELL, hound);
        await Execution.delayUntilTicks(() => Skills.xp('magic') > xp || hp() <= LEAVE_AT || GameMessages.sawSince(mark, NOT_OURS), 3);
        if (Skills.xp('magic') > xp) {
            run.struck = true;
            nextCast = Game.tick() + CAST_TICKS - 1;
        } else if (GameMessages.sawSince(mark, NOT_OURS)) {
            // Why: every player's hound stands in the one room, and the nearest may be somebody else's.
            others.add(hound.index);
            seen = false;
            since = performance.now();
        }
    }
    return leave('lost');
}

// Why: eating and hitting back both cancel the walk to the tunnel, so inside the room the account does neither.
/** The hound by Fire Strike from beside the tunnel, out through it to eat and back to the same wounded hound. */
export async function houndFromDoor(door: Doorway, log: (m: string) => void): Promise<boolean> {
    const run = { struck: false, until: performance.now() + FIGHT_MS };
    const upkeep = Sustain.hook;
    Sustain.set(null);
    Game.setAutoRetaliate(false);
    try {
        while (performance.now() < run.until) {
            const end = await stay(door, run, log);
            if (end !== 'out') {
                log(end === 'won' ? 'the hound is down' : 'left the hound');
                return end === 'won';
            }
            log(`out of the hideout to eat at ${hp()} hitpoints`);
            if (!(await rest(log)) || !(await door.enter(log))) return false;
        }
        return false;
    } finally {
        if (Sustain.hook === null) Sustain.set(upkeep);
        Game.setAutoRetaliate(true);
    }
}

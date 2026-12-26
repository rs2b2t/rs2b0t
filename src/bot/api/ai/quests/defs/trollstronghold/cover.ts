import Tile from '../../../../../geometry/Tile.js';
import { NPC_COMBAT_DB } from '../../../../../data/npccombatdb.js';
import { GameMessages } from '../../../../chatbox/gameMessages.js';
import { gapTo } from '../../../../combat/hunting/logic.js';
import { Equipment } from '../../../../equipment/Equipment.js';
import { EventSignal } from '../../../../execution/EventSignal.js';
import { Execution } from '../../../../execution/Execution.js';
import { Game } from '../../../../game/Game.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { Locs, type Loc } from '../../../../locs/Locs.js';
import { Npcs, type Npc } from '../../../../npcs/Npcs.js';
import { Prayer } from '../../../../prayer/Prayer.js';
import { Skills } from '../../../../skills/Skills.js';
import { Sustain } from '../../../../sustain/Sustain.js';
import { ChatDialog } from '../../../../ui/dialogue/ChatDialog.js';
import { customStep } from '../../engine/questSteps.js';
import { hasName as held } from '../../engine/snapshotItems.js';
import { hasFlag, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { QuestPrayerState } from '../../prayer.js';
import { strikeAgainst, strikeSpell, strikeStaff, type StrikeFoe } from '../../strike.js';
import { atCover, castFromCover, castStrike, lureStrike, readyStrikes, runToCover, strikeHindrances, takeStrikeCover } from '../../strikeCombat.js';
import { ITEM } from './areas.js';
import { drainDialogue, PROTECT } from './combat.js';
import { TROLL_FLAG, TROLL_STAGE } from './journal.js';

/** A tile a troll is Struck from and cannot reach, with what it takes to bring him before it. */
export interface TrollCover {
    what: string;
    /** The one troll this cover holds, by each id he goes by. */
    ids: readonly number[];
    foe: StrikeFoe;
    cover: Tile;
    /** Tiles that see him where he starts, best first; one Strike from here and he follows to the cover. */
    lures: readonly Tile[];
    /** How near he may be to a lure; `LURE_GAP` unless the lures hold him as the cover does. */
    lureGap?: number;
    /** The door the lure and the cover share. */
    door?: Tile;
    /** Beside him while he sleeps, on the side the cover is on. */
    pocket?: Tile;
}

function foe(id: number, spared = 0): StrikeFoe {
    const { hitpoints, magic, magicDefence } = NPC_COMBAT_DB[id]!;
    return { hitpoints: hitpoints - spared, magic, magicDefence };
}

/** `defeat_dad` runs below 20 hitpoints, so the last 19 are never dealt. */
const DAD_SPARED = 19;

export const DAD_COVER: TrollCover = {
    what: 'Dad',
    ids: [1125],
    foe: foe(1125, DAD_SPARED),
    cover: new Tile(2897, 3617, 0),
    // Why: 2903 leaves a tile of range to spare for both of his starts, the map's and the Arena Exit's; the row leads straight back to the cover.
    lures: [2903, 2902, 2904, 2905, 2906].map(x => new Tile(x, 3617, 0))
};

// Why: only 1116 is held here; 1115 reaches a player on this tile from part of his ground, and 1117 has another room.
// Why: the cave wall hides 1116 from the cover until he has walked up to it, and its diagonal pieces stop a spell as well as a step.
export const GENERAL_COVER: TrollCover = {
    what: 'Troll General',
    ids: [1116],
    foe: foe(1116),
    cover: new Tile(2826, 10078, 2),
    lures: [new Tile(2825, 10079, 2), new Tile(2824, 10079, 2)],
    lureGap: 2
};

/** The guards by name, each fought from the empty cell nearest him; the ids are asleep and awake. */
export const GUARD_COVER: Readonly<Record<string, TrollCover>> = {
    Twig: {
        what: 'Twig',
        ids: [1128, 1126],
        foe: foe(1128),
        cover: new Tile(2830, 10074, 0),
        lures: [new Tile(2833, 10074, 0), new Tile(2833, 10073, 0)],
        door: new Tile(2831, 10074, 0),
        pocket: new Tile(2833, 10078, 0)
    },
    Berry: {
        what: 'Berry',
        ids: [1129, 1127],
        foe: foe(1129),
        cover: new Tile(2830, 10090, 0),
        lures: [new Tile(2832, 10090, 0), new Tile(2833, 10090, 0)],
        door: new Tile(2831, 10090, 0),
        pocket: new Tile(2833, 10085, 0)
    }
};

/** The trolls still to fight at this stage, in the order the quest meets them. */
export function coverFoes(snap: QuestSnapshot): StrikeFoe[] {
    const stage = snap.progress?.stage ?? snap.stage ?? TROLL_STAGE.NOT_STARTED;
    if (stage >= TROLL_STAGE.FREED_GODRIC) return [];
    return [
        ...(stage < TROLL_STAGE.DEFEATED_DAD ? [DAD_COVER] : []),
        ...(stage < TROLL_STAGE.ENTERED_PRISON && !held(snap, ITEM.PRISON_KEY) ? [GENERAL_COVER] : []),
        ...(hasFlag(snap.progress, TROLL_FLAG.FREED_EADGAR) ? [] : [GUARD_COVER.Berry!]),
        GUARD_COVER.Twig!
    ].map(cover => cover.foe);
}

// Why: the Arena Exit adds a second Dad beside one who takes no spell, and the old one stays first in the list.
// Why: that refusal can lapse, and the Exit then sets the same Dad on the player, so one who is after the player counts whatever he said before.

/** The troll this cover holds, alive and not in another player's fight: the one after the player, else one not known to refuse spells. */
export function pickTroll(at: TrollCover, npcs: readonly Npc[], refusers: ReadonlySet<number> = new Set()): Npc | null {
    const held = npcs.filter(npc => at.ids.includes(npc.id) && !npc.targetsAnotherPlayer()
        && !(npc.health === 0 && npc.snap.totalHealth > 0));
    const mine = held.filter(npc => npc.targetsMe());
    const willing = (npc: Npc): boolean => !refusers.has(npc.index);
    return mine.find(willing) ?? mine[0] ?? held.find(willing) ?? null;
}

/** Nearer than this he is on the player before the run back is over. */
const LURE_GAP = 5;

/** The first lure tile that sees him with room to turn back; null while there is none. */
export function lureStand(at: TrollCover, target: Npc): Tile | null {
    const room = at.lureGap ?? LURE_GAP;
    return at.lures.find(tile => castFromCover(tile, target) && gapTo(tile, target.networkTile(), target.size) >= room) ?? null;
}

const names = (items: readonly { name: string | null }[]): string[] => items.flatMap(item => item.name ? [item.name] : []);

function carriedStaff(): string | null {
    return strikeStaff(Skills.effective('magic'), Skills.level('attack'), rune => Inventory.count(rune),
        names([...Inventory.items(), ...Equipment.items()]));
}

/** True when the carried runes finish this troll and the pack has room for what comes off to cast. */
export function canStrike(at: TrollCover): boolean {
    const staff = carriedStaff();
    return strikeAgainst(at.foe, Skills.effective('magic'), rune => Inventory.count(rune), staff ? [staff] : []) !== null
        && Inventory.free() >= strikeHindrances().length;
}

const undressed = new Set<string>();
let style: number | null = null;

async function undress(log: (m: string) => void): Promise<boolean> {
    if (undressed.size === 0) style = Game.combatMode();
    for (const name of strikeHindrances()) undressed.add(name);
    const staff = carriedStaff();
    if (staff && !(await Equipment.equip(staff))) log(`cannot wield ${staff}, casting on loose runes`);
    return readyStrikes(log);
}

/** Put back on what came off to cast. A random event stops it, and the rest stays on the list. */
export async function redress(log: (m: string) => void): Promise<void> {
    for (const name of undressed) {
        if (EventSignal.pending()) return;
        if (!(await Equipment.equip(name))) {
            if (EventSignal.pending()) return;
            log(`could not put ${name} back on`);
        }
        undressed.delete(name);
    }
    // Why: casting leaves a style that is defensive on a staff, and the weapon that is back may have been fought with in it.
    if (style !== null && Game.combatMode() !== style) Game.setCombatMode(style);
    style = null;
}

// Why: a random event ends a fight with the staff in hand and the armour in the pack, and the runes left may be too few for another one from cover.
// Why: a weapon no loadout names is banked with the rest of the pack, and the quest then stops for want of one.

/** The step that puts back on what a random event left off; null when nothing is. */
export function redressStep(snap: QuestSnapshot): QuestStep | null {
    const off = [...undressed].filter(name => held(snap, name));
    if (off.length === 0) return null;
    return customStep(`put ${off.join(', ')} back on`, async log => {
        await redress(log);
        return undressed.size === 0;
    });
}

// Why: the run to a cover is a click in the scene, which stops at a door another player has shut.

/** Open the cover's door if it is shut. False when it stays shut. */
export async function openCover(at: TrollCover, log: (m: string) => void): Promise<boolean> {
    const { door } = at;
    if (!door) return true;
    const shut = (): Loc | null =>
        Locs.query().name('Cell Door').action('Open').where(loc => door.distanceTo(loc.tile()) <= 1).nearest();
    const cell = shut();
    if (!cell) return true;
    log(`${at.what}: opening the cell to fight from`);
    return await cell.interact('Open') && Execution.delayUntilTicks(() => shut() === null, 30);
}

/** `melee` is a cover that does not hold or runes that do not last; `yield` hands the step back to be decided again. */
export type CoverResult = 'won' | 'melee' | 'yield';

export interface CoverPlan {
    at: TrollCover;
    /** True once this fight is over, a dropped key or a forfeit. */
    won: () => boolean;
    /** Ticks before the step is handed back. */
    guard: number;
    /** Options to take when a dialogue opens mid-fight. */
    dialogue?: readonly string[];
    onDialogue?: (chosen: string) => void;
    /** Brings back a troll who is gone or no longer answers a cast. False gives the cover up. */
    revive?: () => Promise<boolean>;
}

/** Ticks a lured troll gets to walk into sight before he is lured again. */
const FOLLOW_TICKS = 20;
/** Ticks a troll may keep out of sight of the cover, dead or alive: longer than his respawn. */
const HIDDEN_TICKS = 150;
const MISSING_TICKS = 5;
const MAX_LURES = 6;
const MAX_MISSES = 8;
/** Blows taken on the cover before it counts as no cover. */
const MAX_BLOWS = 2;
/** The magic script's words and the melee script's, for a Dad who has reset or is another player's. */
const REFUSED = /someone else is (?:already )?fighting that/i;

async function castAll(plan: CoverPlan, log: (m: string) => void): Promise<CoverResult> {
    const { at } = plan;
    const refusers = new Set<number>();
    /** The troll last picked, so the one a refusal is about. */
    let aimed = -1;
    const find = (): Npc | null => {
        const npc = pickTroll(at, Npcs.all(), refusers);
        aimed = npc?.index ?? aimed;
        return npc;
    };
    const giveUp = (why: string): CoverResult => {
        log(`${at.what}: ${why}, fighting on under Protect from Melee`);
        return 'melee';
    };
    const started = Game.tick();
    let mark = GameMessages.mark();
    let health = Skills.effective('hitpoints');
    let lastTick = -1;
    let reported = -1;
    let casts = 0;
    let misses = 0;
    let blows = 0;
    let lures = 0;
    let hidden = 0;
    let missing = 0;
    let lureAt = 0;
    while (Game.tick() - started < plan.guard) {
        if (plan.won()) {
            log(`${at.what}: done (${casts} Strikes from cover)`);
            return 'won';
        }
        if (EventSignal.pending()) {
            log(`${at.what}: yielding to a random event`);
            return 'yield';
        }
        const now = Game.tick();
        if (now === lastTick) {
            await Execution.delayTicks(1);
            continue;
        }
        lastTick = now;

        if (plan.dialogue && (ChatDialog.isOpen() || ChatDialog.canContinue())) {
            await drainDialogue(plan.dialogue, plan.onDialogue, log);
            continue;
        }
        const hp = Skills.effective('hitpoints');
        if (hp < health && atCover(at.cover) && ++blows > MAX_BLOWS) return giveUp('struck on the cover');
        health = hp;
        const foodBefore = Inventory.items().length;
        await Sustain.run();
        if (Inventory.items().length < foodBefore) {
            await Execution.delayTicks(1);
            continue;
        }
        if (!atCover(at.cover)) {
            if (!(await runToCover(at.cover)) && ++misses > MAX_MISSES) return giveUp('cannot get back to the cover');
            health = Skills.effective('hitpoints');
            continue;
        }

        // Why: only a troll who can be brought back is passed over; there is one of each of the others, and he answers again once the other fight is over.
        const refused = plan.revive !== undefined && GameMessages.sawSince(mark, REFUSED);
        if (refused) {
            refusers.add(aimed);
            mark = GameMessages.mark();
        }
        const target = find();
        missing = target ? 0 : missing + 1;
        if (plan.revive && ((refused && !target?.targetsMe()) || missing >= MISSING_TICKS)) {
            if (++lures > MAX_LURES || !(await plan.revive())) return giveUp('will not come back');
            await runToCover(at.cover);
            mark = GameMessages.mark();
            missing = 0;
            health = Skills.effective('hitpoints');
            lureAt = Game.tick() + FOLLOW_TICKS;
            continue;
        }
        if (!target) {
            if (++hidden > HIDDEN_TICKS) return giveUp('stays away');
            await Execution.delayTicks(1);
            continue;
        }
        if (now - reported >= 40) {
            reported = now;
            log(`${at.what}: hp=${hp}/${Skills.level('hitpoints')} casts=${casts} at (${target.tile().x},${target.tile().z})`);
        }
        if (castFromCover(at.cover, target)) {
            hidden = 0;
            if (!strikeSpell(Skills.effective('magic'), rune => Inventory.count(rune), names(Equipment.items()))) {
                return giveUp('out of Strike runes');
            }
            if (await castStrike(at.cover, target, log)) {
                casts++;
                misses = 0;
            } else if (++misses > MAX_MISSES) {
                return giveUp('no cast lands from cover');
            }
            continue;
        }

        // Why: a troll already after the player walks to the cover by himself, and stepping out would meet him on the way without armour.
        const stand = now >= lureAt && !target.targetsMe() ? lureStand(at, target) : null;
        if (stand) {
            if (++lures > MAX_LURES || !(await openCover(at, log))) return giveUp('cannot be drawn to the cover');
            log(`${at.what}: one Strike from (${stand.x},${stand.z}) to draw him to the cover`);
            await lureStrike(at.cover, stand, find, log);
            health = Skills.effective('hitpoints');
            lureAt = Game.tick() + FOLLOW_TICKS;
            continue;
        }
        if (++hidden > HIDDEN_TICKS) return giveUp('stays out of sight');
        await Execution.delayTicks(1);
    }
    log(`${at.what}: gave up after ${plan.guard} ticks (${casts} Strikes)`);
    return 'yield';
}

// Why: the armour comes off on the cover, where nothing reaches the player, and the run to it is made in armour.
// Why: nothing lands on a cover, so the module's prayer is let go of there and its points are left for a fight that has to be finished in melee.

/** Fight a troll with Strikes from his cover. Call it once `canStrike` holds. */
export async function fightFromCover(plan: CoverPlan, log: (m: string) => void): Promise<CoverResult> {
    const { at } = plan;
    if (!(await takeStrikeCover(at.cover, log))) return EventSignal.pending() ? 'yield' : 'melee';
    let result: CoverResult = 'melee';
    if (await undress(log)) {
        const pray = QuestPrayerState.current;
        QuestPrayerState.current = null;
        try {
            if (Prayer.active(PROTECT.melee.name)) await Prayer.set(PROTECT.melee.name, false);
            result = await castAll(plan, log);
        } finally {
            QuestPrayerState.current = pray;
        }
    }
    // Why: a random event wants its ticks now; what is off then stays in the pack and on the list for `redressStep`.
    if (EventSignal.pending()) return result === 'won' ? result : 'yield';
    if (result === 'melee' && Skills.level('prayer') >= PROTECT.melee.level && Prayer.points() > 0) {
        await Prayer.set(PROTECT.melee.name, true);
    }
    await redress(log);
    return result;
}

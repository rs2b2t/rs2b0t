// docs/reference/prayer-flicking.md
import { reader, type NpcSnapshot } from '../../adapter/ClientAdapter.js';
import { NPC_COMBAT_DB } from '../../data/npccombatdb.js';
import { Input } from '../../input/Input.js';
import { BotHost } from '../../runtime/BotHost.js';
import { Scheduler } from '../../runtime/Scheduler.js';
import { PLAYER_FACE_BASE } from '../game/Game.js';
import { opIndex } from '../model/Interactable.js';
import { FlickTimer, SETTLE_TICKS, type FlickLook } from './flickTimer.js';
import { Prayer, pressPrayer, PROTECT_FROM_MELEE } from './Prayer.js';

/** Why: an npc this near can step in and swing before the next look, so it counts as on the account from here. */
const REACH = 3;
/** Tiles from which arrows and spells come. */
const SHOT_REACH = 10;

interface Run {
    prayer: string;
    timer: FlickTimer;
    /** Tiles within which an npc facing the account is on it. */
    reach: number;
    seenUntil: number;
    /** The tick it was told to end on; 0 while it runs. */
    endedAt: number;
    script: typeof Scheduler.active;
    unsubscribe: () => void;
}

let run: Run | null = null;

/** The npc the account is attacking. */
function target(): NpcSnapshot | undefined {
    const facing = reader.selfFaceEntity();
    return reader.npcs().find(npc => npc.index === facing && opIndex(npc.ops, 'Attack') !== -1);
}

function onAccount(reach: number): NpcSnapshot[] {
    const me = PLAYER_FACE_BASE + reader.selfSlot();
    return reader.npcs()
        .filter(npc => npc.faceEntity === me && npc.distance <= reach + Math.floor(npc.size / 2)
            && opIndex(npc.ops, 'Attack') !== -1 && !(npc.health === 0 && npc.totalHealth > 0))
        .sort((a, b) => a.distance - b.distance);
}

function look(r: Run): FlickLook {
    const fresh = reader.selfBlows().filter(blow => blow.until > r.seenUntil);
    r.seenUntil = Math.max(r.seenUntil, ...fresh.map(blow => blow.until));
    const foes = onAccount(r.reach);
    return {
        tick: BotHost.tickCount,
        blows: fresh.length,
        hurt: fresh.some(blow => blow.damage > 0),
        foe: foes[0]?.index ?? -1,
        rate: foes[0] ? NPC_COMBAT_DB[foes[0].id]?.attackRate ?? 0 : 0,
        attackers: foes.length,
        engaged: target() !== undefined,
        up: Prayer.active(r.prayer),
        points: Prayer.points()
    };
}

/** Why: the prayer's button drops the account's target, and an attack read right behind it in the same tick costs no swing. */
function pressAndStrikeOn(prayer: string): void {
    const npc = target();
    if (pressPrayer(prayer) && npc) Input.interactNpc(npc.index, opIndex(npc.ops, 'Attack'));
}

function boxOpen(): boolean {
    const modals = reader.modals();
    return modals.main !== -1 || modals.chat !== -1;
}

function end(r: Run): void {
    if (r.endedAt > 0) return;
    r.endedAt = BotHost.tickCount;
    r.timer.release();
}

function detach(): void {
    run?.unsubscribe();
    run = null;
}

function onTick(): void {
    const r = run;
    if (!r) return;
    const orphaned = r.script !== Scheduler.active || r.script?.aborted === true;
    if (orphaned) end(r);
    const seen = look(r);
    // Why: a press sent as it was told to end shows only a tick later, so it stays to put that one down too.
    if (r.endedAt > 0 && !seen.up && seen.tick - r.endedAt >= SETTLE_TICKS) {
        detach();
        return;
    }
    // Why: the button closes any open box, so with nothing on the account a dialogue is left alone, and the press that ends the run waits it out.
    if (!orphaned && (r.endedAt > 0 || seen.attackers === 0) && boxOpen()) return;
    const press = r.timer.next(seen);
    if (press === 'none') return;
    if (press === 'renew') pressPrayer(r.prayer);
    if (r.endedAt > 0) pressPrayer(r.prayer);
    else pressAndStrikeOn(r.prayer);
}

/**
 * Stops every blow, arrow or spell its protection prayer is for and drains nothing while the account fights.
 * @see docs/reference/prayer-flicking.md
 */
export const PrayerFlick = {
    running(prayer?: string): boolean {
        return run !== null && run.endedAt === 0 && (prayer === undefined || run.prayer === prayer);
    },

    /** Told to stop, with the press that puts the prayer down still on its way. */
    ending(): boolean {
        return run !== null && run.endedAt > 0;
    },

    /** Presses run on the server's tick from here until `stop`, whatever the calling loop waits on. */
    start(prayer: string): void {
        if (this.running(prayer) || !Prayer.available(prayer)) return;
        detach();
        const seenUntil = Math.max(0, ...reader.selfBlows().map(blow => blow.until));
        // Why: only a melee blow lands in the tick it is decided, so it alone shows the foe's beat.
        const timed = prayer === PROTECT_FROM_MELEE;
        run = {
            prayer, timer: new FlickTimer(timed), reach: timed ? REACH : SHOT_REACH, seenUntil, endedAt: 0,
            script: Scheduler.active, unsubscribe: BotHost.addTickListener(onTick)
        };
        onTick();
    },

    /** The prayer goes down on the next ticks and the presses end. */
    stop(): void {
        if (!run) return;
        end(run);
        onTick();
    }
};

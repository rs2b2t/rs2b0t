// In Search of the Myreque (`routequest`): Vanstrom's six steel weapons, Cyreg's boat, Curpile's quiz, the hideout and its Skeleton Hellhound.
import { Skills } from '../../../../skills/Skills.js';
import { questRecord } from '../../data/quests.js';
import { customStep, decideJournalStage, talkTo, waitStep } from '../../engine/questSteps.js';
import type { FightStep, QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { heldId } from '../../engine/snapshotItems.js';
import { inGrotto, NS_ID } from '../druidspirit/areas.js';
import { leaveGrotto, rechargePrayer } from '../druidspirit/grotto.js';
import { inMortton } from '../mortton/areas.js';
import {
    CURPILE, CYREG, MY_AGILITY, MY_NPC_ID, MY_STAGE, MY_TILE, POUCH_MIN, POUCH_WANT, VELIAF, VANSTROM_START, inMyrequePocket, placeOf, type MyPlace
} from './areas.js';
import { CAST_MAGIC, castPrep, castsAtHound, houndFromDoor, readyToCast, type Doorway } from './doorway.js';
import {
    askWayOut, climbLadder, enterCaves, leaveCaves, meetAndHandOver, rideBoat, squeezeIn, talkStranger, throughWall, tunnelOut
} from './hideout.js';
import { EAT_BELOW, LIVE_ENV, houndAtQuestEnd, houndNow, houndWhy, readyForHound, type MyEnv } from './hound.js';
import { readMyrequeProgress } from './journal.js';
import {
    FOOD_ASK, MIN_BITES, MY_TOOL_IDS, MY_TOOLS, PROTECT_MELEE, bites, fareStep, foodStep, hasWeapons, houndWeapon, houndWeaponStep,
    planksStep, potionsHeld, potionsStep, pouchStep, prayerShort, weaponsStep
} from './supplies.js';

const tunnel = (why: string): QuestStep => customStep(`out of the hideout: ${why}`, tunnelOut);
const boatBack = (why: string): QuestStep => customStep(`the Hollows' boat back to Mort'ton: ${why}`, log => rideBoat(true, log));

/** The way up from under the swamp, for a step that must happen on the surface. */
function out(where: MyPlace, why: string): QuestStep | null {
    switch (where) {
        case 'room':
            return tunnel(why);
        case 'cave':
            return customStep(`out of the caves: ${why}`, leaveCaves);
        case 'basement':
            return customStep(`up the basement's ladder: ${why}`, climbLadder);
        default:
            return null;
    }
}

/** The way out of the hound's room and back, for a caster that eats in the caves. */
const DOORWAY: Doorway = { leave: tunnelOut, enter: log => squeezeIn(null, log) };

/** Why the account may not bring the hound on: no weapon, a short bar, or a fight the price loses; null when it may. */
function notReady(snap: QuestSnapshot, stage: number, env: MyEnv): string | null {
    if (castsAtHound(snap, env)) return castPrep(snap) ? 'the runes, the food or the clothes to cast in are missing' : null;
    if (!houndWeapon(snap, stage)) return 'no melee weapon worn or spare in the pack (the six steel ones are Veliaf\'s)';
    const short = prayerShort(snap);
    if (short) return short;
    const odds = houndNow(snap, env);
    return odds.ok ? null : houndWhy(odds, snap, env);
}

/** What the account still owes before it goes down to the hound, from anywhere but the room: food, potions, a weapon, the bar, the price. */
function houndPrep(snap: QuestSnapshot, where: MyPlace, stage: number, env: MyEnv, refuse: string): QuestStep | null {
    if (castsAtHound(snap, env)) {
        const kit = castPrep(snap);
        return kit && (out(where, 'runes and food for the hound') ?? kit);
    }
    const potsDue = prayerShort(snap) !== null && potionsHeld(snap) === 0 ? potionsStep(snap) : null;
    if (bites(snap) < MIN_BITES || potsDue) {
        return out(where, 'food and prayer potions for the hound') ?? foodStep(snap) ?? potsDue;
    }
    const arms = houndWeapon(snap, stage);
    if (arms?.wield) return { kind: 'equip', item: arms.wield.name };
    if (!arms || arms.withdraw) {
        return out(where, 'a melee weapon for the hound') ?? houndWeaponStep(snap, stage);
    }
    if (prayerShort(snap)) {
        return out(where, 'the prayer bar is short for the hound') ?? customStep('fill the prayer bar at the Paterdomus altar', rechargePrayer);
    }
    const odds = houndNow(snap, env);
    if (!odds.ok) return out(where, 'the hound would win') ?? waitStep(refuse + houndWhy(odds, snap, env));
    return null;
}

/** From wherever the account is to the hideout's room: Curpile's doors, then the stalagmite. */
function intoHideout(snap: QuestSnapshot, where: MyPlace, stage: number, env: MyEnv, why: string): QuestStep {
    switch (where) {
        case 'cave': {
            const ambushed = stage >= MY_STAGE.AMBUSH && stage < MY_STAGE.SAVED;
            if (ambushed && castsAtHound(snap, env)) {
                return customStep('Fire Strikes at the hound from beside the tunnel', async log =>
                    (await squeezeIn(() => readyToCast(log), log)) && houndFromDoor(DOORWAY, log));
            }
            const wield = houndWeapon(snap, stage)?.wield;
            return customStep(`past the stalagmite: ${why}`, log => squeezeIn(ambushed ? () => readyForHound(wield, log) : null, log));
        }
        case 'basement':
            return customStep(`up the basement's ladder, round to Curpile's doors: ${why}`, climbLadder);
        case 'hollows':
            return boatBack(why);
        default:
            return customStep(`Curpile's doors down into the caves: ${why}`, enterCaves);
    }
}

function houndFight(snap: QuestSnapshot): FightStep {
    return {
        kind: 'fight',
        npc: 'Skeleton Hellhound',
        npcId: MY_NPC_ID.HELLHOUND,
        anchor: MY_TILE.HOUND,
        radius: 15,
        budgetMs: 300_000,
        ...((snap.prayerLevel ?? 0) >= PROTECT_MELEE ? { pray: 'melee' as const } : {}),
        retreat: MY_TILE.ROOM_LANDING
    };
}

/** Stage 80 on the level 0 copy of the room: the hound if it is there; if not, out, so the stalagmite summons it again. */
function houndRoom(snap: QuestSnapshot, stage: number, env: MyEnv): QuestStep {
    if (castsAtHound(snap, env)) return customStep('Fire Strikes at the hound from beside the tunnel', log => houndFromDoor(DOORWAY, log));
    if (!env.houndNear()) return tunnel('no hound in the room, so the stalagmite summons it again');
    if (bites(snap) === 0 && env.hp() < (snap.hitpoints ?? 0) / 2) return tunnel('no food left for the hound');
    const arms = houndWeapon(snap, stage);
    if (!arms || arms.withdraw) return tunnel('no melee weapon for the hound');
    if (arms.wield) return { kind: 'equip', item: arms.wield.name };
    const short = prayerShort(snap);
    if (short) return tunnel(short);
    return houndFight(snap);
}

/** Stages 5 to 15: the weapons, the planks, the fare and the pouch, then Cyreg. */
function toCyreg(snap: QuestSnapshot, where: MyPlace, env: MyEnv): QuestStep {
    if (inGrotto(snap.tile) && (heldId(snap, NS_ID.SICKLE) === 0 || heldId(snap, NS_ID.SICKLE_BLESSED) > 0)) {
        return customStep('leave the grotto', leaveGrotto);
    }
    const up = out(where, "Cyreg is in Mort'ton");
    if (up) return up;
    if (where === 'hollows') return boatBack('Cyreg is on the mainland');
    const odds = houndAtQuestEnd(snap, env);
    if (!odds.ok && !castsAtHound(snap, env)) return waitStep(`not buying the Myreque's weapons: the hound at the quest's end would win: ${houndWhy(odds, snap, env)}`);
    const kit = weaponsStep(snap, env.fremennikDone()) ?? planksStep(snap) ?? fareStep(snap);
    if (kit) return kit;
    // Why: in Mort'ton the swamp is crossed, so only Cyreg's own count is left to meet.
    const nearCyreg = !!snap.tile && (inMortton(snap.tile) || Math.max(Math.abs(snap.tile.x - MY_TILE.CYREG.x), Math.abs(snap.tile.z - MY_TILE.CYREG.z)) <= 12);
    return pouchStep(snap, nearCyreg ? POUCH_MIN : POUCH_WANT) ?? talkTo(CYREG);
}

function decideStage(snap: QuestSnapshot, stage: number, env: MyEnv): QuestStep {
    const where = placeOf(snap.tile);
    const level = snap.tile?.level ?? 0;
    if (stage >= MY_STAGE.COMPLETE) return waitStep("waiting for the Myreque's quest scroll");
    if (stage >= MY_STAGE.FOUND_EXIT) return out(where, 'Vanstrom is in the inn') ?? customStep('talk to the Stranger in the inn', talkStranger);
    if (stage >= MY_STAGE.FOUND_WALL) {
        if (where === 'basement') return customStep("the basement's ladder up to Canifis", climbLadder);
        if (where === 'cave') return customStep("the false wall into the inn's basement", throughWall);
        if (where === 'room') return tunnel("to the basement's wall");
        return intoHideout(snap, where, stage, env, "back to the inn's basement");
    }
    if (stage >= MY_STAGE.TOLD_EXIT) {
        if (where === 'room') return tunnel("to the basement's wall");
        if (where === 'cave') return customStep('the false wall Veliaf told of', throughWall);
        if (where === 'basement') return customStep("the basement's ladder up to Canifis", climbLadder);
        return intoHideout(snap, where, stage, env, "the basement's wall");
    }
    if (stage >= MY_STAGE.SAVED) {
        if (where === 'room' && level === 0) return customStep('ask Veliaf the way out', askWayOut);
        if (where === 'room') return tunnel("the room's old copy");
        return intoHideout(snap, where, stage, env, 'Veliaf, for the way out');
    }
    // Why: the cutscene ends on the level 0 copy with the hound attacking, before the journal may have caught up with stage 80.
    if (stage >= MY_STAGE.CUTSCENE && where === 'room' && level === 0) return houndRoom(snap, stage, env);
    if (stage >= MY_STAGE.AMBUSH) {
        if (where === 'room') return tunnel("the room's other copy");
        return houndPrep(snap, where, stage, env, 'not going back to the Skeleton Hellhound: ') ?? intoHideout(snap, where, stage, env, 'back to the Skeleton Hellhound');
    }
    if (stage >= MY_STAGE.CUTSCENE) {
        if (where === 'room' && level === 3) {
            const why = notReady(snap, stage, env);
            return why ? tunnel(`not ready for the hound the cutscene brings: ${why}`) : meet(snap, stage, env);
        }
        if (where === 'room') return tunnel("the room's other copy");
        return houndPrep(snap, where, stage, env, 'not going back for the cutscene: ') ?? intoHideout(snap, where, stage, env, 'Veliaf, for the cutscene');
    }
    if (stage >= MY_STAGE.UNDERGROUND) {
        if (!hasWeapons(snap)) {
            const kit = out(where, 'the weapons are not in the pack') ?? weaponsStep(snap, env.fremennikDone());
            if (kit) return kit;
        }
        if (where === 'room' && level === 3) {
            if (stage < MY_STAGE.MET_VELIAF) return talkTo(VELIAF);
            const why = notReady(snap, stage, env);
            return why ? tunnel(`not ready for the hound the weapons bring: ${why}`) : meet(snap, stage, env);
        }
        if (where !== 'room' && stage >= MY_STAGE.MET_VELIAF) {
            const prep = houndPrep(snap, where, stage, env, 'not handing the weapons over: ');
            if (prep) return prep;
        }
        if (where === 'room') return tunnel("the room's other copy");
        return intoHideout(snap, where, stage, env, 'Veliaf');
    }
    if (stage >= MY_STAGE.ANSWERED) {
        const up = out(where, 'the doors');
        if (up) return up;
        if (where === 'hollows') return boatBack("to Curpile's doors");
        // Why: the runes and the food fit once Cyreg has taken the planks, and drawing them here saves climbing out again after the first talk with Veliaf.
        return (hasWeapons(snap) ? null : weaponsStep(snap, env.fremennikDone())) ?? (castsAtHound(snap, env) ? castPrep(snap) : null)
            ?? customStep("Curpile's doors down into the caves", enterCaves);
    }
    if (stage >= MY_STAGE.ENTERED_HOLLOW) {
        // Why: Curpile stands on the mainland north of the Hollows, so the island is left by its own boat and he is walked to.
        if (where === 'hollows') return boatBack('Curpile is reached by land');
        return out(where, 'Curpile is on the surface') ?? weaponsStep(snap, env.fremennikDone()) ?? talkTo(CURPILE);
    }
    if (stage >= MY_STAGE.BOAT_REPAIRED) {
        return out(where, 'the boat') ?? weaponsStep(snap, env.fremennikDone()) ?? fareStep(snap)
            ?? customStep("Cyreg's boat to the Hollows", log => rideBoat(false, log));
    }
    if (stage >= MY_STAGE.STARTED) return toCyreg(snap, where, env);
    // Not started.
    const up = out(where, 'the quest is not started');
    if (up) return up;
    if (where === 'hollows') return boatBack('the quest is not started');
    const odds = houndAtQuestEnd(snap, env);
    if (!odds.ok && !castsAtHound(snap, env)) return waitStep(`not starting In Search of the Myreque: the hound at its end would win: ${houndWhy(odds, snap, env)}`);
    return talkTo(VANSTROM_START);
}

function meet(snap: QuestSnapshot, stage: number, env: MyEnv): QuestStep {
    const given = stage >= MY_STAGE.CUTSCENE;
    if (castsAtHound(snap, env)) {
        // Why: the hound hits from the end of the cutscene, so the fight follows in the same step rather than after the next look at the journal.
        return customStep(given ? 'Veliaf, for the cutscene again, then the hound' : 'the five members, the weapons to Veliaf, then the hound', async log =>
            (await meetAndHandOver(() => readyToCast(log), log, given)) && houndFromDoor(DOORWAY, log));
    }
    const wield = houndWeapon(snap, stage)?.wield;
    return customStep(given ? 'Veliaf, for the cutscene again' : 'the five members, then the weapons to Veliaf', log => meetAndHandOver(() => readyForHound(wield, log), log, given));
}

export function decideMyreque(snap: QuestSnapshot, env: MyEnv = LIVE_ENV): QuestStep {
    if (snap.journal !== 'complete' && snap.journal !== 'unknown') {
        const agility = env.agility();
        if (agility > 0 && agility < MY_AGILITY) {
            return out(placeOf(snap.tile), 'Agility is short')
                ?? waitStep(`the stalagmite into the Myreque's hideout wants Agility ${MY_AGILITY} (have ${agility})`);
        }
    }
    return decideJournalStage(snap, (s, stage) => decideStage(s, stage, env));
}

const pocket = (name: string, at: MyPlace, leave: (log: (m: string) => void) => Promise<boolean>) =>
    ({ name, contains: (t: { x: number; z: number; level: number }) => placeOf(t) === at, leave });

export const myreque: QuestModule = {
    record: questRecord('routequest'),
    // Why: the quest runs from Varrock's shops to Rellekka, Mort'ton and Canifis, so no one bank serves every leg.
    bank: 'nearest',
    tools: [...MY_TOOLS],
    toolIds: MY_TOOL_IDS,
    food: FOOD_ASK,
    sustain: { foods: ['Shark', 'Swordfish', 'Lobster', 'Bass', 'Tuna'], eatBelowHp: EAT_BELOW },
    // Why: the hound is the one fight, and a loss at it is worth a day's hold rather than a second try on the same pack.
    maxNearDeaths: 1,
    readProgress: readMyrequeProgress,
    resumeAt: inMyrequePocket,
    pockets: [
        pocket('the Myreque hideout', 'room', tunnelOut),
        pocket('the caves under the swamp', 'cave', leaveCaves),
        pocket("the Canifis inn's basement", 'basement', climbLadder),
        pocket('the Hollows', 'hollows', log => rideBoat(true, log)),
        // Why: a lost pouch or sickle is replaced inside Nature Spirit's grotto, which only its door leaves.
        { name: "Filliman's grotto", contains: inGrotto, leave: leaveGrotto }
    ],
    foodAgain: snap => (snap.progress?.stage ?? snap.stage ?? 0) < MY_STAGE.SAVED && bites(snap) < MIN_BITES,
    warnReadiness: () => (Skills.level('prayer') < PROTECT_MELEE ? `Prayer under 43: the Skeleton Hellhound is fought on food, or by Fire Strike from Magic ${CAST_MAGIC} when the weapon would lose` : null),
    decide: snap => decideMyreque(snap)
};

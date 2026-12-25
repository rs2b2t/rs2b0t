import { itemName } from '#/bot/data/itemName.js';
import { Skills } from '../../../../skills/Skills.js';
import { questRecord } from '../../data/quests.js';
import { customStep, journalStep, waitForJournal, waitStep } from '../../engine/questSteps.js';
import type { QuestModule, QuestPocket, QuestProgress, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { QUEST_RATIONS, carriedRations } from '../../food.js';
import { PRAYER_POTION_IDS } from '../../prayer.js';
import {
    MM_FLAG, MM_OBJ, MM_STAGE, MM_TILE, inArena, inAway, inCrashIsland, inHangarNew, inHangarOld, inKaramja, inShipyard, inTrapDungeon,
    inZooCage, onAtoll
} from './areas.js';
import {
    audienceLeg, caveLegFromStart, childLeg, denturesLeg, disguiseLeg, garkorLeg, leaveIslands, leaveZooCage, offAtoll, smithLeg, stringLeg, zooLeg,
    zooknockLeg, type ZooknockErrand
} from './atoll.js';
import { arenaLeg, arrowsOff, demonLeg, sigilOff, sigilStep } from './demon.js';
import { DEMON_ARROWS, armLines, armWanted, bestArm, comesOff, couldWin, demonDoses, killTicks, lowestLevels } from './demonShot.js';
import { readMonkeyMadnessProgress } from './journal.js';
import {
    MM_SPENT, MM_TOOLS, atollDeposit, atollKitStep, banked, held, owned, prayerDoses, worn, type KitLine, type KitPlan
} from './kit.js';
import { ATOLL_FOOD_FLOOR, type LegEnd } from './live.js';
import {
    crash, daeroBrief, finish, fly, hangarTalk, monkeyBones, narnodeSeal, narnodeTalk, reinit, shipyard, startQuest, toAtoll, toHangar
} from './mainland.js';

// Why: the legs are customs because the atoll's every step needs its own reads (the jail, the divide, the hall, the floor), which the engine's generic steps cannot make.

const LEG_TRIES = 3;
const DENTURES_LEG = 'Monkey Madness: the denture crate';
const MOULD_LEG = 'Monkey Madness: the mould under the warehouse';
const failures = new Map<string, number>();
let amuletLostTold = false;

/** A custom leg, refused after it has failed `LEG_TRIES` times at this stage this run. */
function leg(name: string, stage: number, run: (log: (m: string) => void) => Promise<LegEnd>): QuestStep {
    const key = `${name}@${stage}`;
    if ((failures.get(key) ?? 0) >= LEG_TRIES) return waitStep(`${name} failed ${LEG_TRIES} times at stage ${stage} this run (the log says why)`);
    return customStep(name, async log => {
        const end = await run(log);
        if (end === true) failures.delete(key);
        else if (!end) failures.set(key, (failures.get(key) ?? 0) + 1);
        return end !== false;
    });
}

/** Why the account is not ready for the quest, or null. */
function unfit(levels: { prayer?: number; ranged?: number; magic?: number; hitpoints?: number; defence?: number }): string | null {
    const missing: string[] = [];
    if ((levels.prayer ?? 99) < 37) missing.push('Prayer 37 for Protect from Magic against the Jungle Demon');
    if ((levels.magic ?? 99) < 25) missing.push("Magic 25 for Varrock Teleport out of the demon's arena");
    if (!couldWin({ ranged: levels.ranged ?? 99, magic: levels.magic ?? 99, attack: 1 })) {
        const { ranged, magic } = lowestLevels();
        missing.push(`Ranged ${ranged} or Magic ${magic} to bring the demon down by bow or spell`);
    }
    if ((levels.hitpoints ?? 99) < 45) missing.push("Hitpoints 45 for Ape Atoll's archers and guards");
    if ((levels.defence ?? 99) < 30) missing.push("Defence 30 for Ape Atoll's archers and guards");
    return missing.length ? `not doing Monkey Madness yet: needs ${missing.join(', ')}` : null;
}

function snapUnfit(snap: QuestSnapshot): string | null {
    return unfit({ prayer: snap.prayerLevel, ranged: snap.ranged, magic: snap.magic, hitpoints: snap.hitpoints, defence: snap.defence });
}

function withdraw(id: number, qty = 1): QuestStep {
    return { kind: 'withdraw', items: [{ name: itemName(id), qty, id }] };
}

/** A pack with fewer than `need` free slots banks everything but the quest's items. */
function packRoom(snap: QuestSnapshot, need: number, why: string): QuestStep | null {
    if ((snap.freeSlots ?? 28) >= need || inAway(snap.tile) || snap.noProgress >= 2) return null;
    return { kind: 'deposit', keep: [], keepIds: [...MM_TOOLS, 995], reason: `room for ${why}` };
}

const toAtollLeg = (stage: number): QuestStep => leg('Monkey Madness: to Ape Atoll', stage, toAtoll);

/** The islands' kit, then the way to the atoll, then the leg once there. */
function atollTrip(snap: QuestSnapshot, stage: number, extra: readonly KitLine[], plan: KitPlan, onIt: QuestStep): QuestStep {
    if (onAtoll(snap.tile)) return onIt;
    const kit = atollKitStep(snap, extra, plan);
    if (kit) return kit;
    return toAtollLeg(stage);
}

/** Karamja monkey bones, from the bank or a monkey. */
function bonesStep(snap: QuestSnapshot, stage: number): QuestStep {
    if (banked(snap, MM_OBJ.MONKEY_BONES) > 0) return withdraw(MM_OBJ.MONKEY_BONES);
    if (!snap.bankKnown && !inAway(snap.tile)) return { kind: 'scanBank' };
    return leg('Monkey Madness: a Karamja monkey\'s bones', stage, monkeyBones);
}

/** The ball of wool that strings the amulet: the bank's, else Aemad's in East Ardougne. */
function woolStep(snap: QuestSnapshot): QuestStep {
    if (banked(snap, MM_OBJ.BALL_OF_WOOL) > 0) return withdraw(MM_OBJ.BALL_OF_WOOL);
    if (!snap.bankKnown) return { kind: 'scanBank' };
    return { kind: 'buy', item: 'Ball of wool', qty: 1, shop: { npc: 'Aemad', anchor: MM_TILE.aemad }, estGp: 5 };
}

// Why: Zooknock works only with all three parts, so the bar goes along from the first flight on and saves a second trip.

const GOLD: readonly KitLine[] = [{ id: MM_OBJ.GOLD_BAR, qty: 1 }];

/** Slots the amulet's parts still to come take on the atoll. */
function partsSlots(snap: QuestSnapshot, flags: ReadonlySet<string>): number {
    let n = 0;
    if (!flags.has(MM_FLAG.DENTURES) && held(snap, MM_OBJ.DENTURES) === 0) n++;
    if (!flags.has(MM_FLAG.MOULD) && held(snap, MM_OBJ.MOULD) === 0) n++;
    return n;
}

// Why: quest_mm.rs2 asks nothing of the quest at the denture crate or the mould's, while mm_zooknock.rs2 takes the parts from his first talk on, so both are fetched before it and one trip to him does what took two.

/** The amulet's two crates in the village, or null once both parts are held or given. */
function partsStep(snap: QuestSnapshot, stage: number, flags: ReadonlySet<string>, gold: readonly KitLine[]): QuestStep | null {
    for (const [flag, id] of [[MM_FLAG.DENTURES, MM_OBJ.DENTURES], [MM_FLAG.MOULD, MM_OBJ.MOULD]] as const) {
        if (!flags.has(flag) && held(snap, id) === 0 && banked(snap, id) > 0 && !inAway(snap.tile)) return withdraw(id);
    }
    const plan: KitPlan = { reserve: partsSlots(snap, flags), why: "the amulet's parts" };
    if (!flags.has(MM_FLAG.DENTURES) && held(snap, MM_OBJ.DENTURES) === 0) {
        return atollTrip(snap, stage, gold, plan, leg(DENTURES_LEG, stage, denturesLeg));
    }
    if (!flags.has(MM_FLAG.MOULD) && held(snap, MM_OBJ.MOULD) === 0) {
        return atollTrip(snap, stage, gold, plan, leg(MOULD_LEG, stage, caveLegFromStart));
    }
    return null;
}

/** Zooknock's first talk, with the parts in the pack; one already in his dungeon, or refused by a crate, goes to him without. */
function decideZooknock(snap: QuestSnapshot, stage: number, flags: ReadonlySet<string>): QuestStep {
    const refused = [DENTURES_LEG, MOULD_LEG].some(name => (failures.get(`${name}@${stage}`) ?? 0) >= LEG_TRIES);
    const parts = refused || inTrapDungeon(snap.tile) ? null : partsStep(snap, stage, flags, GOLD);
    return parts ?? atollTrip(snap, stage, GOLD, { reserve: 2, why: 'Zooknock' }, zooknock(stage, 'first'));
}

// Why: Zooknock's work (the enchanted bar, the amulet made from it) means the parts are done whatever the journal's strikes say, and "the amulet is lost" resets every part he holds, so the bank is read before it is ever said.

/** Chapter 2's collecting: the amulet's three parts, the smithing, then the talisman's two. */
function decideItems(snap: QuestSnapshot, stage: number, flags: ReadonlySet<string>): QuestStep {
    const made = held(snap, MM_OBJ.ENCHANTED_BAR) > 0 || owned(snap, MM_OBJ.AMULET_UNSTRUNG) || owned(snap, MM_OBJ.AMULET);
    if (!flags.has(MM_FLAG.AMULET_DONE) && !made) {
        const noGold = !flags.has(MM_FLAG.GOLD) && held(snap, MM_OBJ.GOLD_BAR) === 0;
        if (noGold && !onAtoll(snap.tile)) {
            if (!snap.bankKnown) return { kind: 'scanBank' };
            if (banked(snap, MM_OBJ.GOLD_BAR) === 0) return waitStep("a gold bar for Zooknock's amulet: the bank holds none (smith or buy one)");
        }
        const gold = flags.has(MM_FLAG.GOLD) ? [] : GOLD;
        const parts = partsStep(snap, stage, flags, gold);
        if (parts) return parts;
        if (noGold && onAtoll(snap.tile)) return leg('Monkey Madness: home for the gold bar', stage, leaveIslands);
        return atollTrip(snap, stage, gold, { why: "the amulet's parts" }, zooknock(stage, 'give'));
    }
    if (!owned(snap, MM_OBJ.AMULET)) {
        if (banked(snap, MM_OBJ.AMULET) > 0) return withdraw(MM_OBJ.AMULET);
        if (held(snap, MM_OBJ.AMULET_UNSTRUNG) > 0) {
            if (held(snap, MM_OBJ.BALL_OF_WOOL) === 0 && !inAway(snap.tile)) return woolStep(snap);
            return leg('Monkey Madness: string the amulet', stage, stringLeg);
        }
        if (banked(snap, MM_OBJ.AMULET_UNSTRUNG) > 0) return withdraw(MM_OBJ.AMULET_UNSTRUNG);
        if (held(snap, MM_OBJ.ENCHANTED_BAR) > 0 || banked(snap, MM_OBJ.ENCHANTED_BAR) > 0) {
            if (held(snap, MM_OBJ.ENCHANTED_BAR) === 0 && !inAway(snap.tile)) return withdraw(MM_OBJ.ENCHANTED_BAR);
            if (held(snap, MM_OBJ.MOULD) === 0 && banked(snap, MM_OBJ.MOULD) > 0 && !inAway(snap.tile)) return withdraw(MM_OBJ.MOULD);
            if (held(snap, MM_OBJ.MOULD) === 0) {
                return atollTrip(snap, stage, [], { reserve: 1, why: 'a mould for the enchanted bar' }, leg('Monkey Madness: a mould for the bar', stage, caveLegFromStart));
            }
            if (held(snap, MM_OBJ.BALL_OF_WOOL) === 0 && !onAtoll(snap.tile)) return woolStep(snap);
            return atollTrip(snap, stage, [], { why: "the temple's Wall of flame" }, leg("Monkey Madness: the temple's Wall of flame", stage, smithLeg));
        }
        if (!snap.bankKnown && !inAway(snap.tile)) return { kind: 'scanBank' };
        return atollTrip(snap, stage, [], { reserve: 3, why: 'Zooknock, for the lost amulet' }, lostAmulet(stage));
    }
    if (!flags.has(MM_FLAG.REMAINS) && held(snap, MM_OBJ.MONKEY_BONES) === 0) {
        if (onAtoll(snap.tile)) return leg('Monkey Madness: home for the monkey bones', stage, leaveIslands);
        return bonesStep(snap, stage);
    }
    if (!flags.has(MM_FLAG.TALISMAN) && held(snap, MM_OBJ.TALISMAN) === 0) {
        if (banked(snap, MM_OBJ.TALISMAN) > 0 && !inAway(snap.tile)) return withdraw(MM_OBJ.TALISMAN);
        const need = Math.max(5 - held(snap, MM_OBJ.BANANA), 0);
        if (need > 0 && banked(snap, MM_OBJ.BANANA) >= need && !inAway(snap.tile)) return withdraw(MM_OBJ.BANANA, need);
        return atollTrip(snap, stage, [], { reserve: need + 1, why: "the monkey child's talisman" }, leg('Monkey Madness: the monkey child', stage, log => childLeg(false, log)));
    }
    return atollTrip(snap, stage, [], { why: "the talisman's parts" }, zooknock(stage, 'give'));
}

function zooknock(stage: number, errand: ZooknockErrand): QuestStep {
    return leg(`Monkey Madness: Zooknock (${errand})`, stage, log => zooknockLeg(errand, log));
}

function lostAmulet(stage: number): QuestStep {
    return leg('Monkey Madness: Zooknock (amulet lost)', stage, async log => {
        const ok = await zooknockLeg('amuletLost', log);
        if (ok) amuletLostTold = true;
        return ok;
    });
}

/** The disguise each chapter 3 leg wants: a banked one drawn, a lost one made again. */
function disguiseStep(snap: QuestSnapshot, stage: number): QuestStep | null {
    if (held(snap, MM_OBJ.AMULET) > 0 && !worn(snap, MM_OBJ.AMULET) && (snap.freeSlots ?? 28) < 2) return { kind: 'equip', item: itemName(MM_OBJ.AMULET) };
    if (!owned(snap, MM_OBJ.AMULET)) {
        if (banked(snap, MM_OBJ.AMULET) > 0 && !inAway(snap.tile)) return withdraw(MM_OBJ.AMULET);
        if (!snap.bankKnown && !inAway(snap.tile)) return { kind: 'scanBank' };
        const work = [MM_OBJ.ENCHANTED_BAR, MM_OBJ.AMULET_UNSTRUNG].some(id => owned(snap, id) || banked(snap, id) > 0);
        if (!work && !amuletLostTold) return atollTrip(snap, stage, [], { reserve: 3, why: 'Zooknock, for the lost amulet' }, lostAmulet(stage));
        // Why: the talisman's flags stand set, so chapter 2's walk stops at the amulet.
        return decideItems(snap, stage, new Set([MM_FLAG.REMAINS, MM_FLAG.TALISMAN]));
    }
    if (!owned(snap, MM_OBJ.GREEGREE)) {
        if (banked(snap, MM_OBJ.GREEGREE) > 0 && !inAway(snap.tile)) return withdraw(MM_OBJ.GREEGREE);
        if (!snap.bankKnown && !inAway(snap.tile)) return { kind: 'scanBank' };
        if (held(snap, MM_OBJ.MONKEY_BONES) === 0) {
            if (onAtoll(snap.tile)) return leg('Monkey Madness: home for the monkey bones', stage, leaveIslands);
            return bonesStep(snap, stage);
        }
        if (held(snap, MM_OBJ.TALISMAN) === 0) {
            if (banked(snap, MM_OBJ.TALISMAN) > 0 && !inAway(snap.tile)) return withdraw(MM_OBJ.TALISMAN);
            return atollTrip(snap, stage, [], { reserve: 2, why: "the monkey child's toy again" }, leg('Monkey Madness: the monkey child (toy lost)', stage, log => childLeg(true, log)));
        }
        return atollTrip(snap, stage, [], { why: 'another greegree' }, zooknock(stage, 'greegreeLost'));
    }
    return null;
}

/** Chapter 2's spent items to the bank once the disguise is whole. */
function spentDeposit(snap: QuestSnapshot): QuestStep | null {
    if (!owned(snap, MM_OBJ.AMULET) || !owned(snap, MM_OBJ.GREEGREE)) return null;
    return atollDeposit(snap, MM_SPENT);
}

// Why: before the zoo monkey is in the pack the account can still bank and teleport, so the islands' kit is drawn first; after it, no bank takes the monkey and a teleport destroys it (content: ~post_tele_checks).

function zooStep(snap: QuestSnapshot, stage: number): QuestStep {
    if (held(snap, MM_OBJ.BACKPACK_MONKEY) > 0) {
        if (inZooCage(snap.tile)) return leg('Monkey Madness: out of the zoo cage', stage, leaveZooCage);
        if (onAtoll(snap.tile)) return leg('Monkey Madness: the captive to Awowogei', stage, audienceLeg);
        return toAtollLeg(stage);
    }
    if (onAtoll(snap.tile) || (inAway(snap.tile) && !inZooCage(snap.tile))) return leg('Monkey Madness: home for the zoo', stage, leaveIslands);
    const kit = atollKitStep(snap, [], { reserve: 2, why: 'the zoo monkey, before it is in the pack' });
    if (kit) return kit;
    return leg('Monkey Madness: Ardougne zoo', stage, zooLeg);
}

function demonStep(snap: QuestSnapshot, stage: number): QuestStep {
    // Why: a refused leg is a wait, and a wait in the arena stands in front of the demon, so the leg is never refused there.
    if (inArena(snap.tile)) return customStep('Monkey Madness: the Jungle Demon', arenaLeg);
    const sigil = sigilStep(held(snap, MM_OBJ.SIGIL), worn(snap, MM_OBJ.SIGIL));
    if (sigil === 'take off') return leg('Monkey Madness: the worn sigil back in the pack', stage, sigilOff);
    if (sigil === 'missing' && (inAway(snap.tile) || (snap.bankKnown && banked(snap, MM_OBJ.SIGIL) === 0))) {
        return atollTrip(snap, stage, [], { reserve: 1, why: 'a new sigil from Waymottin' }, zooknock(stage, 'waymottin'));
    }
    // Why: the sigil calls the squad from anywhere, so the fight starts at a bank with its whole kit.
    if (inAway(snap.tile)) return leg('Monkey Madness: home for the demon kit', stage, leaveIslands);
    if (!snap.bankKnown) return { kind: 'scanBank' };
    if (DEMON_ARROWS.some(arrow => worn(snap, arrow.id))) {
        return packRoom(snap, 1, 'the arrows in the quiver') ?? leg('Monkey Madness: the worn arrows back in the pack', stage, arrowsOff);
    }
    const levels = { ranged: snap.ranged ?? 1, magic: snap.magic ?? 1, attack: snap.attack ?? 1 };
    const wearing = snap.wornIds ?? new Set<number>();
    const have = (id: number): number => held(snap, id) + banked(snap, id) + (wearing.has(id) ? 1 : 0);
    const arm = bestArm(levels, wearing, have);
    if (!arm) return waitStep(`nothing the pack and the bank hold brings the Jungle Demon down in time: ${armWanted(levels, wearing)}`);
    const plan: KitPlan = { doses: demonDoses(snap.prayerLevel ?? 37, killTicks(arm)), reserve: comesOff(arm, wearing).length, why: 'the Jungle Demon' };
    return atollKitStep(snap, [{ id: MM_OBJ.SIGIL, qty: 1 }, ...armLines(arm, have)], plan) ?? leg('Monkey Madness: the Jungle Demon', stage, demonLeg);
}

/** The whole quest, before the islands' guards: a bank step decided away from the mainland walks home first, and the floor takes the account off. */
function atollSafe(snap: QuestSnapshot, step: QuestStep): QuestStep {
    const stage = snap.progress?.stage ?? -1;
    if (onAtoll(snap.tile) && !inArena(snap.tile) && carriedRations(snap) < ATOLL_FOOD_FLOOR && step.kind !== 'done') {
        return leg('Monkey Madness: off the atoll (food floor)', stage, log => offAtoll(`${carriedRations(snap)} food, under ${ATOLL_FOOD_FLOOR}`, log));
    }
    if (inAway(snap.tile) && ['scanBank', 'withdraw', 'deposit', 'buy'].includes(step.kind)) {
        return leg('Monkey Madness: back from the islands', stage, leaveIslands);
    }
    return step;
}

function decideStage(snap: QuestSnapshot, progress: QuestProgress): QuestStep {
    const stage = progress.stage;
    const flags = progress.flags ?? new Set<string>();
    const needBones = stage <= MM_STAGE.ITEMS && !flags.has(MM_FLAG.REMAINS) && !owned(snap, MM_OBJ.MONKEY_BONES);
    const onKaramja = inKaramja(snap.tile);
    const bonesOnTheWay = onKaramja && needBones && (snap.freeSlots ?? 0) > 0 && (failures.get(`Monkey Madness: a Karamja monkey's bones@${stage}`) ?? 0) === 0;
    switch (stage) {
        case MM_STAGE.NOT_STARTED:
            return packRoom(snap, 1, "King Narnode's Royal Seal") ?? leg('Monkey Madness: King Narnode', stage, startQuest);
        case MM_STAGE.SHIPYARD: {
            if (bonesOnTheWay) return leg("Monkey Madness: a Karamja monkey's bones", stage, monkeyBones);
            if (held(snap, MM_OBJ.SEAL) === 0 && !inShipyard(snap.tile)) {
                if (banked(snap, MM_OBJ.SEAL) > 0) return withdraw(MM_OBJ.SEAL);
                if (!snap.bankKnown) return { kind: 'scanBank' };
                return packRoom(snap, 1, "King Narnode's spare Royal Seal") ?? leg('Monkey Madness: a spare Royal Seal', stage, narnodeSeal);
            }
            return packRoom(snap, 2, "King Narnode's orders and the monkey's bones") ?? leg("Monkey Madness: the shipyard's gate and Caranock", stage, shipyard);
        }
        case MM_STAGE.REPORT_NARNODE:
            if (bonesOnTheWay) return leg("Monkey Madness: a Karamja monkey's bones", stage, monkeyBones);
            return packRoom(snap, 1, "King Narnode's orders") ?? leg('Monkey Madness: the report to King Narnode', stage, narnodeTalk);
        case MM_STAGE.ORDERS:
            if (held(snap, MM_OBJ.ORDERS) === 0) {
                if (banked(snap, MM_OBJ.ORDERS) > 0) return withdraw(MM_OBJ.ORDERS);
                return packRoom(snap, 1, "King Narnode's orders") ?? leg('Monkey Madness: the orders again', stage, narnodeTalk);
            }
            return leg("Monkey Madness: Daero's briefing", stage, daeroBrief);
        case MM_STAGE.DAERO_BRIEF:
            return leg("Monkey Madness: Daero's briefing", stage, daeroBrief);
        case MM_STAGE.HANGAR_INTRO:
            return inHangarOld(snap.tile) ? leg('Monkey Madness: Daero in the hangar', stage, hangarTalk) : leg("Monkey Madness: Daero's blindfold", stage, toHangar);
        case MM_STAGE.REINIT:
            return inHangarOld(snap.tile) ? leg('Monkey Madness: the reinitialisation puzzle', stage, reinit) : leg("Monkey Madness: Daero's blindfold", stage, toHangar);
        case MM_STAGE.FLY:
        case MM_STAGE.CRASH_ISLAND: {
            if (inCrashIsland(snap.tile)) return leg('Monkey Madness: Crash Island', stage, crash);
            if (onAtoll(snap.tile)) return leg('Monkey Madness: Garkor', stage, log => garkorLeg(false, log));
            const why = snapUnfit(snap);
            if (why) return waitStep(why);
            const kit = atollKitStep(snap, GOLD, { reserve: 2, why: 'the glider south' });
            if (kit) return kit;
            return inHangarNew(snap.tile) ? leg("Monkey Madness: Waydar's glider", stage, fly) : leg("Monkey Madness: Daero's blindfold", stage, toHangar);
        }
        case MM_STAGE.GARKOR:
            return atollTrip(snap, stage, GOLD, { reserve: 2, why: 'Garkor' }, leg('Monkey Madness: Garkor', stage, log => garkorLeg(false, log)));
        case MM_STAGE.ZOOKNOCK:
            return decideZooknock(snap, stage, flags);
        case MM_STAGE.ITEMS:
            return decideItems(snap, stage, flags);
        case MM_STAGE.DISGUISE:
        case MM_STAGE.AWOWOGEI:
        case MM_STAGE.ZOO: {
            const disguise = disguiseStep(snap, stage);
            if (disguise) return disguise;
            const spent = spentDeposit(snap);
            if (spent) return spent;
            if (stage === MM_STAGE.ZOO) return zooStep(snap, stage);
            const onIt = stage === MM_STAGE.DISGUISE
                ? leg('Monkey Madness: Garkor sees the disguise', stage, disguiseLeg)
                : leg('Monkey Madness: Awowogei', stage, audienceLeg);
            return atollTrip(snap, stage, [], { why: stage === MM_STAGE.DISGUISE ? 'Garkor sees the disguise' : 'Awowogei' }, onIt);
        }
        case MM_STAGE.GARKOR_PLAN:
            return atollTrip(snap, stage, [], { reserve: 1, why: "Garkor's plan" }, leg("Monkey Madness: Garkor's plan", stage, log => garkorLeg(true, log)));
        case MM_STAGE.DEMON: {
            const why = snapUnfit(snap);
            if (why && !inArena(snap.tile)) return waitStep(why);
            return demonStep(snap, stage);
        }
        case MM_STAGE.REPORT:
        case MM_STAGE.REWARD:
        case MM_STAGE.TRAINING:
            if (inAway(snap.tile)) return leg('Monkey Madness: home from the arena', stage, leaveIslands);
            // Why: mm_narnode.rs2's reward says "You don't have enough space" under three free slots.
            return packRoom(snap, 3, "King Narnode's coins and diamonds") ?? leg("Monkey Madness: King Narnode's reward", stage, finish);
        case MM_STAGE.COMPLETE:
            return { kind: 'done' };
    }
    return waitStep(`Monkey Madness stage ${stage} is not one this module knows`);
}

export function decideMonkeyMadness(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    if (snap.journal === 'notStarted') {
        const why = snapUnfit(snap);
        if (why) return waitStep(why);
        return atollSafe(snap, decideStage(snap, { stage: MM_STAGE.NOT_STARTED, flags: new Set() }));
    }
    if (!snap.progress) return waitForJournal();
    return atollSafe(snap, decideStage(snap, snap.progress));
}

const ISLANDS: QuestPocket = { name: "Monkey Madness's hangars and islands", contains: inAway, leave: leaveIslands };
const ZOO_CAGE: QuestPocket = { name: "Ardougne zoo's monkey cage", contains: inZooCage, leave: leaveZooCage };

export const monkeymadness: QuestModule = {
    record: questRecord('mm'),
    bank: 'nearest',
    ownsInventory: true,
    readProgress: readMonkeyMadnessProgress,
    decide: decideMonkeyMadness,
    // Why: the atoll's every foe is a crowd, so a leg walks on under its prayer or teleports off rather than fighting back.
    autoRetaliate: false,
    sustain: { foods: QUEST_RATIONS, eatBelowHp: 0.6 },
    pockets: [ISLANDS, ZOO_CAGE],
    exit: leaveIslands,
    toolIds: MM_TOOLS,
    spent: snap => {
        const stage = snap.progress?.stage ?? 0;
        const out: number[] = [];
        if (stage > MM_STAGE.SHIPYARD) out.push(MM_OBJ.SEAL);
        if (stage > MM_STAGE.ORDERS) out.push(MM_OBJ.ORDERS);
        if (stage >= MM_STAGE.DISGUISE && owned(snap, MM_OBJ.AMULET) && owned(snap, MM_OBJ.GREEGREE)) out.push(...MM_SPENT);
        return [...new Set(out)];
    },
    // Why: chapter 2's work and chapter 3's disguise and captive are made once each, and another quest's junk list holds some of them.
    keepFromDrop: [MM_OBJ.ENCHANTED_BAR, MM_OBJ.BACKPACK_MONKEY, MM_OBJ.AMULET, MM_OBJ.AMULET_UNSTRUNG, MM_OBJ.TALISMAN, MM_OBJ.GREEGREE, MM_OBJ.SIGIL,
        MM_OBJ.DENTURES, MM_OBJ.MOULD, MM_OBJ.MONKEY_BONES],
    warnReadiness: () => unfit({
        prayer: Skills.level('prayer'), ranged: Skills.level('ranged'), magic: Skills.level('magic'), hitpoints: Skills.level('hitpoints'),
        defence: Skills.level('defence')
    }),
    observe: snap => [
        `mm: stage ${snap.progress?.stage ?? '?'} flags [${[...(snap.progress?.flags ?? [])].join(' ')}] at ${snap.tile ? `${snap.tile.x},${snap.tile.z},${snap.tile.level}` : '?'}`,
        `mm: food ${carriedRations(snap)}, prayer doses ${prayerDoses(snap.invIds)} (${PRAYER_POTION_IDS.map(id => held(snap, id)).join('/')}), free ${snap.freeSlots ?? '?'}`
    ]
};

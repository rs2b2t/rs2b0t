import { QUEST_RATIONS } from '../../food.js';
import { Reachability } from '../../../../../event/webwalk/geometry/Reachability.js';
import { Skills } from '../../../../skills/Skills.js';
import { customStep as custom, waitForJournal, waitStep } from '../../engine/questSteps.js';
import { questRecord } from '../../data/quests.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { UP_ITEM, UP_LOC, UP_TILE, carried, held, inCrevasse, inDwarvesCave, inPassCavern, insideIbanTemple, insideWitchHouse, pastGridTile, upassArea, worn, type UpassArea } from './areas.js';
import { UP_FLAG, UP_STAGE, readUpassProgress } from './journal.js';
import {
    armFireArrow,
    crossToWest,
    enterCave,
    getDampCloth,
    crossToEast,
    leavePass,
    leaveWithKoftik,
    returnAcrossBridge,
    reportToLathas,
    makeFireArrow,
    meetKoftik,
    shootGuiderope,
    startQuest
} from './bridge.js';
import { sweepOrbs } from './area1.js';
import { climbUnicornTunnel, climbWell, eastOfChasm, onShelf } from '../regicide/pass.js';
import { crossGrid } from './grid.js';
import { PASS_EAT_BELOW_HP } from './health.js';
import { climbOutOfCrevasse, ROLL_TRIES } from './pass.js';
import {
    badgesHeld,
    crossTheTemple,
    enterMainCavern,
    crushUnicorn,
    takeRailing,
    takeUnicornHorn,
    returnThroughUnicornTunnel
} from './area2.js';
import {
    ascendFromDwarves,
    askKlank,
    askNilhoof,
    buyMeals,
    catchCat,
    descendToDwarves,
    distractWitch,
    leaveWitchHouse,
    lootWitchChest,
    mealsDue,
    reclaimDoll,
    wearGauntlets
} from './cavern.js';
import {
    amuletsHeld,
    burnTomb,
    fillBrew,
    killDemon,
    killKalrag,
    openIbanDoor,
    openSealedChest,
    rubAshes,
    rubDove,
    rubShadow,
    searchCages,
    takeGauntlets,
    throwDoll
} from './doll.js';
import { OUT_OF_CAGES, TO_RAILINGS, outstandingCrossing, takeNextCrossing } from './railings.js';
import { bowCarried, bowWorn, bridgeDeposit, drawGear, emptyBowWorn, fromBank, kitShortfall, meleeCarried, plannedGearIds, sourceKit, usableBows, wearGear } from './supplies.js';

function flag(snap: QuestSnapshot, name: string): boolean {
    return snap.progress?.flags.has(name) ?? false;
}

/** Everything the pass needs, drawn and worn while a bank is still reachable. */
function outfit(snap: QuestSnapshot, area: UpassArea, reentry = false): QuestStep | null {
    return area === 'mainland' ? sourceKit(snap, reentry) ?? wearGear(snap) : null;
}

// Why: Koftik and the cave mouth are inside West Ardougne, which the navigator has no edge into; the wall is only crossed through the Plague City sewer with the kit already packed.
function inWest(snap: QuestSnapshot, area: UpassArea, step: QuestStep): QuestStep {
    if (area === 'westardougne') {
        return step;
    }
    return readyToDescend(snap) ?? custom('cross the wall into West Ardougne', crossToWest);
}

// Why: the cave mouth is the last point with a bank behind it, so a pack short of the kit stops here and says what's missing.
function readyToDescend(snap: QuestSnapshot, reentry = false): QuestStep | null {
    const missing = kitShortfall(snap, reentry);
    // Why: 3 paladins at level 62, 3 demons and Kalrag stand between the bridge and the end, with no bank past the cave mouth, so the fire arrow's bow alone can't win it.
    if (!meleeCarried(snap)) {
        missing.push('a melee weapon (the paladins, the demons and Kalrag), have none');
    }
    return missing.length === 0 ? null : waitStep(`not equipped for the pass: ${missing.join('; ')}`);
}

function bridgeRoom(snap: QuestSnapshot, area: UpassArea, slots: number): QuestStep | null {
    if (snap.freeSlots === undefined || snap.freeSlots >= slots) return null;
    const armour = drawGear(snap, 'armour');
    if (armour) return armour;
    const deposit = snap.stage === UP_STAGE.SPOKEN_KOFTIK ? bridgeDeposit(snap, slots) : null;
    if (deposit && area === 'mainland') return deposit;
    if (deposit && area === 'westardougne') return custom('return to East Ardougne for pass supplies', crossToEast);
    if (deposit && area === 'area1' && eastOfChasm(snap.tile ?? null)) {
        return custom('leave the underground pass to make room for the fire arrow', leavePass);
    }
    return waitStep(`need ${slots} free slot(s) for the bridge fire arrow`);
}

function bridgeLeg(snap: QuestSnapshot, area: UpassArea): QuestStep {
    const lit = carried(snap, UP_ITEM.LIT_ARROW) > 0;
    if ((lit || flag(snap, UP_FLAG.ARROW_PARTS)) && !bowCarried(snap)) {
        if (area === 'area1' && eastOfChasm(snap.tile ?? null)) return custom('leave the underground pass for a usable bow', leavePass);
        if (area === 'westardougne') return custom('return to East Ardougne for pass supplies', crossToEast);
    }
    const needsCloth = held(snap, UP_ITEM.DAMP_CLOTH) === 0;
    const wrapping = !lit && held(snap, UP_ITEM.UNLIT_ARROW) === 0;
    if (wrapping) {
        // Why: make_clotharrow checks for space before consuming the cloth unless this is the last arrow.
        const room = bridgeRoom(snap, area, Number(needsCloth) + Number(held(snap, UP_ITEM.BRONZE_ARROW) > 1));
        if (room) return room;
    }
    if (area === 'mainland' || area === 'westardougne') {
        // Why: the kit is checked here too, since a pack that lost something inside West Ardougne would walk into a one-way dungeon without it.
        return outfit(snap, area) ?? readyToDescend(snap) ?? inWest(snap, area, custom('enter the underground pass', enterCave));
    }
    if (area !== 'area1') {
        return waitStep(`bridge leg reached from ${area}`);
    }
    if (!lit) {
        if (wrapping && needsCloth) return custom('take the damp cloth from Koftik', getDampCloth);
        return custom('wrap and light a fire arrow', makeFireArrow);
    }
    if (!worn(snap, UP_ITEM.LIT_ARROW) || !bowWorn(snap)) {
        return custom('wield the bow and the lit arrow', log => armFireArrow(log, usableBows(snap.ranged)));
    }
    return custom('fire the lit arrow at the bridge stay rope', shootGuiderope);
}

// Why: all 4 orbs are gathered before any is burned, because the furnace sits between the grid and the well and a per-orb round trip crosses the spear-trap corridor 4 times.
function orbLeg(snap: QuestSnapshot): QuestStep {
    if (!pastGridTile(snap.tile)) {
        // Why: the crossing walks itself to the grid lip first, and the rope swing onto that shelf is in travelTo's vocabulary, so the caller doesn't pick seams.
        return custom('cross the spiked grid with the journal held open', crossGrid);
    }
    // Why: one step for the sweep. A burned orb has left the pack and reads as never collected, and no site hands over a second, so a per-site decide cycle picks the same site forever. The step keeps its own tally.
    return custom('take and burn the four orbs, then climb the well', sweepOrbs);
}

let ledgeFalls = 0;

// Why: stages 3 and 4 are one leg because the journal can't tell them apart, both print "I must work my way deeper into these caverns" and differ only in which line is struck through. The horn is what the snapshot can see, so it ends the step.
function unicornLeg(snap: QuestSnapshot, area: UpassArea): QuestStep {
    if (held(snap, UP_ITEM.UNICORN_HORN) > 0 || badgesHeld(snap) > 0) {
        return paladinLeg();
    }
    if (snap.tile?.level === 0) {
        const flood = { adjacentOk: false, maxSteps: 2000 };
        const back = UP_TILE.UNICORN_TUNNEL_RETURN;
        if (back.distanceTo(snap.tile) <= 2) {
            return custom('return through the unicorn tunnel', returnThroughUnicornTunnel);
        }
        if (UP_TILE.UNICORN_CAGE.distanceTo(snap.tile) <= 24 && Reachability.canReach(UP_TILE.UNICORN_CAGE, flood)) {
            return custom('search the crushed cage for the unicorn horn', takeUnicornHorn);
        }
    }
    if (area !== 'area2') return paladinLeg();
    if (held(snap, UP_ITEM.RAILING) === 0) {
        // Why: 6 crossings stand between the well's corridor and that cage, and the engine recognises "the same step" by description alone, so one step for all of them never resets the attempt counter and the watchdog parks it. Each crossing is its own step.
        const next = outstandingCrossing();
        if (next !== null) {
            const step = custom(`cross ${next.what}`, log => takeNextCrossing(log, TO_RAILINGS, () => {
                ledgeFalls++;
                if (ledgeFalls <= ROLL_TRIES) step.progressAt = Date.now();
            }));
            return step;
        }
        return custom('search the cage bars for a loose railing', takeRailing);
    }
    return custom('crush the unicorn and take its horn', crushUnicorn);
}

// Why: the way back up to the paladins' shelf is the unicorn tunnel at the south end of the second cavern; the mud pile climbs into the orb corridor behind every trap already crossed. The tunnel is one of travelTo's seams, so walking is enough.
// Why: the crests, the well and the doors are one step, because the well eats the crests and the journal never says so, so a snapshot can't tell "not killed yet" from "already fed".
function paladinLeg(): QuestStep {
    const step = custom('take the crests, feed the well and pass the temple doors', log => crossTheTemple(log, step));
    return step;
}

function dwarfLeg(area: UpassArea): QuestStep {
    if (!inDwarvesCave(area)) {
        return custom('climb down the wall tunnel to the dwarves', descendToDwarves);
    }
    return custom('ask Nilhoof about the way through', askNilhoof);
}

function ibanDoorStep(): QuestStep {
    const step = custom("open Iban's temple doors", log => openIbanDoor(log, step));
    return step;
}

function witchLeg(snap: QuestSnapshot, area: UpassArea): QuestStep {
    if (inDwarvesCave(area)) {
        return held(snap, UP_ITEM.TINDERBOX) === 0
            ? custom('take a tinderbox from Klank', askKlank)
            : custom('climb back up out of the dwarves cave', ascendFromDwarves);
    }
    // Why: the knock takes the cat and the journal never records it, so "no cat, no doll" reads the same before and after the knock. Only the knock leaves you at her door, so the tile tells them apart.
    // Why: 3 steps because the engine recognises "the same step" by description alone, and the walk to the cat is 56 tiles across 4 bridges. Each part names itself so finishing one resets the count.
    const at = snap.tile;
    const atHerDoor = at !== undefined && at !== null && at.level === UP_TILE.WITCH_DOOR.level
        && Math.max(Math.abs(at.x - UP_TILE.WITCH_DOOR.x), Math.abs(at.z - UP_TILE.WITCH_DOOR.z)) <= 6;
    if (!atHerDoor && held(snap, UP_ITEM.WITCH_CAT) === 0) {
        return custom('catch the witches cat', catchCat);
    }
    if (held(snap, UP_ITEM.WITCH_CAT) > 0) {
        return custom("knock on Kardia's door with the cat", distractWitch);
    }
    return custom("open Kardia's chest and take the doll", lootWitchChest);
}

// Why: the 4 elements are ordered by where they are: ashes and blood hang off the 2 wall tunnels, shadow and conscience off the level-1 platforms, so each tunnel is used once.
function dollLeg(snap: QuestSnapshot, area: UpassArea): QuestStep {
    if (held(snap, UP_ITEM.ASHES) > 0) {
        return custom("rub Iban's ashes into the doll", rubAshes);
    }
    if (held(snap, UP_ITEM.SHADOW) > 0) {
        return custom("pour Iban's shadow over the doll", rubShadow);
    }
    if (held(snap, UP_ITEM.DOVE) > 0) {
        return custom("crumble Iban's dove into the doll", rubDove);
    }
    // Why: the 4 elements sit in 4 pockets joined by one-way tunnels, so each names the pocket it needs and the step that gets there.
    if (!flag(snap, UP_FLAG.ASHES_ON_DOLL)) {
        // Why: the camp and Kalrag's cave are one pocket, so a resume on her side is already down here; naming only the camp sends it back down a tunnel it's standing below.
        if (!inDwarvesCave(area)) {
            return custom('climb down the wall tunnel to the dwarves', descendToDwarves);
        }
        if (held(snap, UP_ITEM.GAUNTLETS) === 0) {
            return custom("take Klank's gauntlets", takeGauntlets);
        }
        return held(snap, UP_ITEM.DWARF_BREW) === 0
            ? custom('fill the bucket with dwarf brew', fillBrew)
            : custom("soak and burn Iban's tomb", burnTomb);
    }
    // Why: the collision pack floods the dwarf camp, Iban's tomb, Kalrag and both wall-tunnel exits into one pocket, so take the blood while already down here. Kalrag only gives it with the doll in the pack and the stage still `found`.
    if (inDwarvesCave(area)) {
        if (mealsDue(snap)) {
            return custom('buy food from Kamen', buyMeals);
        }
        if (flag(snap, UP_FLAG.BLOOD_ON_DOLL)) return custom('climb back up out of the dwarves cave', ascendFromDwarves);
        const step = custom('kill Kalrag with the doll in hand', log => killKalrag(log, step));
        return step;
    }
    if (!flag(snap, UP_FLAG.DOVE_ON_DOLL)) {
        return held(snap, UP_ITEM.GAUNTLETS) > 0 && !worn(snap, UP_ITEM.GAUNTLETS)
            ? custom("wear Klank's gauntlets", wearGauntlets)
            : custom('search the soulless cages for the dove', searchCages);
    }
    if (!flag(snap, UP_FLAG.SHADOW_ON_DOLL)) {
        if (amuletsHeld(snap) >= 3) return custom('open the sealed chest for the shadow', openSealedChest);
        const step = custom('kill a demon for its amulet', log => killDemon(log, step));
        return step;
    }
    if (!flag(snap, UP_FLAG.BLOOD_ON_DOLL)) {
        return custom('climb down the wall tunnel to the dwarves', descendToDwarves);
    }
    return ibanDoorStep();
}

// Why: the temple throws you into the second cavern, which has no walkable way up; Koftik's dialogue is the transport, so the walk out is 4 steps keyed on where the last one landed.
function finishLeg(area: UpassArea): QuestStep {
    switch (area) {
        case 'area2':
            return custom('find Koftik and let him lead the way out', leaveWithKoftik);
        case 'area1':
            return custom('leave the underground pass', leavePass);
        case 'westardougne':
            return custom('cross the wall back into East Ardougne', crossToEast);
        case 'mainland':
            return custom('report to King Lathas', reportToLathas);
        default:
            return waitStep(`thrown out of Iban's temple into ${area}`);
    }
}

function reentryStep(snap: QuestSnapshot, area: UpassArea, stage: number): QuestStep | null {
    if (area === 'mainland' || area === 'westardougne') {
        const short = readyToDescend(snap, true);
        if (short) {
            return area === 'mainland' ? outfit(snap, area, true) ?? short : custom('return to East Ardougne for pass supplies', crossToEast);
        }
        return area === 'mainland' ? custom('cross the wall into West Ardougne', crossToWest)
            : custom('enter the underground pass', enterCave);
    }
    if (area === 'area1') {
        if (!pastGridTile(snap.tile)) return custom('cross the spiked grid', crossGrid);
        if (stage >= UP_STAGE.ENTERED_SECOND_AREA && !onShelf(snap.tile ?? null)) return custom('climb the well into the second cavern', climbWell);
        if (stage >= UP_STAGE.ENTERED_MAIN_AREA) return custom('pass the unlocked temple doors', enterMainCavern);
    }
    if (inCrevasse(snap.tile)) {
        return custom('climb out of the rope swing crevasse', climbOutOfCrevasse);
    }
    if (area === 'gridpit' && snap.tile && UP_TILE.GRID_PIT.distanceTo(snap.tile) <= 2) {
        return custom('climb out of the pit and cross the spiked grid', crossGrid);
    }
    if (stage >= UP_STAGE.ENTERED_MAIN_AREA && (area === 'area2' || area === 'gridpit')) {
        const crossing = outstandingCrossing(OUT_OF_CAGES);
        return crossing ? custom(`cross ${crossing.what}`, log => takeNextCrossing(log, OUT_OF_CAGES))
            : custom('take the unicorn tunnel to the temple shelf', climbUnicornTunnel);
    }
    return null;
}

function stageStep(snap: QuestSnapshot, area: UpassArea, stage: number): QuestStep {
// Why: The doll chest pocket's only exit is absent from the nav pack, so leave it explicitly.
    if (insideWitchHouse(snap.tile)) {
        return custom("let yourself out of Kardia's house", leaveWitchHouse);
    }
    // Why: Keep the bow equipped through the rope shot and reserve inventory space for the orb sweep; equip melee gear only after the robe-only door.
    const underway = stage >= UP_STAGE.PASSED_BRIDGE && stage < UP_STAGE.DEFEATED_IBAN;
    if (underway && area === 'area1' && snap.tile) {
        const east = eastOfChasm(snap.tile);
        if (!held(snap, UP_ITEM.ROPE) && !pastGridTile(snap.tile)) {
            const { x, z } = snap.tile;
            const betweenRockslides = x >= 2458 && x <= 2480 && z >= 9704 && z <= 9712;
            if (east || betweenRockslides) return custom('leave the underground pass for rope', leavePass);
            if (x <= UP_TILE.ROCKSWING_WEST.x) return custom('pull the bridge lever to return for rope', returnAcrossBridge);
        }
        if (east) return bridgeLeg(snap, area);
    }
    const bare = flag(snap, UP_FLAG.DOLL_COMPLETE) && stage < UP_STAGE.DEFEATED_IBAN;
    const gear = stage >= UP_STAGE.PASSED_BRIDGE && !bare ? drawGear(snap) : null;
    if (gear) {
        return gear;
    }
    const needsDoll = (stage === UP_STAGE.FOUND_DOLL || stage === UP_STAGE.CONFRONTED_IBAN) && held(snap, UP_ITEM.DOLL) === 0;
    if (needsDoll && area === 'mainland' && snap.bankKnown && (snap.freeSlots ?? 1) > 0) {
        const draw = fromBank(snap, UP_ITEM.DOLL, 1);
        if (draw) return draw;
    }
    if (underway) {
        const entry = reentryStep(snap, area, stage);
        if (entry) return entry;
    }
    switch (stage) {
        case UP_STAGE.NOT_STARTED:
            return outfit(snap, area)
                ?? (flag(snap, UP_FLAG.STARTED)
                    ? inWest(snap, area, custom('meet Koftik at the cave mouth', meetKoftik))
                    : custom('ask King Lathas about the mountains', startQuest));
        case UP_STAGE.SPOKEN_KOFTIK:
            return bridgeLeg(snap, area);
        case UP_STAGE.PASSED_BRIDGE:
            return orbLeg(snap);
        case UP_STAGE.ENTERED_SECOND_AREA:
        case UP_STAGE.KILLED_UNICORN:
            return unicornLeg(snap, area);
        case UP_STAGE.ENTERED_MAIN_AREA:
            return dwarfLeg(area);
        case UP_STAGE.SPOKEN_NILHOOF:
            return witchLeg(snap, area);
        case UP_STAGE.FOUND_DOLL:
        case UP_STAGE.CONFRONTED_IBAN:
            if (needsDoll) {
                return inDwarvesCave(area)
                    ? custom('reclaim the doll from Nilhoof', reclaimDoll)
                    : custom('climb down the wall tunnel to the dwarves', descendToDwarves);
            }
            if (flag(snap, UP_FLAG.DOLL_COMPLETE)) {
                if (inDwarvesCave(area)) {
                    return mealsDue(snap) ? custom('buy food from Kamen', buyMeals)
                        : custom('climb back up out of the dwarves cave', ascendFromDwarves);
                }
                if (insideIbanTemple(snap.tile)) return custom('throw the doll into the pit of the damned', throwDoll);
                const needsRobes = !carried(snap, UP_ITEM.ZAM_TOP) || !carried(snap, UP_ITEM.ZAM_BOTTOM);
                const weapon = needsRobes && emptyBowWorn(snap) ? drawGear(snap, 'weapon') : null;
                return weapon ?? ibanDoorStep();
            }
            return dollLeg(snap, area);
        case UP_STAGE.DEFEATED_IBAN:
            return finishLeg(area);
        default:
            return waitStep(`Underground Pass stage ${stage} is not implemented`);
    }
}

export function decide(snap: QuestSnapshot): QuestStep {
    if (snap.journal === 'unknown') {
        return waitForJournal();
    }
    const area = upassArea(snap.tile);
    if (area === 'unknown') {
        return waitStep('player location unavailable');
    }
    if (snap.journal === 'complete' || (snap.stage ?? -1) >= UP_STAGE.COMPLETE) {
        return { kind: 'done' };
    }
    if (snap.stage === undefined) {
        return waitStep('Underground Pass journal stage unavailable');
    }
    return stageStep(snap, area, snap.stage);
}

export const upass: QuestModule = {
    onStart: () => { ledgeFalls = 0; },
    resumeAt: inPassCavern,
    travelArea: tile => {
        if (UP_TILE.ARDOUGNE_BANK.distanceTo(tile) <= 2) return 'ardougneBank';
        if (UP_TILE.LEDGE_LANDING.equals(tile)) return 'ledge-landing';
        const railing = TO_RAILINGS.find(step => step.loc === UP_LOC.RAILINGS_HARD && step.lands.equals(tile));
        if (railing) return railing.what;
        const area = upassArea(tile);
        if (area !== 'area1' || !pastGridTile(tile)) return area;
        return onShelf(tile) ? 'temple-shelf' : 'orb-corridor';
    },
    record: questRecord('upass'),
    pray: { protect: 'melee', potions: 2 },
    bank: UP_TILE.ARDOUGNE_BANK,
    fullBankTools: plannedGearIds,
    ownsInventory: true,
    readProgress: readUpassProgress,
    // Why: the corridor traps are timer damage on chokepoint tiles, and avoiding those tiles deletes 4 of the 6 routes through the orb corridor because the traps sit in the only walkable squares, so the eat threshold is high.
    sustain: { foods: QUEST_RATIONS, eatBelowHp: PASS_EAT_BELOW_HP },
    // Why: `upass_ledge` rolls `stat_random(agility, 10, 260)`, and a fall lands back on the cage side of the lock and the dig.
    warnReadiness: () => {
        const agility = Skills.level('agility');
        return agility < 50
            ? `Agility ${agility}: the ledge out of the cages fails about half the time at 50 and two times in three at 30, `
                + 'and each fall costs 5 hitpoints and the cage lock and the dig over again.'
            : null;
    },
    decide
};

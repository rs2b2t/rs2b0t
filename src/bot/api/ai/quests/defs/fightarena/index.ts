import { customStep as custom, journalStep, talkTo, waitStep } from '../../engine/questSteps.js';
import { questFoodNames, rationLoadout } from '../../food.js';
import { foodForms } from '../../../../combat/food.js';
import { prepareStrikeStaff, prepareStrikes, STRIKE_RUNES, STRIKE_STAVES } from '../../strike.js';
import { Traversal } from '../../../../walking/Traversal.js';
import { talkStrict, type NpcStop } from '../../exec/primitives.js';
import { wornId as worn } from '../../engine/snapshotItems.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { selectTieredGear } from '../../tieredGear.js';
import { questRecord } from '../../data/quests.js';
import { BIO_ITEM } from '../biohazard/areas.js';
import { DEATH_ITEM } from '../deathplateau/areas.js';
import { HD_ID } from '../horror/areas.js';
import { FEED_OBJ, JACKET_OBJ, TROUSERS_OBJ } from '../sheepherder/areas.js';
import { FA_NPC, FA_OBJ, FA_TILE, pocketOf, type FaPocket } from './areas.js';
import { FA_FIGHT } from './fights.js';
import { FA_STAGE, readFightArenaStage } from './journal.js';
import {
    enterArenaByDoor2,
    enterArenaByGuard,
    enterBuilding,
    fightWithRelease,
    fleeArena,
    leaveBuilding,
    roomForBrew,
    searchChest,
    talkAndLand,
    talkById,
    unlockJeremy,
    unwearable,
    wearKhazard
} from './legs.js';

const LADY_SERVIL: NpcStop = {
    npc: 'Lady Servil',
    anchor: FA_TILE.LADY_SERVIL,
    leash: 8,
    prefer: ['Can I help you?', 'Yes']
};

const held = (snap: QuestSnapshot, id: number): boolean => (snap.invIds?.get(id) ?? 0) > 0;
const disguised = (snap: QuestSnapshot): boolean => worn(snap, FA_OBJ.HELMET) || worn(snap, FA_OBJ.ARMOUR);

// Why: door1 lets one piece through, but the drunk guard's `~wearing_khazard_armour` wants both, so half a disguise loops at him forever.
const hasBoth = (snap: QuestSnapshot): boolean =>
    (held(snap, FA_OBJ.HELMET) || worn(snap, FA_OBJ.HELMET))
    && (held(snap, FA_OBJ.ARMOUR) || worn(snap, FA_OBJ.ARMOUR));

const CHEST = custom('search the guards\' chest', searchChest);
const WEAR_DISGUISE = custom('wear the Khazard disguise', wearKhazard);
const ENTER_BUILDING = custom('enter the arena building', enterBuilding);
const LEAVE_BUILDING = custom('leave the arena building', leaveBuilding);
const ENTER_ARENA = custom('enter the arena', enterArenaByDoor2);
const KNOCK_FOR_GUARD = custom('knock for the arena guard', enterArenaByGuard);
const UNLOCK_JEREMY = custom('unlock Jeremy\'s cell', unlockJeremy);
const FLEE = custom('run from General Khazard', fleeArena);
const SUPPLY_KEEP = ['khazard helmet', 'khazard armour', 'khazard cell keys', 'khali brew', ...STRIKE_STAVES];

const DRUNK_GUARD = custom('talk to the drunk guard', log =>
    talkById(FA_NPC.DRUNK_GUARD, ['Do you still fancy a drink?', 'Yes'], log, FA_TILE.DRUNK_GUARD));
const CUTSCENE_MS = 60_000;

const HENGRAD = custom('talk to Hengrad', log =>
    talkAndLand(FA_NPC.HENGRAD, 'arena', CUTSCENE_MS, log));
const ASK_SERVILS = custom('ask the Servils about Khazard', log => talkById(FA_NPC.JEREMY_ARENA, [], log));
const RELEASE_BEAST = custom('ask Justin what comes next', log =>
    talkAndLand(FA_NPC.JUSTIN, 'prisonCell', CUTSCENE_MS, log));

// Why: the barman runs no shop, and an unmatched option buys a beer by mistake.
const BUY_BREW = custom('buy a Khali brew', async log => {
    if (!(await Traversal.walkResilient(FA_TILE.BARMAN, { radius: 3, attempts: 4, timeoutMs: 180_000, log }))) {
        return false;
    }
    if (!(await roomForBrew(log))) {
        return false;
    }
    return talkStrict('Khazard barman', ['I\'d like a Khali brew please.'], log);
});

// Why: `jeremy_servil_arena` is the one who queues the ogre, and Justin is the one who opens the scorpion's and Bouncer's gates.
const FIGHT_OGRE = custom(`fight ${FA_FIGHT.ogre.what}`, log =>
    fightWithRelease(FA_FIGHT.ogre, FA_NPC.JEREMY_ARENA, log));
const FIGHT_SCORPION = custom(`fight ${FA_FIGHT.scorpion.what}`, log =>
    fightWithRelease(FA_FIGHT.scorpion, FA_NPC.JUSTIN, log));
const FIGHT_BOUNCER = custom(`fight ${FA_FIGHT.bouncer.what}`, log =>
    fightWithRelease(FA_FIGHT.bouncer, FA_NPC.JUSTIN, log));

// Why: the queue keeps its gear banked between quests, so a bot that walks in wearing nothing punches a level-137 dog for 116 hitpoints.
// Why: Bouncer's damagetype is stab and its defences are flat, so a scimitar is as good as anything and faster than a two-hander.
// Why: chainbody outranks platebody because rune plate wants Dragon Slayer complete and refuses in silence.
const KIT_SLOTS = [
    ['scimitar', 'longsword', 'battleaxe', 'mace', 'sword'],
    ['chainbody', 'platebody'],
    ['platelegs', 'plateskirt'],
    ['full helm', 'med helm'],
    ['kiteshield', 'sq shield']
] as const;

/** Every word `KIT_SLOTS` can pick, so the spillover deposit never banks the kit. */
export const KIT_KEEP: readonly string[] = KIT_SLOTS.flat();

/** The best melee kit the account owns for the slots it has not filled. */
export function kitWanted(snap: QuestSnapshot): string[] {
    return selectTieredGear(snap, KIT_SLOTS, unwearable);
}

// Why: the fights are back to back with no bank between the jail and the escape, so the pack carries every meal the quest gets.
const FOOD = 8;
const ARENA_FOODS = ['Lobster', 'Swordfish', 'Shark', 'Tuna'];

function entryFood(snap: QuestSnapshot): QuestStep | null {
    const foods = questFoodNames(ARENA_FOODS).flatMap(foodForms);
    if (foods.some(name => (snap.inv.get(name) ?? 0) > 0)) return null;
    const reserve = [FA_OBJ.HELMET, FA_OBJ.ARMOUR].filter(id => worn(snap, id)).length;
    const target = Math.min(FOOD, (snap.freeSlots ?? 28) - reserve);
    if (target <= 0) return null;
    const bank = FA_TILE.YANILLE_BANK;
    if (!snap.bankKnown) return { kind: 'scanBank', bank };
    const portions = rationLoadout(target, item => foods.includes(item.name.toLowerCase()) ? snap.bankIds?.get(item.id) ?? 0 : 0);
    return portions.length ? { kind: 'withdraw', bank, items: portions.map(({ item, qty }) => ({ ...item, qty })) } : null;
}

function outsideStep(snap: QuestSnapshot, stage: number): QuestStep {
    if (stage <= FA_STAGE.NOT_STARTED || stage >= FA_STAGE.FREED_SERVILS) {
        return talkTo(LADY_SERVIL);
    }
    if (stage < FA_STAGE.DEFEATED_BOUNCER) {
        const staff = prepareStrikeStaff(snap, SUPPLY_KEEP);
        if (staff) return staff;
        const runes = prepareStrikes(snap, SUPPLY_KEEP);
        if (runes) return runes;
        if (stage >= FA_STAGE.GIVEN_KHALI_BREW || held(snap, FA_OBJ.BREW)) {
            const food = entryFood(snap);
            if (food) return food;
        }
    }
    if (stage >= FA_STAGE.SENT_JAIL) {
        return KNOCK_FOR_GUARD;
    }
    if (!hasBoth(snap)) {
        return CHEST;
    }
    if (stage === FA_STAGE.SPOKEN_DRUNKGUARD && !held(snap, FA_OBJ.BREW)) {
        return BUY_BREW;
    }
    if (!disguised(snap)) {
        return WEAR_DISGUISE;
    }
    return ENTER_BUILDING;
}

function buildingStep(snap: QuestSnapshot, stage: number): QuestStep {
    // Why: from stage 9 the arena is entered through the guard at door1, and door2 refuses anyone coming from inside the building.
    if (stage >= FA_STAGE.SENT_JAIL) {
        return LEAVE_BUILDING;
    }
    if (stage >= FA_STAGE.ENTERED_OGRE_FIGHT) {
        return ENTER_ARENA;
    }
    if (stage === FA_STAGE.GIVEN_KHALI_BREW) {
        // Why: a death drops the keys, and the drunk guard hands out a spare set below stage 6.
        if (!held(snap, FA_OBJ.KEYS)) {
            return disguised(snap) ? DRUNK_GUARD : WEAR_DISGUISE;
        }
        return UNLOCK_JEREMY;
    }
    if ((stage === FA_STAGE.SPOKEN_DRUNKGUARD && !held(snap, FA_OBJ.BREW)) || !hasBoth(snap)) {
        return LEAVE_BUILDING;
    }
    if (!disguised(snap)) {
        return WEAR_DISGUISE;
    }
    return DRUNK_GUARD;
}

function arenaStep(_snap: QuestSnapshot, stage: number): QuestStep {
    if (stage >= FA_STAGE.FREED_SERVILS) {
        return FLEE;
    }
    if (stage === FA_STAGE.DEFEATED_BOUNCER) {
        return ASK_SERVILS;
    }
    if (stage === FA_STAGE.DEFEATED_SCORPION) {
        return FIGHT_BOUNCER;
    }
    if (stage === FA_STAGE.SENT_JAIL) {
        return FIGHT_SCORPION;
    }
    if (stage === FA_STAGE.DEFEATED_OGRE) {
        return RELEASE_BEAST;
    }
    return FIGHT_OGRE;
}

export function decide(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) return journal;
    const stage = snap.stage;
    if (stage === undefined) {
        return waitStep('Fight Arena stage unavailable');
    }
    if (stage >= FA_STAGE.COMPLETE) {
        return { kind: 'done' };
    }
    const where: FaPocket = pocketOf(snap.tile);
    if (where === 'jeremyCell') {
        return waitStep('standing inside Jeremy\'s cell — nothing routes out');
    }
    if (where === 'prisonCell') {
        return HENGRAD;
    }
    if (where === 'arena') {
        return arenaStep(snap, stage);
    }
    if (where === 'building') {
        return buildingStep(snap, stage);
    }
    return outsideStep(snap, stage);
}

export const AFTER_HORROR_KEEP = [
    HD_ID.KEY, HD_ID.ZAMORAK_BOOK, FEED_OBJ, JACKET_OBJ, TROUSERS_OBJ,
    BIO_ITEM.MOURNER_KEY.id, BIO_ITEM.DOCTOR_GOWN.id, DEATH_ITEM.CLIMBING_BOOTS.id, 1127, 1079, 1303
] as const;

export const fightarena: QuestModule = {
    autoRetaliate: false,
    record: questRecord('arena'),
    resumeAt: tile => ['arena', 'prisonCell'].includes(pocketOf(tile)),
    pray: { protect: 'melee', potions: 2 },
    bank: FA_TILE.YANILLE_BANK,
    food: FOOD,
    grind: ['Khazard Ogre', 'Khazard Scorpion', 'Bouncer'],
    tools: [...SUPPLY_KEEP, 'coins', ...STRIKE_RUNES, ...KIT_KEEP],
    fullBankKeep: AFTER_HORROR_KEEP,
    foodReady: snap => (snap.stage ?? 0) >= FA_STAGE.DEFEATED_BOUNCER || (prepareStrikeStaff(snap, SUPPLY_KEEP) === null && prepareStrikes(snap) === null),
    readStage: readFightArenaStage,
    sustain: { foods: ARENA_FOODS, eatBelowHp: 0.6 },
    warnReadiness: () => 'Fight Arena ends on Bouncer — level 137, 116 hitpoints, 120 attack and defence',
    decide
};

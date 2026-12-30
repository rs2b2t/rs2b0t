import { customStep as custom, talkTo, waitForJournal, waitStep } from '../../engine/questSteps.js';
import { Quests } from '../../../../ui/questlog/Quests.js';
import { Skills } from '../../../../skills/Skills.js';
import { questRecord } from '../../data/quests.js';
import type { QuestModule, QuestSnapshot, QuestStep } from '../../engine/types.js';
import { guardedTalk } from '../eadgar/travel.js';
import { TROLL_QUEST } from '../trollstronghold/journal.js';
import { AGA_TALK, DUNSTAN_TALK, TENZING_TALK, TR_ITEM, TR_NPC, TR_TILE, UG_START, UG_TALK, onTheWay } from './areas.js';
import { TR_STAGE, readTrollRomanceProgress } from './journal.js';
import {
    ARRG_POTIONS,
    FOOD,
    WAY_POTIONS,
    banked,
    foodHeld,
    foodNames,
    held,
    prepare,
    sledMaterials,
    waxTheSled,
    withdrawOne
} from './supplies.js';
import { WAY_POCKET, atArrgFight, challengeArrg, fetchTrollweiss, leaveWay } from './way.js';

export { TR_STAGE, TROLL_ROMANCE_QUEST, parseTrollRomanceJournal, readTrollRomanceProgress } from './journal.js';

const STRONGHOLD_TRIP = { food: FOOD.STRONGHOLD, potions: 0, jewel: false, carry: [] } as const;

function hasTrollweiss(snap: QuestSnapshot): boolean {
    return held(snap, TR_ITEM.TROLLWEISS) > 0;
}

/** The trip to the plateau: a waxed sled and the food and potion for seven melee hunters. */
function fetchStep(snap: QuestSnapshot): QuestStep {
    return waxTheSled(snap)
        ?? prepare(snap, { food: FOOD.WAY, potions: WAY_POTIONS, jewel: true, carry: [{ item: TR_ITEM.WAXED_SLED, qty: 1 }] })
        ?? custom('fetch the Trollweiss from the plateau', fetchTrollweiss);
}

// Why: Arrg is only out for 500 ticks after the talk, so the fight is offered once per arrival in the arena; a fight that finds nobody leaves the snapshot unchanged and the next pass challenges him again.

/** Challenge Arrg in the stronghold and fight him in the arena. */
function arrgStep(snap: QuestSnapshot): QuestStep {
    if (atArrgFight(snap.tile) && snap.noProgress === 0 && foodHeld(snap) > 0) {
        return {
            kind: 'fight',
            npc: 'Arrg',
            npcId: TR_NPC.ARRG_FIGHT,
            anchor: TR_TILE.ARRG_FIGHT,
            radius: 12,
            budgetMs: 320_000,
            pray: 'melee',
            escape: 'unsafe'
        };
    }
    return prepare(snap, { food: FOOD.ARRG, potions: ARRG_POTIONS, jewel: true, carry: [] })
        ?? custom('challenge Arrg in the stronghold', challengeArrg);
}

export function decide(snap: QuestSnapshot): QuestStep {
    const stage = snap.progress?.stage ?? snap.stage;
    if (snap.journal === 'complete' || (stage ?? 0) >= TR_STAGE.COMPLETE) {
        return { kind: 'done' };
    }
    if (snap.journal === 'unknown') {
        return waitForJournal();
    }
    if (stage === undefined) {
        return waitStep('Troll Romance journal stage unavailable');
    }
    if (stage === TR_STAGE.NOT_STARTED && Quests.status(TROLL_QUEST) !== 'complete') {
        return waitStep('Troll Stronghold must be complete before Troll Romance');
    }

    // Why: the cave and the plateau have no bank and no baked walk out, so up there the only choices are the next leg or the way out.
    if (onTheWay(snap.tile)) {
        const fetching = stage < TR_STAGE.PICKED_TROLLWEISS || (stage === TR_STAGE.PICKED_TROLLWEISS && !hasTrollweiss(snap));
        if (fetching && !hasTrollweiss(snap) && foodHeld(snap) >= FOOD.WAY.floor / 2) {
            return custom('fetch the Trollweiss from the plateau', fetchTrollweiss);
        }
        return custom("leave the ice trolls' mountain", leaveWay);
    }

    switch (stage) {
        case TR_STAGE.NOT_STARTED:
            return prepare(snap, STRONGHOLD_TRIP) ?? guardedTalk(UG_START);
        case TR_STAGE.STARTED:
            return prepare(snap, STRONGHOLD_TRIP) ?? guardedTalk(AGA_TALK);
        case TR_STAGE.AGA_WANTS_TROLLWEISS:
            return talkTo(TENZING_TALK);
        case TR_STAGE.LEARNT_ABOUT_TROLLWEISS:
            return talkTo(DUNSTAN_TALK);
        case TR_STAGE.BRING_DUNSTAN_MATERIALS:
            return sledMaterials(snap) ?? talkTo(DUNSTAN_TALK);
        case TR_STAGE.DUNSTAN_MADE_SLED:
            return waxTheSled(snap) ?? waitStep('the sled is waxed but the journal still reads stage 22');
        case TR_STAGE.WAXED_SLED:
            return fetchStep(snap);
        case TR_STAGE.PICKED_TROLLWEISS:
            // Why: `oploc2,trollromance_rareflowers` hands out another flower after 30, so a lost one is fetched again rather than parked on.
            if (hasTrollweiss(snap)) {
                return prepare(snap, STRONGHOLD_TRIP) ?? guardedTalk(UG_TALK);
            }
            if (banked(snap, TR_ITEM.TROLLWEISS) > 0) {
                return withdrawOne(snap, TR_ITEM.TROLLWEISS);
            }
            return fetchStep(snap);
        case TR_STAGE.DISPOSE_OF_ARRG:
            return arrgStep(snap);
        case TR_STAGE.DEFEATED_ARRG:
            return prepare(snap, STRONGHOLD_TRIP) ?? guardedTalk(UG_TALK);
    }
    return waitStep(`unrecognized Troll Romance stage ${stage}`);
}

function warnTrollRomanceReadiness(): string | null {
    const bits: string[] = [];
    if (Skills.level('agility') < 28) {
        bits.push('Agility 28 is required to slide down the slopes');
    }
    if (Skills.level('prayer') < 43) {
        bits.push('Protect from Melee (Prayer 43) keeps the ice trolls and the level-113 Arrg off');
    }
    const combat = Math.min(Skills.level('attack'), Skills.level('strength'), Skills.level('defence'));
    if (combat < 50 || Skills.level('hitpoints') < 50) {
        bits.push(`combat looks light for the level-113 Arrg (att/str/def≈${combat}, hp=${Skills.level('hitpoints')})`);
    }
    return bits.length > 0 ? `Troll Romance: ${bits.join('; ')}` : null;
}

/** Items done with once the flower is with Ug; until then a lost sled or flower means another trip. */
function spent(snap: QuestSnapshot): readonly number[] {
    const stage = snap.progress?.stage ?? snap.stage ?? 0;
    if (stage < TR_STAGE.DISPOSE_OF_ARRG) {
        return [];
    }
    return [
        TR_ITEM.SLED.id, TR_ITEM.WAXED_SLED.id, TR_ITEM.WAX.id, TR_ITEM.BUCKET_OF_WAX.id, TR_ITEM.SWAMP_TAR.id,
        TR_ITEM.CAKE_TIN.id, TR_ITEM.YEW_LOGS.id, TR_ITEM.MAPLE_LOGS.id, TR_ITEM.IRON_BAR.id, TR_ITEM.ROPE.id
    ];
}

const QUEST_ITEMS = [
    TR_ITEM.SLED, TR_ITEM.WAXED_SLED, TR_ITEM.WAX, TR_ITEM.TROLLWEISS, TR_ITEM.BUCKET_OF_WAX, TR_ITEM.SWAMP_TAR, TR_ITEM.CAKE_TIN
];

export const trollromance: QuestModule = {
    record: questRecord('trollromance'),
    pray: { protect: 'melee', potions: 2 },
    bank: 'nearest',
    grind: ['Arrg'],
    tools: [
        'coins',
        'climbing boots',
        ...QUEST_ITEMS.map(item => item.name.toLowerCase()),
        ...foodNames().map(food => food.toLowerCase())
    ],
    toolIds: QUEST_ITEMS.map(item => item.id),
    spent,
    keepFromDrop: [TR_ITEM.SLED.id, TR_ITEM.WAXED_SLED.id, TR_ITEM.WAX.id, TR_ITEM.TROLLWEISS.id],
    ownsInventory: true,
    readProgress: readTrollRomanceProgress,
    sustain: { foods: foodNames(), eatBelowHp: 0.6 },
    pockets: [WAY_POCKET],
    resumeAt: onTheWay,
    warnReadiness: warnTrollRomanceReadiness,
    decide
};

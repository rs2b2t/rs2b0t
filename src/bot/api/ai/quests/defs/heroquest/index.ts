import { customStep, decideJournalStage, waitStep } from '../../engine/questSteps.js';
import { Inventory } from '../../../../inventory/Inventory.js';
import { questRecord } from '../../data/quests.js';
import { QUEST_RATIONS } from '../../food.js';
import { talkAndClose, talkUntil } from '../../exec/legs.js';
import type { QuestModule, QuestSnapshot, QuestStep, QuestPocket } from '../../engine/types.js';
import { DIG_ID } from '../digsite/areas.js';
import { IKOV_OBJ } from '../ikov/areas.js';
import { UP_ITEM } from '../upass/areas.js';
import {
    ACHIETTIES,
    HERO_ID,
    HERO_NAMED,
    HERO_TILE,
    TAVERLEY_HOP_DOWN,
    TAVERLEY_HOP_UP,
    inBrimhavenHq,
    inDeepDungeon,
    inGarden,
    inKitchen,
    inMansion,
    inSideRoom,
    inTreasureRoom,
    inVelrakCell,
    inYard,
    onEntrana
} from './areas.js';
import { blackarmArmbandStep } from './blackarm.js';
import { returnToStreet } from './doors.js';
import { HeroConfig, heroGang, partnerConfigured, type HeroGang } from './config.js';
import { eelStep, freeVelrak, leaveDeepDungeon } from './eel.js';
import { featherStep } from './feather.js';
import { HERO_STAGE, journalGang, readHeroQuestProgress } from './journal.js';
import { decideHeroHandoff, heroHandoffStep, shouldFetchKey } from './partner.js';
import { arrowSlitKitStep, phoenixArmbandStep } from './phoenix.js';
import { roomStep } from './room.js';
import { anywhere, bankedId, heldId } from './state.js';

/** The 3 the quest is graded on, all taken from the pack by Achietties. */
const HAND_IN = [
    { id: HERO_ID.FEATHER, name: HERO_NAMED.FEATHER },
    { id: HERO_ID.LAVA_EEL, name: HERO_NAMED.LAVA_EEL },
    { id: HERO_ID.ARMBAND, name: HERO_NAMED.ARMBAND }
] as const;

function handInStep(snap: QuestSnapshot): QuestStep {
    // Why: `~send_quest_complete` reads `inv_total(inv, ...)`, so a banked feather doesn't count.
    for (const item of HAND_IN) {
        if (heldId(snap, item.id) === 0) {
            if (bankedId(snap, item.id) > 0) {
                return { kind: 'withdraw', items: [{ name: item.name, qty: 1, id: item.id }] };
            }
            return waitStep(`no ${item.name} to hand in`);
        }
    }
    return {
        kind: 'custom',
        name: 'give Achietties the three items',
        run: log => talkUntil(ACHIETTIES, ACHIETTIES.prefer,
            () => Inventory.countById(HERO_ID.ARMBAND) === 0, log, 60_000)
    };
}

function onArrowSlitRoute(tile: QuestSnapshot['tile']): boolean {
    return inSideRoom(tile) || inYard(tile) || inGarden(tile) || inKitchen(tile);
}

function sealedInBrimhaven(tile: QuestSnapshot['tile']): boolean {
    return inBrimhavenHq(tile) || inMansion(tile) || inTreasureRoom(tile)
        || inKitchen(tile) || inGarden(tile) || inYard(tile) || inSideRoom(tile);
}

/** The 6 Brimhaven pockets, none of which the navigator has an edge out of. */
export function inSealedPocket(snap: QuestSnapshot): boolean {
    return sealedInBrimhaven(snap.tile);
}

// Why: `egress` only guards this quest's own steps. A bank walk the engine starts itself, or another quest after a restart, has no way out of these rooms unless they are declared.
const POCKETS: readonly QuestPocket[] = [
    { name: 'the sealed Brimhaven rooms', contains: sealedInBrimhaven, leave: returnToStreet },
    { name: 'the deep Taverley dungeon', contains: inDeepDungeon, leave: leaveDeepDungeon },
    { name: "Velrak's cell", contains: inVelrakCell, leave: freeVelrak }
];

// Why: a bank, shop or booth is a walk the navigator plans, and from inside a sealed pocket every such plan reads `unreachable`. The custom legs cross their own doors; these steps can't.
const NEEDS_STREET = new Set(['buy', 'withdraw', 'deposit', 'scanBank', 'mineRock']);

// Why: `no path to (2793,3180,0): unreachable without 30x Coins`: the Ardougne ferry is 30 coins and the legs between purchases carry none, so the quest holds a float.
const LOW_COINS = 200;
const COIN_TOP_UP = 10_000;

// Why: Grip's spare counts the bank as well as the pack, so a banked one is refused at every later ask; the candlesticks are drawn in `decideStage`.

/** Grip's spare key when this stage needs it and an earlier bank visit put it away, or null. */
function keyFromBank(snap: QuestSnapshot, gang: HeroGang, stage: number): QuestStep | null {
    const wanted = gang === 'phoenix'
        ? stage === HERO_STAGE.PHOENIX_CHARLIE
        : stage === HERO_STAGE.BLACKARM_PAPERS_GIVEN && heldId(snap, HERO_ID.GRIP_KEYS) === 0 && shouldFetchKey();
    if (!wanted || heldId(snap, HERO_ID.MISC_KEY) > 0 || bankedId(snap, HERO_ID.MISC_KEY) === 0) {
        return null;
    }
    return { kind: 'withdraw', items: [{ id: HERO_ID.MISC_KEY, name: HERO_NAMED.MISC_KEY, qty: 1 }] };
}

export function decide(snap: QuestSnapshot): QuestStep {
    return decideJournalStage(snap, decideStage);
}

function decideStage(snap: QuestSnapshot, stage: number): QuestStep {
    // Why: `ownsInventory` skips the engine's provisioning, so nothing else opens a booth and an armband or feather banked by an earlier run stays invisible until this read.
    if (!snap.bankKnown) {
        return egress(snap, { kind: 'scanBank' });
    }
    if (heldId(snap, HERO_ID.COINS) < LOW_COINS && snap.bankCoins > 0) {
        return egress(snap, {
            kind: 'withdraw',
            items: [{ name: HERO_NAMED.COINS, qty: Math.min(COIN_TOP_UP, snap.bankCoins), id: HERO_ID.COINS }]
        });
    }
    if (stage === HERO_STAGE.NOT_STARTED) {
        return {
            kind: 'custom',
            name: 'apply to the Heroes Guild',
            run: log => talkAndClose(ACHIETTIES, ACHIETTIES.prefer, log)
        };
    }

    if (anywhere(snap, HERO_ID.ARMBAND) === 0) {
        const gang = journalGang(stage) ?? heroGang();
        const hasKey = heldId(snap, HERO_ID.MISC_KEY) > 0;
        if (stage === HERO_STAGE.PHOENIX_CHARLIE && !hasKey && bankedId(snap, HERO_ID.MISC_KEY) > 0) {
            return egress(snap, { kind: 'withdraw', items: [{ id: HERO_ID.MISC_KEY, name: HERO_NAMED.MISC_KEY, qty: 1 }] });
        }
        const held = heldId(snap, HERO_ID.CANDLESTICK);
        if (stage === HERO_STAGE.PHOENIX_KILLED_GRIP || stage === HERO_STAGE.BLACKARM_LOOTED) {
            const wanted = stage === HERO_STAGE.BLACKARM_LOOTED ? 2 : 1;
            const draw = Math.min(wanted - held, bankedId(snap, HERO_ID.CANDLESTICK));
            if (draw > 0) {
                return egress(snap, { kind: 'withdraw', items: [{ id: HERO_ID.CANDLESTICK, name: HERO_NAMED.CANDLESTICK, qty: draw }] });
            }
        }
        const needsSniper = stage === HERO_STAGE.BLACKARM_PAPERS_GIVEN && !anywhere(snap, HERO_ID.GRIP_KEYS);
        const owesCandle = stage === HERO_STAGE.BLACKARM_LOOTED && held >= 2;
        if (!partnerConfigured() && (needsSniper || owesCandle)) {
            return egress(snap, { kind: 'wait', cooperative: true, reason: owesCandle
                ? 'waiting for a Phoenix partner to collect the spare candlestick'
                : 'waiting for a Phoenix partner to shoot Grip' });
        }
        if (owesCandle && HeroConfig.partnerStage === HERO_STAGE.PHOENIX_CHARLIE && HeroConfig.partnerHasKey !== true) {
            if (hasKey) return heroHandoffStep('give-key');
            if (bankedId(snap, HERO_ID.MISC_KEY) > 0) {
                return egress(snap, { kind: 'withdraw', items: [{ id: HERO_ID.MISC_KEY, name: HERO_NAMED.MISC_KEY, qty: 1 }] });
            }
        }
        const bankedKey = keyFromBank(snap, gang, stage);
        if (bankedKey) {
            return egress(snap, bankedKey);
        }
        // Why: the trades outrank the gang legs: the rival is waiting at the rendezvous and every other leg on this side is blocked until the key or the candlestick has moved.
        const handoff = decideHeroHandoff({
            gang, stage,
            hasKey: hasKey && anywhere(snap, HERO_ID.GRIP_KEYS) === 0,
            candlesticks: held,
            hasKeyring: heldId(snap, HERO_ID.GRIP_KEYS) > 0,
            partnerConfigured: partnerConfigured(),
            partnerStage: HeroConfig.partnerStage,
            partnerHasKey: HeroConfig.partnerHasKey,
            ready: stage !== HERO_STAGE.PHOENIX_CHARLIE || arrowSlitKitStep(snap) === null
        });
        if (handoff) {
            const room = handoff === 'take-key' || handoff === 'take-candlestick' ? roomStep(snap, 1, 'what the rival hands over') : null;
            return room ? egress(snap, room) : heroHandoffStep(handoff);
        }
        const armband = gang === 'phoenix'
            ? phoenixArmbandStep(snap, stage)
            : blackarmArmbandStep(snap, stage);
        if (armband) {
            return egress(snap, armband);
        }
        return {
            kind: 'wait',
            cooperative: true,
            reason: partnerConfigured()
                ? `waiting on ${HeroConfig.partner} at stage ${stage}`
                : 'waiting for a rival-gang partner or a name in heroPartner'
        };
    }

    // Why: Entrana is a one-ferry island with no walkable route home, so a bot standing on it settles the feather leg before the chain order gets a say.
    if (onEntrana(snap.tile)) {
        return featherStep(snap) ?? handInStep(snap);
    }
    return egress(snap, eelStep(snap) ?? featherStep(snap) ?? handInStep(snap));
}

// Why: a restart mid-leg can leave a bot in either Taverley pocket, and both doors open from the inside without a key, so the way out is never the way in.
function egress(snap: QuestSnapshot, step: QuestStep): QuestStep {
    if (!NEEDS_STREET.has(step.kind) && !(step.kind === 'wait' && step.cooperative)) {
        return step;
    }
    if (inDeepDungeon(snap.tile)) {
        return customStep('leave the deep dungeon', leaveDeepDungeon);
    }
    if (inVelrakCell(snap.tile)) {
        return customStep("leave Velrak's cell", freeVelrak);
    }
    if (!inSealedPocket(snap)) {
        return step;
    }
    return customStep('leave the sealed Brimhaven pocket', returnToStreet);
}

export const heroquest: QuestModule = {
    record: questRecord('hero'),
    pray: { protect: 'melee', potions: 2 },
    // Why: the quest works in 6 kingdoms, so no one booth is close to more than a leg of it.
    bank: 'nearest',
    // Why: the disguise, the bow, the herb chain and the Entrana strip are bought or banked at the point of use, never provisioned up front.
    ownsInventory: true,
    fullBankKeep: [
        UP_ITEM.HISTORY.id, UP_ITEM.ZAM_BOTTOM.id, UP_ITEM.ZAM_TOP.id, IKOV_OBJ.YEW_SHORTBOW, UP_ITEM.GAUNTLETS.id,
        DIG_ID.PESTLE, DIG_ID.TRAY_EMPTY, DIG_ID.SPECIMEN_BRUSH, DIG_ID.TROWEL, DIG_ID.SPECIMEN_JAR,
        DIG_ID.CERT_1, DIG_ID.CERT_2, DIG_ID.CERT_3
    ],
    fullBankTools: [HERO_ID.DUSTY_KEY, HERO_ID.FISHING_ROD, HERO_ID.JAIL_KEY],
    resumeAt: onArrowSlitRoute,
    exit: returnToStreet,
    pockets: [...POCKETS, { name: 'Brimhaven arrow slit route', contains: onArrowSlitRoute, leave: returnToStreet }],
    hops: [TAVERLEY_HOP_DOWN, TAVERLEY_HOP_UP],
    grind: ['Chaos druid', 'Grip', 'Ice Queen', 'Jailer'],
    tools: [
        HERO_NAMED.ICE_GLOVES, HERO_NAMED.FEATHER, HERO_NAMED.LAVA_EEL, HERO_NAMED.ARMBAND,
        HERO_NAMED.OILY_ROD, HERO_NAMED.FISHING_BAIT, HERO_NAMED.CANDLESTICK, HERO_NAMED.MISC_KEY,
        HERO_NAMED.JAIL_KEY, HERO_NAMED.DUSTY_KEY
    ],
    sustain: { foods: QUEST_RATIONS, eatBelowHp: 0.5 },
    readProgress: readHeroQuestProgress,
    travelArea: tile => {
        if (onEntrana(tile)) return 'entrana';
        return HERO_TILE.RENDEZVOUS.distanceTo(tile) <= 2 ? 'rendezvous' : 'unknown';
    },
    // Why: Grip refuses a Black Arm attacker and only a Phoenix bot can shoot him, while the treasure door and the chest answer only to the Black Arm bot, so neither half finishes alone.
    warnReadiness: () => partnerConfigured()
        ? null
        : "Hero's Quest needs a rival-gang partner — the armband cannot be earned alone",
    decide
};

export { HERO_STAGE };

import { customStep, decideJournalStage } from '../../engine/questSteps.js';
import { Game } from '../../../../game/Game.js';
import { questRecord } from '../../data/quests.js';
import { bankedId, heldId, type QuestModule, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { inPhoenixHq, SOA_HOPS, SOA_ID, SOA_TILE } from './areas.js';
import { blackarmStep } from './blackarm.js';
import { certStep, certsBanked, certsHeld, curatorStep } from './certs.js';
import { ArravConfig, resolveGang, type ArravGang } from './config.js';
import { leaveHideout } from './hideout.js';
import { readShieldOfArravProgress, SOA_STAGE } from './journal.js';
import { ArravHandoffState, decideHandoff, handoffStep } from './partner.js';
import { phoenixStep, recoverStoreKey } from './phoenix.js';
import { otherHalf, ownHalf } from './state.js';

let cachedGang: ArravGang | null = null;
let cachedFor = '';

// Why: the character name lands a few ticks after login, and re-resolving every tick would flip the gang mid-run.
function gang(): ArravGang {
    const name = Game.myName() ?? '';
    const fingerprint = `${ArravConfig.gang}|${name}`;
    if (cachedGang === null || (cachedFor !== fingerprint && name.length > 0)) {
        cachedGang = resolveGang(ArravConfig.gang, name.length > 0 ? name : null);
        cachedFor = fingerprint;
    }
    return cachedGang;
}

// Why: Katrine's task needs a key that only a Phoenix partner can hand over, and Phoenix takes an account that has nobody.
function certificateAlone(snap: QuestSnapshot, stage: number): boolean {
    return ArravConfig.gang === 'random'
        && ArravConfig.partner.trim().length === 0
        && stage < SOA_STAGE.TRAMP_TOLD
        && certsHeld(snap) + certsBanked(snap) > 0;
}

/** Test seam: the gang is memoised for the process, and a test that changes the setting has to clear it. */
export function resetGangCache(): void {
    cachedGang = null;
    cachedFor = '';
}

export function decide(snap: QuestSnapshot): QuestStep {
    return decideJournalStage(snap, decideStage);
}

function decideStage(snap: QuestSnapshot, stage: number): QuestStep {
    const mine = certificateAlone(snap, stage) ? 'phoenix' : gang();
    if (ArravConfig.awaitingReplacement) {
        return { kind: 'wait', cooperative: true, reason: ArravConfig.partner ? `waiting for ${ArravConfig.partner} to accept help` : 'waiting for a replacement to finish the certificate trade' };
    }
    if (mine === 'phoenix' && inPhoenixHq(snap.tile) && heldId(snap, SOA_ID.SHIELD_PHOENIX) > 0) {
        return customStep('leave the Phoenix hideout with the shield half', leaveHideout);
    }

    // Why: `ownsInventory` skips the engine's provisioning, so nothing else opens a booth and a banked certificate or traded store key stays invisible until one read.
    if (!snap.bankKnown) {
        return { kind: 'scanBank' };
    }
    // Why: minting outranks every trade; a bot holding both halves must never hand one back.
    const curator = curatorStep(snap, mine);
    if (curator) {
        return curator;
    }

    if (mine === 'blackarm' && stage === SOA_STAGE.KATRINE_TASK
        && (bankedId(snap, SOA_ID.STORE_KEY) > 0 || heldId(snap, SOA_ID.CROSSBOW) >= 2)) {
        return blackarmStep(snap);
    }

    if (mine === 'phoenix' && stage === SOA_STAGE.PHOENIX_JOINED
        && ArravConfig.partner.trim() && ArravConfig.partnerStage === SOA_STAGE.KATRINE_TASK && ArravConfig.partnerHasKey !== true
        && heldId(snap, SOA_ID.STORE_KEY) === 0) {
        if (bankedId(snap, SOA_ID.STORE_KEY) > 0) {
            return { kind: 'withdraw', items: [{ name: 'Key', qty: 1, id: SOA_ID.STORE_KEY }] };
        }
        return customStep('recover the Phoenix weapon-store key', recoverStoreKey);
    }

    if (mine === 'blackarm' && stage === SOA_STAGE.BLACKARM_JOINED && certsHeld(snap) + certsBanked(snap) > 0
        && ArravConfig.partnerCertificates === 0 && ArravHandoffState.halvesGiven * 2 >= (ArravConfig.partnerCertTarget ?? 2)) {
        return { kind: 'wait', cooperative: true, reason: `waiting for ${ArravConfig.partner} to mint certificates` };
    }

    const handoff = decideHandoff({
        gang: mine,
        stage,
        hasKey: heldId(snap, SOA_ID.STORE_KEY) > 0,
        hasOwnHalf: heldId(snap, ownHalf(mine)) > 0,
        hasOtherHalf: heldId(snap, otherHalf(mine)) > 0,
        certs: certsHeld(snap) + certsBanked(snap),
        certsHeld: certsHeld(snap),
        certTarget: ArravConfig.certTarget,
        partnerConfigured: ArravConfig.partner.trim().length > 0,
        partnerStage: ArravConfig.partnerStage,
        partnerHasKey: ArravConfig.partnerHasKey,
        partnerCertificates: ArravConfig.partnerCertificates,
        partnerCertTarget: ArravConfig.partnerCertTarget,
        halvesGiven: ArravHandoffState.halvesGiven,
        gaveCert: ArravHandoffState.gaveCert
    });
    if (handoff) {
        return handoffStep(handoff, mine, snap);
    }

    if (mine === 'phoenix' && ArravConfig.partnerStage !== undefined && ArravConfig.partnerStage < SOA_STAGE.BLACKARM_JOINED
        && certsHeld(snap) + certsBanked(snap) > 0 && !ArravHandoffState.gaveCert) {
        return { kind: 'wait', cooperative: true, reason: `waiting for ${ArravConfig.partner} to join Black Arm` };
    }
    const joined = stage === SOA_STAGE.PHOENIX_JOINED || stage === SOA_STAGE.BLACKARM_JOINED;
    const certs = joined ? certStep(snap, mine) : null;
    if (certs) {
        return certs;
    }

    // Why: one half and no way to a second is the dead end `warnReadiness` names; only a `wait` parks it, a failing `custom` step never does.
    if (ArravConfig.partner.trim().length === 0
        && certsHeld(snap) + certsBanked(snap) === 0
        && heldId(snap, ownHalf(mine)) > 0) {
        return { kind: 'wait', cooperative: true, reason: 'own half held, no partner and no banked certificate: the other gang\'s half is out of reach alone' };
    }

    return mine === 'phoenix' ? phoenixStep(snap) : blackarmStep(snap);
}

export const shieldofarrav: QuestModule = {
    record: questRecord('blackarmgang'),
    travelArea: tile => SOA_TILE.RENDEZVOUS.distanceTo(tile) <= 2 ? 'rendezvous' : 'unknown',
    // Why: the quest never leaves Varrock, which has 2 booths.
    bank: 'nearest',
    // Why: the bribe and the certificate get acquired at the stage that needs them.
    ownsInventory: true,
    hops: [...SOA_HOPS],
    grind: ['Jonny the beard', 'Weaponsmaster'],
    tools: ['coins', 'broken shield', 'certificate', 'key', 'scroll', 'phoenix crossbow', 'book'],
    // Built at import, when the QuestFood setting still holds its default, so these stay literals.
    sustain: { foods: ['Lobster', 'Swordfish', 'Tuna'], eatBelowHp: 0.5 },
    readProgress: readShieldOfArravProgress,
    // Why: the crossbows sit behind a door only Straven's key opens and joining Phoenix makes Katrine refuse you, so nobody finishes this alone.
    warnReadiness: () =>
        ArravConfig.partner.trim().length > 0
            ? null
            : 'Shield of Arrav needs a partner or a banked certificate — it cannot be finished alone',
    decide
};

export { SOA_STAGE };

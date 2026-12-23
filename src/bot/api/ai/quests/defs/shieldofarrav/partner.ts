import { runHandoff as runPartnerHandoff } from '../../../../trade/PartnerHandoff.js';
import { heldId, type QuestSnapshot, type QuestStep } from '../../engine/types.js';
import { SOA_ID, SOA_TILE } from './areas.js';
import { ArravConfig, type ArravGang } from './config.js';
import { SOA_STAGE } from './journal.js';
import { otherHalf, ownHalf } from './state.js';

export type ArravHandoff =
    | 'give-key' | 'take-key'
    | 'give-half' | 'take-half'
    | 'give-cert' | 'take-cert';

export interface HandoffInput {
    gang: ArravGang;
    stage: number;
    hasKey: boolean;
    hasOwnHalf: boolean;
    hasOtherHalf: boolean;
    certs: number;
    /** Certificates in the pack, which is the only place a trade can offer from. */
    certsHeld: number;
    certTarget: number;
    partnerConfigured: boolean;
    partnerStage?: number;
    partnerHasKey?: boolean;
    partnerCertificates?: number;
    partnerCertTarget?: number;
    halvesGiven: number;
    gaveCert: boolean;
}

export const ArravHandoffState: {
    halvesGiven: number;
    gaveCert: boolean;
    onTrade?: (partner: string, handoff: ArravHandoff) => void;
} = { halvesGiven: 0, gaveCert: false };

/** Who owes whom. The phoenix bot mints by convention, since it reaches Straven and the curator without being given anything first. */
export function decideHandoff(input: HandoffInput): ArravHandoff | null {
    if (!input.partnerConfigured) {
        return null;
    }
    const target = Math.max(2, input.certTarget);
    const bothSupplied = input.certs > 0 && (input.gaveCert || (input.partnerCertificates ?? 0) > 0);

    if (input.gang === 'phoenix') {
        if (input.gaveCert && input.certs > 0) return null;
        // Why: Straven re-issues the key whenever obj_gettotal reads zero, so giving it away costs nothing.
        if (input.stage >= SOA_STAGE.PHOENIX_JOINED && input.stage < SOA_STAGE.COMPLETE && input.hasKey && input.partnerHasKey !== true
            && (input.partnerStage === undefined || input.partnerStage < SOA_STAGE.BLACKARM_JOINED)) {
            return 'give-key';
        }
        if (bothSupplied || (input.hasOwnHalf && input.hasOtherHalf)) {
            return null;
        }
        // Why: count the pack; a stockpile in the bank can't be offered, and the withdraw that fixes that is the certificate step's job.
        if (input.certs >= target) {
            return input.certsHeld >= 2 ? 'give-cert' : null;
        }
        if (input.hasOwnHalf) {
            return 'take-half';
        }
        return null;
    }

    if (input.stage === SOA_STAGE.KATRINE_TASK && !input.hasKey) {
        return 'take-key';
    }
    if (bothSupplied || (input.certs > 0 && input.partnerCertificates === undefined)) return null;
    if (input.stage === SOA_STAGE.BLACKARM_JOINED && input.certs === 0) {
        const needed = Math.max(2, input.partnerCertTarget ?? target);
        if (input.partnerCertificates !== undefined && input.partnerCertificates >= needed) return 'take-cert';
        if (!input.hasOwnHalf && input.halvesGiven * 2 >= needed) return 'take-cert';
    }
    if (input.hasOwnHalf) return 'give-half';
    return null;
}

/** What each handoff moves, and in which direction. */
function itemFor(handoff: ArravHandoff, gang: ArravGang): { id: number; name: string; giving: boolean } {
    switch (handoff) {
        case 'give-key': return { id: SOA_ID.STORE_KEY, name: 'Key', giving: true };
        case 'take-key': return { id: SOA_ID.STORE_KEY, name: 'Key', giving: false };
        case 'give-half': return { id: ownHalf(gang), name: 'Broken shield', giving: true };
        case 'take-half': return { id: otherHalf(gang), name: 'Broken shield', giving: false };
        case 'give-cert': return { id: SOA_ID.CERTIFICATE, name: 'Certificate', giving: true };
        case 'take-cert': return { id: SOA_ID.CERTIFICATE, name: 'Certificate', giving: false };
    }
}

export { decideOpenTrade, OPEN_REQUEST_EVERY_MS, type OpenTradeAction } from '../../../../trade/PartnerHandoff.js';

export async function runHandoff(handoff: ArravHandoff, gang: ArravGang, log: (m: string) => void, snap?: QuestSnapshot): Promise<boolean> {
    const want = itemFor(handoff, gang);
    const partner = ArravConfig.partner;
    const onTrade = ArravHandoffState.onTrade;
    const moved = await runPartnerHandoff({
        partner,
        rendezvous: SOA_TILE.RENDEZVOUS,
        id: want.id,
        name: want.name,
        giving: want.giving,
        givingCount: want.giving && snap ? heldId(snap, want.id) : undefined,
        label: handoff,
        log
    });
    if (!moved) {
        return false;
    }
    if (onTrade) {
        onTrade(partner, handoff);
        return true;
    }
    if (handoff === 'give-half') {
        ArravHandoffState.halvesGiven++;
    }
    if (handoff === 'give-cert') {
        ArravHandoffState.gaveCert = true;
    }
    return true;
}

export function handoffStep(handoff: ArravHandoff, gang: ArravGang, snap: QuestSnapshot): QuestStep {
    const partner = ArravConfig.partner;
    return {
        kind: 'custom',
        cooperative: true,
        handoffAt: SOA_TILE.RENDEZVOUS,
        name: `${handoff} with ${partner}`,
        run: log => partner === ArravConfig.partner ? runHandoff(handoff, gang, log, snap) : Promise.resolve(false)
    };
}

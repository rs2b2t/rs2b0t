import { Inventory } from '../../../inventory/Inventory.js';
import { Quests } from '../../../ui/questlog/Quests.js';
import { BARCRAWL_CARD, BARCRAWL_GP, BARS, COINS, COINS_ID, nextBar, type Bar } from '../barcrawl/BarcrawlLogic.js';
import { BARCRAWL_QUEST, barcrawlStatus } from '../barcrawl/barcrawlStatus.js';
import { drinkAt, handInBarcrawl, readCard, startBarcrawl } from '../barcrawl/RunBarcrawl.js';
import { questRecord } from '../data/quests.js';
import { customStep, journalStep, prepareItem, waitStep } from '../engine/questSteps.js';
import { hasFlag, type QuestModule, type QuestProgress, type QuestSnapshot, type QuestStep } from '../engine/types.js';

Quests.addUnlisted(BARCRAWL_QUEST, barcrawlStatus);

const CARD_KEY = BARCRAWL_CARD.toLowerCase();

const signedFlag = (bar: Bar): string => `signed:${bar.line}`;

// Why: the guard issues a lost card anew with no signatures on it, so the card is read before each step and nothing is remembered.

/** The bars that have signed the card. */
export async function readProgress(): Promise<QuestProgress | undefined> {
    if (Inventory.count(BARCRAWL_CARD) === 0) {
        return { stage: 0, flags: new Set() };
    }
    const card = await readCard();
    if (!card) {
        return undefined;
    }
    const left = new Set(card.remaining.map(bar => bar.line));
    return { stage: 1, flags: new Set(BARS.filter(bar => !left.has(bar.line)).map(signedFlag)) };
}

/** Coins for the drinks still to buy; null when the pack has them. */
function drinkMoney(snap: QuestSnapshot, bars: readonly Bar[]): QuestStep | null {
    const need = bars.reduce((sum, bar) => sum + bar.gp, 0);
    const held = snap.invIds?.get(COINS_ID) ?? 0;
    if (held >= need) {
        return null;
    }
    if (!snap.bankKnown) {
        return { kind: 'scanBank' };
    }
    const banked = snap.bankIds?.get(COINS_ID) ?? 0;
    if (held + banked < need) {
        return prepareItem(COINS, BARCRAWL_GP);
    }
    return { kind: 'withdraw', items: [{ name: COINS, qty: Math.min(banked, BARCRAWL_GP * 2), id: COINS_ID }] };
}

export function decide(snap: QuestSnapshot): QuestStep {
    const journal = journalStep(snap.journal);
    if (journal) {
        return journal;
    }
    if ((snap.inv.get(CARD_KEY) ?? 0) === 0) {
        // Why: the guard sends an account whose card is in the bank away, and hands no second one out.
        if (!snap.bankKnown) {
            return { kind: 'scanBank' };
        }
        if ((snap.bank?.get(CARD_KEY) ?? 0) > 0) {
            return { kind: 'withdraw', items: [{ name: BARCRAWL_CARD, qty: 1 }] };
        }
        const money = drinkMoney(snap, BARS);
        if (money) {
            return money;
        }
        if (snap.freeSlots === 0) {
            return { kind: 'deposit', keep: [COINS.toLowerCase()], reason: 'room for the barcrawl card' };
        }
        return customStep('ask the outpost guard about the barcrawl', startBarcrawl);
    }
    if (!snap.progress) {
        return waitStep('the barcrawl card could not be read');
    }
    const left = BARS.filter(bar => !hasFlag(snap.progress, signedFlag(bar)));
    const money = drinkMoney(snap, left);
    if (money) {
        return money;
    }
    const bar = nextBar(left, snap.tile ?? null);
    return bar
        ? customStep(`barcrawl drink at the ${bar.line}`, log => drinkAt(bar, log))
        : customStep('hand the signed barcrawl card in', handInBarcrawl);
}

/** Alfred Grimhand's Barcrawl: ten drinks, one bar for each step, and the Barbarian Outpost's gate open at the end. */
export const barcrawl: QuestModule = {
    record: questRecord('barcrawl'),
    bank: 'nearest',
    tools: [CARD_KEY],
    readProgress,
    decide
};
